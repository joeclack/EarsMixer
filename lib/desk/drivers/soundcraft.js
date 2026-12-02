"use strict";
// Soundcraft Ui12, Ui16 and Ui24R, using the WebSocket protocol of the mixer's
// own web app. Soundcraft doesn't publish it; this follows the open-source
// soundcraft-ui-connection library (github.com/fmalcher/soundcraft-ui, MIT).
//
// Messages are text, prefixed "3:::" on the WebSocket, one or more lines each:
//   SETD^i.0.aux.1.value^0.5    a number      SETS^i.0.name^Vocals    text
// On connecting the mixer sends its whole state this way, then sends each
// change made by any other client. The client sends "ALIVE" every second.
//
// Musicians' channels are the inputs (i), line in L/R (l), player L/R (p) and
// FX returns (f). Their mixes are the AUX buses (a). A send is
// <type>.<index>.aux.<bus>.value (fader 0..1), .mute and .pan (0..1). A stereo
// linked AUX pair (a.N.stereoIndex 0 and 1) is one mix numbered by its first
// AUX, and changes go to both, as the mixer's app does.
const WebSocket = require('ws');
const { clampLevel, clampPan, LEVEL_OFF } = require('../model.js');

const meta = Object.freeze({
	id: 'soundcraft',
	label: 'Soundcraft Ui (Ui12, Ui16, Ui24R)',
	mixLabel: 'AUX',
	mixesLabel: 'AUX mixes',
	defaultPorts: Object.freeze({ desk: 80, receive: 0 }),
	fields: Object.freeze({ address: true, deskPort: true, receivePort: false }),
	setupHint: 'Enter the mixer\'s IP address, the one its web app opens at (in hotspot mode usually 10.10.1.1). The port is the web app\'s, normally 80.',
	// Hidden until it has been tested on a real desk. An existing setting keeps working.
	selectable: false,
	beta: true,
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: true, scenes: true, rename: true }),
});

/** Inputs and AUX buses per model, from the library's device capabilities. */
const MODELS = { ui12: { input: 8, aux: 4 }, ui16: { input: 12, aux: 6 }, ui24: { input: 24, aux: 10 } };

/** Musicians' channels for a model: { number, type, index, defaultName }. */
function channelLayout(model) {
	const { input } = MODELS[model] ?? MODELS.ui24;
	const sources = [['i', input, n => 'CH ' + n], ['l', 2, n => 'LINE IN ' + 'LR'[n - 1]], ['p', 2, n => 'PLAYER ' + 'LR'[n - 1]], ['f', 4, n => 'FX ' + n]];
	const channels = [];
	for(const [type, count, name] of sources) for(let index = 0; index < count; index++) channels.push({ number: channels.length + 1, type, index, defaultName: name(index + 1) });
	return channels;
}

// The mixer's fader law, from the library's value converters: fader position
// (0..1) to linear amplitude.
function faderToAmplitude(v) {
	return (v < 0.055 ? Math.sin(28.559933214452666 * v) : 1) *
		Math.exp((23.90844819639692 + (-26.23877598214595 + (12.195249692570245 - 0.4878099877028098 * v) * v) * v) * v) * 2.676529517952372e-4;
}
function faderToAmplitudeDerivative(v) {
	const p = (23.90844819639692 + (-26.23877598214595 + (12.195249692570245 - 0.4878099877028098 * v) * v) * v) * v;
	const dp = 23.90844819639692 + (-52.4775519642919 + (36.58574907771074 - 1.9512399508112392 * v) * v) * v;
	const e = Math.exp(p);
	if(v < 0.055) { const w = 28.559933214452666 * v; return 2.676529517952372e-4 * e * (28.559933214452666 * Math.cos(w) + Math.sin(w) * dp); }
	return 2.676529517952372e-4 * e * dp;
}

/** dB from a fader position. */
function faderToDb(value) {
	if(!Number.isFinite(value)) return null;
	const amplitude = faderToAmplitude(Math.max(0, Math.min(1, value)));
	if(amplitude < 1e-10) return LEVEL_OFF;
	return clampLevel(Math.round(20 * Math.log10(amplitude) * 10) / 10 || 0);
}

