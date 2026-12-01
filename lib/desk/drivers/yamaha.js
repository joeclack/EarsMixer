"use strict";
// Yamaha TF, DM3 and CL/QL consoles, using Yamaha's remote control protocol
// (RCP) over TCP port 49280. Yamaha doesn't publish it for these consoles; the
// commands and sizes here come from the Bitfocus Companion Yamaha RCP module's
// parameter lists and the community notes at github.com/BrenekH/yamaha-rcp-docs.
//
// Messages are lines of text:
//   get MIXER:Current/InCh/ToMix/Level <channel> <mix>       (numbered from 0)
//   set MIXER:Current/InCh/ToMix/Level <channel> <mix> <value>
// The console answers "OK get …" or "OK set …" with the value, and tells
// other clients about changes with "NOTIFY set …". "devinfo productname" gives
// the model, and "NOTIFY sscurrent_ex …" a scene recall.
//
// Levels are dB × 100 (+10 dB is 1000), and -32768 is -inf. Pans are -63 to
// 63. A send is on when On is 1.
//
// Musicians' channels are the inputs, then the stereo inputs' sides, then the
// FX returns' sides (TF and DM3). Their mixes are the Mix buses. Whether a mix
// is stereo isn't read yet, so every mix is treated as mono.
const net = require('node:net');
const { clampLevel, clampPan, LEVEL_OFF } = require('../model.js');

const meta = Object.freeze({
	id: 'yamaha',
	label: 'Yamaha TF / DM3 / CL / QL',
	mixLabel: 'Mix',
	mixesLabel: 'Mixes',
	defaultPorts: Object.freeze({ desk: 49280, receive: 0 }),
	fields: Object.freeze({ address: true, deskPort: true, receivePort: false }),
	setupHint: 'Enter the console\'s IP address (Setup › Network). Remote control is on TCP port 49280.',
	selectable: true,
	beta: true,
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: false, scenes: true, rename: true }),
});

/**
 * Channels and mixes per model family, from Companion's parameter lists.
 * Each source is [RCP channel type, count, label until a name arrives].
 */
const FAMILIES = {
	TF: { mixes: 20, sources: [['InCh', 40, 'ch'], ['StInCh', 4, 'StIn'], ['FxRtnCh', 4, 'FxRtn']] },
	DM3: { mixes: 6, sources: [['InCh', 16, 'ch'], ['StInCh', 2, 'StIn'], ['FxRtnCh', 4, 'FxRtn']] },
	CLQL: { mixes: 24, sources: [['InCh', 72, 'ch'], ['StInCh', 16, 'StIn']] },
};

/** The family for the model "devinfo productname" reports. Unknown models are treated as a TF. */
function familyOf(productName) {
	const name = String(productName ?? '').toUpperCase();
	if(name.startsWith('DM3')) return 'DM3';
	if(/^(CL|QL)/.test(name)) return 'CLQL';
	return 'TF';
}

/** Musicians' channels for a family, numbered from 1: { number, type, index, defaultName }. */
function channelLayout(family) {
	const channels = [];
	for(const [type, count, label] of FAMILIES[family].sources) {
		for(let index = 0; index < count; index++) channels.push({ number: channels.length + 1, type, index, defaultName: label + ' ' + (index + 1) });
	}
	return channels;
}

const PARAMETERS = { level: 'Level', on: 'On', pan: 'Pan' };
const LEVEL_NEG_INF = -32768;
const LEVEL_MIN = -13800;

function fromDesk(parameter, value) {
	if(!Number.isInteger(value)) return null;
	if(parameter === 'level') return value <= LEVEL_MIN ? LEVEL_OFF : clampLevel(value / 100);
	if(parameter === 'pan') return clampPan(Math.round(value / 63 * 1000) / 1000);
	if(parameter === 'on') return value === 1 || value === 0 ? value === 1 : null;
	return null;
}

function toDesk(parameter, value) {
	if(parameter === 'level') return value <= LEVEL_MIN / 100 ? LEVEL_NEG_INF : Math.min(1000, Math.round(value * 100));
	if(parameter === 'pan') return Math.max(-63, Math.min(63, Math.round(value * 63)));
	return value ? 1 : 0;
}