/** A fader position from dB, by Newton's method on the fader law. */
function dbToFader(db) {
	if(!Number.isFinite(db) || db <= -100) return 0;
	if(db >= 10) return 1;
	const target = Math.pow(10, db / 20);
	let v = 0.5;
	for(let step = 0; step < 30; step++) {
		const delta = (faderToAmplitude(v) - target) / faderToAmplitudeDerivative(v);
		v = Math.max(1e-10, Math.min(1, v - delta));
		if(Math.abs(delta) < 1e-12) break;
	}
	return Math.round(v * 1e6) / 1e6;
}

function fromDesk(parameter, value) {
	if(!Number.isFinite(value)) return null;
	if(parameter === 'level') return faderToDb(value);
	if(parameter === 'pan') return clampPan(Math.round((value * 2 - 1) * 1000) / 1000);
	if(parameter === 'on') return value === 1 ? false : value === 0 ? true : null; // the mixer stores mute
	return null;
}

function toDesk(parameter, value) {
	if(parameter === 'level') return dbToFader(value);
	if(parameter === 'pan') return Math.round((value + 1) / 2 * 1000) / 1000;
	return value ? 0 : 1;
}

const FIELDS = { level: 'value', pan: 'pan', on: 'mute' };
const READY_QUIET_MS = 300;
const READY_LONGEST_MS = 3000;
const RECONNECT_MS = 3000;

/**
 * Connect to a Soundcraft Ui mixer.
 * @param {object} options
 * @param {{ desk: { ip: string, port: number } }} options.config
 * @param {import('./index.js').DriverEvents} options.events
 * @param {{ info: Function, warn: Function, error: Function, debug: Function }} options.logger
 */
function createSoundcraftDriver({ config, events, logger }) {
	let socket = null, stopped = true, loaded = false;
	let reconnectTimer = null, keepaliveTimer = null, quietTimer = null, longestTimer = null;
	let channels = [], byKey = new Map(), auxCount = 0;
	// The mixer's state, as it sends it: key → number or text.
	const state = new Map();

	const stereoIndex = aux => Number(state.get(`a.${aux - 1}.stereoIndex`) ?? -1);
	/** The mix an AUX belongs to: the second of a linked pair belongs to the first. */
	const mixOf = aux => stereoIndex(aux) === 1 ? aux - 1 : aux;
	const busesOf = mix => stereoIndex(mix) === 0 ? [mix, mix + 1] : [mix];
	const sendKey = (channel, bus, parameter) => `${channel.type}.${channel.index}.aux.${bus - 1}.${FIELDS[parameter]}`;

	function write(text) {
		if(socket && socket.readyState === WebSocket.OPEN) socket.send('3:::' + text);
	}

	function inventory() {
		const mixes = [];
		for(let aux = 1; aux <= auxCount; aux++) {
			if(mixOf(aux) !== aux) continue;
			mixes.push({ number: aux, name: String(state.get(`a.${aux - 1}.name`) || 'AUX ' + aux), stereo: stereoIndex(aux) === 0 });
		}
		return { channels: channels.map(channel => ({ number: channel.number, name: String(state.get(`${channel.type}.${channel.index}.name`) || channel.defaultName) })), mixes };
	}

	function becomeReady() {
		clearTimeout(quietTimer); clearTimeout(longestTimer);
		if(loaded || !channels.length) return;
		loaded = true;
		events.ready(inventory());
		const snapshot = state.get('var.currentSnapshot');
		if(snapshot) events.scene(String(snapshot), String(snapshot));
	}

	function useModel(model) {
		channels = channelLayout(model);
		auxCount = (MODELS[model] ?? MODELS.ui24).aux;
		byKey = new Map(channels.map(channel => [channel.type + '.' + channel.index, channel]));
		logger.info(`The mixer is a Soundcraft ${String(model).toUpperCase()}.`);
		longestTimer = setTimeout(becomeReady, READY_LONGEST_MS);
	}

	/** One SETD or SETS line. */
	function onLine(line) {
		const [command, key, ...rest] = line.split('^');
		if(command !== 'SETD' && command !== 'SETS' || key === undefined) return;
		const raw = rest.join('^');
		const value = command === 'SETD' ? Number(raw) : raw;
		const previous = state.get(key);
		state.set(key, value);
		if(key === 'model' && !channels.length) { useModel(String(value)); return; }
		if(!channels.length) return;
		if(!loaded) {
			// The initial state is done once it goes quiet.
			clearTimeout(quietTimer);
			quietTimer = setTimeout(becomeReady, READY_QUIET_MS);
			return;
		}
		let match;
		if((match = /^a\.(\d+)\.stereoIndex$/.exec(key))) {
			// Linking or unlinking AUX buses changes the mixes.
			if(previous !== value) { loaded = false; events.reset(); becomeReady(); }
			return;
		}
		if(key === 'var.currentSnapshot') { events.scene(String(value), String(value)); return; }
		if((match = /^([ilpf])\.(\d+)\.aux\.(\d+)\.(value|mute|pan)$/.exec(key))) {
			const channel = byKey.get(match[1] + '.' + match[2]), bus = Number(match[3]) + 1;
			const parameter = Object.keys(FIELDS).find(name => FIELDS[name] === match[4]);
			if(!channel || bus > auxCount || mixOf(bus) !== bus) return;
			const converted = fromDesk(parameter, value);
			if(converted !== null) events.send(channel.number, bus, parameter, converted);
			return;
		}
		if((match = /^([ilpf])\.(\d+)\.name$/.exec(key))) {
			const channel = byKey.get(match[1] + '.' + match[2]);
			if(channel) events.name('channel', channel.number, String(value) || channel.defaultName);
			return;
		}
		if((match = /^a\.(\d+)\.name$/.exec(key))) {
			const aux = Number(match[1]) + 1;
			if(aux <= auxCount && mixOf(aux) === aux) events.name('mix', aux, String(value) || 'AUX ' + aux);
		}
	}

	function connect() {
		if(stopped || !config.desk.ip) return;
		const port = Number(config.desk.port) || meta.defaultPorts.desk;
		const current = new WebSocket(`ws://${config.desk.ip}${port === 80 ? '' : ':' + port}/`);
		socket = current;
		current.on('open', () => {
			logger.info(`Connected to the Soundcraft mixer at ${config.desk.ip}.`);
			keepaliveTimer = setInterval(() => write('ALIVE'), 1000);
		});
		current.on('message', data => {
			const text = String(data);
			if(!text.startsWith('3:::')) return;
			for(const line of text.slice(4).split('\n')) if(line) onLine(line);
		});
		current.on('error', error => logger.debug('Soundcraft connection: ' + error.message));
		current.on('close', () => {
			if(current !== socket) return;
			socket = null;
			clearInterval(keepaliveTimer); clearTimeout(quietTimer); clearTimeout(longestTimer);
			state.clear();
			channels = [];
			if(loaded) {
				loaded = false;
				logger.warn('Lost the connection to the Soundcraft mixer. Reconnecting…');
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
			clearInterval(keepaliveTimer); clearTimeout(quietTimer); clearTimeout(longestTimer);
			loaded = false;
			const previous = socket;
			socket = null;
			if(previous && previous.readyState !== WebSocket.CLOSED) {
				if(onClosed) previous.once('close', () => onClosed());
				previous.terminate();
			} else if(onClosed) onClosed();
		},

		/** The mixer sent its whole state when connecting, so requests are answered from that. */
		requestSend(channel, mix, parameter) {
			const entry = channels[channel - 1];
			if(!entry || !FIELDS[parameter] || mix < 1 || mix > auxCount) return;
			const key = sendKey(entry, mix, parameter);
			if(!state.has(key)) return;
			setImmediate(() => {
				const value = fromDesk(parameter, state.get(key));
				if(value !== null && loaded) events.send(channel, mix, parameter, value);
			});
		},

		setSend(channel, mix, parameter, value) {
			const entry = channels[channel - 1];
			if(!entry || !FIELDS[parameter] || mix < 1 || mix > auxCount) return;
			const raw = toDesk(parameter, value);
			for(const bus of busesOf(mix)) {
				const key = sendKey(entry, bus, parameter);
				state.set(key, raw);
				write(`SETD^${key}^${raw}`);
			}
		},

		setName(kind, number, name) {
			const text = String(name).replace(/[\^\n]/g, ' ');
			if(kind === 'channel' && channels[number - 1]) write(`SETS^${channels[number - 1].type}.${channels[number - 1].index}.name^${text}`);
			else if(kind === 'mix' && number >= 1 && number <= auxCount) write(`SETS^a.${number - 1}.name^${text}`);
		},

		clearRequests() {},
	};
}

module.exports = { meta, create: createSoundcraftDriver, channelLayout, faderToDb, dbToFader, fromDesk, toDesk, MODELS };