/** Split a line into words, keeping quoted strings (without their quotes) as one word. */
function words(line) {
	return (line.match(/"[^"]*"|\S+/g) || []).map(word => word.startsWith('"') ? word.slice(1, -1) : word);
}

const QUERY_GAP_MS = 5;
const RECONNECT_MS = 3000;

/**
 * Connect to a Yamaha console.
 * @param {object} options
 * @param {{ desk: { ip: string, port: number } }} options.config
 * @param {import('./index.js').DriverEvents} options.events
 * @param {{ info: Function, warn: Function, error: Function, debug: Function }} options.logger
 */
function createYamahaDriver({ config, events, logger }) {
	let socket = null, stopped = true, loaded = false;
	let reconnectTimer = null, queryTimer = null, helloTimer = null;
	let family = null, channels = [];
	let byKey = new Map();
	let sceneBank = null;
	const queue = [];

	const channelOf = number => channels[number - 1] ?? null;
	const mixCount = () => family ? FAMILIES[family].mixes : 0;
	const validSend = (channel, mix) => !!channelOf(channel) && Number.isInteger(mix) && mix >= 1 && mix <= mixCount();
	const sendPath = (channel, parameter) => `MIXER:Current/${channelOf(channel).type}/ToMix/${PARAMETERS[parameter]}`;

	function write(line) {
		if(socket && !socket.destroyed && socket.writable) {
			socket.write(line + '\n');
			logger.debug('To the Yamaha: ' + line);
		}
	}

	/** Gets are spaced out so loading a mix doesn't flood the console. */
	function pump() {
		if(queryTimer || !queue.length) return;
		write(queue.shift());
		queryTimer = setTimeout(() => { queryTimer = null; pump(); }, QUERY_GAP_MS);
	}
	function get(line, priority = false) {
		if(queue.includes(line)) return;
		if(priority) queue.unshift(line); else queue.push(line);
		pump();
	}

	function useFamily(productName) {
		family = familyOf(productName);
		channels = channelLayout(family);
		byKey = new Map(channels.map(channel => [channel.type + ' ' + channel.index, channel]));
		logger.info(`The console is a ${productName || 'Yamaha'}; using the ${family === 'CLQL' ? 'CL/QL' : family} layout.`);
		loaded = true;
		events.ready({
			channels: channels.map(channel => ({ number: channel.number, name: channel.defaultName })),
			mixes: Array.from({ length: mixCount() }, (_, index) => ({ number: index + 1, name: 'MX ' + (index + 1), stereo: false })),
		});
		// Names come in after the console is ready, so a missing one can't hold it up.
		for(const channel of channels) get(`get MIXER:Current/${channel.type}/Label/Name ${channel.index} 0`);
		for(let mix = 0; mix < mixCount(); mix++) get(`get MIXER:Current/Mix/Label/Name ${mix} 0`);
		if(family === 'CLQL') write('sscurrent_ex MIXER:Lib/Scene');
		else { write('sscurrent_ex scene_a'); write('sscurrent_ex scene_b'); }
	}

	function onScene(bank, number) {
		const changed = sceneBank !== null && sceneBank !== bank + ' ' + number;
		sceneBank = bank + ' ' + number;
		if(changed) {
			queue.length = 0;
			events.sendsChanged();
		}
		events.scene(number, (family === 'CLQL' ? '' : bank.slice(-1).toUpperCase()) + String(number).padStart(2, '0'));
		write(`ssinfo_ex ${bank} ${number}`);
	}

	function onLine(line) {
		const parts = words(line.trim());
		if(parts.length < 3) return;
		const [status, action, address] = parts;
		logger.debug('From the Yamaha: ' + line);
		if(status === 'ERROR') return;
		if(!['OK', 'OKm', 'NOTIFY'].includes(status)) return;

		if(action === 'devinfo' && address === 'productname') {
			if(!family) useFamily(parts[3]);
			return;
		}
		if(!family) return;
		if(action === 'sscurrent_ex' && parts[3] !== undefined) { onScene(address, Number(parts[3])); return; }
		if(action === 'ssinfo_ex') {
			// The scene's title is the first non-empty text after its number.
			const title = parts.slice(4).find(part => part && !/^\d+$/.test(part));
			if(title && sceneBank === address + ' ' + parts[3]) events.scene(Number(parts[3]), title);
			return;
		}
		if(action !== 'get' && action !== 'set') return;
		// "OK set" confirms this connection's own change; others hear "NOTIFY set".
		if(status !== 'NOTIFY' && action === 'set') return;
		const x = Number(parts[3]), y = Number(parts[4]), raw = parts[5];
		let match;
		if((match = /^MIXER:Current\/(InCh|StInCh|FxRtnCh)\/ToMix\/(Level|On|Pan)$/.exec(address))) {
			const channel = byKey.get(match[1] + ' ' + x), mix = y + 1;
			const parameter = Object.keys(PARAMETERS).find(key => PARAMETERS[key] === match[2]);
			if(!channel || mix > mixCount()) return;
			const value = fromDesk(parameter, Number(raw));
			if(value !== null) events.send(channel.number, mix, parameter, value);
		} else if((match = /^MIXER:Current\/(InCh|StInCh|FxRtnCh)\/Label\/Name$/.exec(address))) {
			const channel = byKey.get(match[1] + ' ' + x);
			if(channel && typeof raw === 'string') events.name('channel', channel.number, raw || channel.defaultName);
		} else if(address === 'MIXER:Current/Mix/Label/Name' && x + 1 <= mixCount() && typeof raw === 'string') {
			events.name('mix', x + 1, raw || 'MX ' + (x + 1));
		}
	}

	function connect() {
		if(stopped || !config.desk.ip) return;
		let buffer = '';
		const current = net.connect({ host: config.desk.ip, port: Number(config.desk.port) || meta.defaultPorts.desk });
		socket = current;
		current.setNoDelay(true);
		current.setEncoding('utf8');
		current.on('connect', () => {
			logger.info(`Connected to the Yamaha console at ${config.desk.ip}.`);
			const hello = () => { if(!family && current === socket) write('devinfo productname'); };
			hello();
			helloTimer = setInterval(() => { if(family || current !== socket) clearInterval(helloTimer); else hello(); }, RECONNECT_MS);
		});
		current.on('data', chunk => {
			buffer += chunk;
			const lines = buffer.split('\n');
			buffer = lines.pop();
			for(const line of lines) if(line.trim()) onLine(line);
		});
		current.on('error', error => logger.debug('Yamaha connection: ' + error.message));
		current.on('close', () => {
			if(current !== socket) return;
			socket = null;
			clearInterval(helloTimer);
			queue.length = 0;
			if(loaded) {
				loaded = false;
				family = null;
				sceneBank = null;
				logger.warn('Lost the connection to the Yamaha console. Reconnecting…');
				events.reset();
			}
			if(!stopped) reconnectTimer = setTimeout(connect, RECONNECT_MS);
		});
	}

	return {
		meta,

		start() {
			stopped = false;
			connect();
		},

		stop(onClosed) {
			stopped = true;
			clearTimeout(reconnectTimer);
			clearTimeout(queryTimer);
			clearInterval(helloTimer);
			queryTimer = null;
			queue.length = 0;
			loaded = false;
			family = null;
			const previous = socket;
			socket = null;
			if(previous && !previous.destroyed) {
				if(onClosed) previous.once('close', onClosed);
				previous.destroy();
			} else if(onClosed) onClosed();
		},

		requestSend(channel, mix, parameter, priority = false) {
			if(validSend(channel, mix) && PARAMETERS[parameter]) get(`get ${sendPath(channel, parameter)} ${channelOf(channel).index} ${mix - 1}`, priority);
		},

		setSend(channel, mix, parameter, value) {
			if(!validSend(channel, mix) || !PARAMETERS[parameter]) return;
			write(`set ${sendPath(channel, parameter)} ${channelOf(channel).index} ${mix - 1} ${toDesk(parameter, value)}`);
		},

		setName(kind, number, name) {
			const text = String(name).replace(/"/g, "'");
			if(kind === 'channel' && channelOf(number)) write(`set MIXER:Current/${channelOf(number).type}/Label/Name ${channelOf(number).index} 0 "${text}"`);
			else if(kind === 'mix' && number >= 1 && number <= mixCount()) write(`set MIXER:Current/Mix/Label/Name ${number - 1} 0 "${text}"`);
		},

		clearRequests() {
			queue.length = 0;
		},
	};
}

module.exports = { meta, create: createYamahaDriver, familyOf, channelLayout, fromDesk, toDesk, words, FAMILIES };
