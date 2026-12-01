"use strict";
// Allen & Heath Qu-16, Qu-24, Qu-32, Qu-Pac and Qu-SB, using their MIDI protocol
// over TCP port 51325 (Allen & Heath "Qu Mixer MIDI Protocol", firmware 1.9+).
//
// The Qu has no "get" for single parameters. On connecting, a SysEx "Get
// System State" asks for everything: the Qu replies with its model and MIDI
// channel, pushes every parameter as NRPN messages and ends with an End Sync.
// The driver keeps that state and answers requests from it. Changes made on
// the desk arrive as NRPNs too.
//
// NRPN: Bn 63 CH, Bn 62 ID, Bn 06 VA, Bn 26 VX. CH is the source channel, ID
// the parameter (20 send level, 16 pan, 55 assign) and VX the mix.
//
// Musicians' channels are the inputs, the three stereo channels and the four
// FX returns. Their mixes are Mix 1–4 (mono) and Mix 5-6, 7-8 and 9-10 (stereo).
// Only one MIDI connection to a Qu is allowed at a time.
const net = require('node:net');
const { clampLevel, clampPan, LEVEL_OFF } = require('../model.js');

const meta = Object.freeze({
	id: 'qu',
	label: 'Allen & Heath Qu (Qu-16, Qu-24, Qu-32, Qu-Pac, Qu-SB)',
	mixLabel: 'Mix',
	mixesLabel: 'Mixes',
	defaultPorts: Object.freeze({ desk: 51325, receive: 0 }),
	fields: Object.freeze({ address: true, deskPort: true, receivePort: false }),
	setupHint: 'Enter the Qu\'s IP address. The Qu allows one MIDI connection at a time, so close A&H MIDI Control or a BomeBox using it.',
	// Hidden until it has been tested on a real desk. An existing setting keeps working.
	selectable: false,
	beta: true,
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: true, scenes: true, rename: true }),
});

const SYSEX_HEADER = [0xF0, 0x00, 0x00, 0x1A, 0x50, 0x11, 0x01, 0x00];
const ALL_CALL = 0x7F;
// Models by the BoxID the Qu reports, with their mono inputs. The Qu-Pac and
// Qu-SB are taken to have the Qu-32's 32 input channels.
const MODELS = { 1: ['Qu-16', 16], 2: ['Qu-24', 24], 3: ['Qu-32', 32], 4: ['Qu-Pac', 32], 5: ['Qu-SB', 32] };
const PARAMETER_IDS = { level: 0x20, pan: 0x16, on: 0x55 };
const MIXES = 7;
const STEREO_MIXES = new Set([5, 6, 7]);
const MIX_NAMES = ['Mix 1', 'Mix 2', 'Mix 3', 'Mix 4', 'Mix 5-6', 'Mix 7-8', 'Mix 9-10'];

/** Musicians' channels for a model: { number, ch, defaultName }. */
function channelLayout(inputs) {
	const channels = [];
	for(let index = 0; index < inputs; index++) channels.push({ ch: 0x20 + index, defaultName: 'Ch ' + (index + 1) });
	for(let index = 0; index < 3; index++) channels.push({ ch: 0x40 + index, defaultName: 'ST' + (index + 1) });
	for(let index = 0; index < 4; index++) channels.push({ ch: 0x08 + index, defaultName: 'FX Ret ' + (index + 1) });
	return channels.map((channel, index) => ({ number: index + 1, ...channel }));
}

// The protocol's "Fader / Send Level" table: [dB, VA]. Between rows the
// level is taken as linear; below -45 dB it continues to -60 dB at VA 1.
const LEVEL_TABLE = [[10, 0x7F], [5, 0x72], [0, 0x62], [-5, 0x4F], [-10, 0x3F], [-15, 0x36], [-20, 0x2F], [-25, 0x27], [-30, 0x1F], [-35, 0x17], [-40, 0x10], [-45, 0x0C], [-60, 0x01]];

function valueToDb(va) {
	if(!Number.isInteger(va) || va <= 0) return LEVEL_OFF;
	for(let index = 1; index < LEVEL_TABLE.length; index++) {
		const [highDb, highVa] = LEVEL_TABLE[index - 1], [lowDb, lowVa] = LEVEL_TABLE[index];
		if(va >= lowVa) return clampLevel(Math.round((lowDb + (va - lowVa) * (highDb - lowDb) / (highVa - lowVa)) * 10) / 10);
	}
	return -60;
}

function dbToValue(db) {
	if(!Number.isFinite(db) || db < -60) return 0;
	for(let index = 1; index < LEVEL_TABLE.length; index++) {
		const [highDb, highVa] = LEVEL_TABLE[index - 1], [lowDb, lowVa] = LEVEL_TABLE[index];
		if(db >= lowDb) return Math.round(lowVa + (Math.min(db, highDb) - lowDb) * (highVa - lowVa) / (highDb - lowDb));
	}
	return 1;
}

/** Pan: 00 full left, 25 centre, 4A full right. */
const valueToPan = va => clampPan(Math.round((va - 0x25) / 0x25 * 1000) / 1000);
const panToValue = pan => Math.max(0, Math.min(0x4A, Math.round(0x25 + pan * 0x25)));

function fromDesk(parameter, va) {
	if(parameter === 'level') return valueToDb(va);
	if(parameter === 'pan') return valueToPan(va);
	if(parameter === 'on') return va === 1 || va === 0 ? va === 1 : null;
	return null;
}

function toDesk(parameter, value) {
	if(parameter === 'level') return dbToValue(value);
	if(parameter === 'pan') return panToValue(value);
	return value ? 1 : 0;
}

/** Bn 63 CH, Bn 62 ID, Bn 06 VA, Bn 26 VX. */
function nrpn(channel, ch, id, va, vx) {
	const status = 0xB0 | channel;
	return Buffer.from([status, 0x63, ch, status, 0x62, id, status, 0x06, va, status, 0x26, vx]);
}

function sysex(channel, ...body) {
	return Buffer.from([...SYSEX_HEADER, channel, ...body, 0xF7]);
}

/**
 * Reads the Qu's MIDI stream: NRPNs, SysEx and program changes, with running
 * status and messages split across packets. Active Sense bytes are skipped.
 */
function createQuReader({ onNrpn, onSysex, onProgram }) {
	let status = 0, data = [], sysexBytes = null;
	const nrpnState = new Map(); // per MIDI channel: { ch, id, va }
	const length = byte => { const kind = byte & 0xF0; return kind === 0xC0 || kind === 0xD0 ? 1 : kind >= 0x80 && kind <= 0xE0 ? 2 : 0; };
	function message(statusByte, bytes) {
		const channel = statusByte & 0x0F, kind = statusByte & 0xF0;
		if(kind === 0xC0) { onProgram(channel, bytes[0]); return; }
		if(kind !== 0xB0) return;
		const state = nrpnState.get(channel) ?? {};
		nrpnState.set(channel, state);
		const [controller, value] = bytes;
		if(controller === 0x63) { state.ch = value; state.id = undefined; state.va = undefined; }
		else if(controller === 0x62) state.id = value;
		else if(controller === 0x06) state.va = value;
		else if(controller === 0x26 && state.ch !== undefined && state.id !== undefined && state.va !== undefined) onNrpn(channel, state.ch, state.id, state.va, value);
	}
	return chunk => {
		for(const byte of chunk) {
			if(byte === 0xF0) { sysexBytes = [byte]; continue; }
			if(sysexBytes) {
				sysexBytes.push(byte);
				if(byte === 0xF7) { onSysex(sysexBytes); sysexBytes = null; }
				continue;
			}
			if(byte >= 0xF8) continue;
			if(byte & 0x80) { status = byte >= 0xF0 ? 0 : byte; data = []; continue; }
			if(!status) continue;
			data.push(byte);
			if(data.length === length(status)) { message(status, data); data = []; }
		}
	};
}

const RECONNECT_MS = 3000;
// The Qu sends Active Sense about every 300 ms when idle, so silence means it's gone.
const SILENCE_MS = 5000;

/**
 * Connect to a Qu.
 * @param {object} options
 * @param {{ desk: { ip: string, port: number } }} options.config
 * @param {import('./index.js').DriverEvents} options.events
 * @param {{ info: Function, warn: Function, error: Function, debug: Function }} options.logger
 */
function createQuDriver({ config, events, logger }) {
	let socket = null, stopped = true, loaded = false, syncing = false;
	let reconnectTimer = null, silenceTimer = null, helloTimer = null;
	let midiChannel = null, channels = [], byCh = new Map();
	// Every parameter the Qu has pushed, by "CH ID VX".
	const state = new Map();
	const key = (ch, id, vx) => ch + ' ' + id + ' ' + vx;

	function write(bytes) {
		if(socket && !socket.destroyed && socket.writable) socket.write(bytes);
	}
	const askState = () => write(sysex(ALL_CALL, 0x10, 0x00));

	/** Report a send value from the Qu, when it is one musicians use. */
	function report(ch, id, vx) {
		const channel = byCh.get(ch);
		const parameter = Object.keys(PARAMETER_IDS).find(name => PARAMETER_IDS[name] === id);
		const mix = vx + 1;
		if(!loaded || !channel || !parameter || mix < 1 || mix > MIXES) return;
		if(parameter === 'pan' && !STEREO_MIXES.has(mix)) return;
		const value = fromDesk(parameter, state.get(key(ch, id, vx)));
		if(value !== null) events.send(channel.number, mix, parameter, value);
	}

	function onSysex(bytes) {
		if(bytes.length < 11 || SYSEX_HEADER.some((byte, index) => bytes[index] !== byte)) return;
		const channel = bytes[8], command = bytes[9];
		if(command === 0x11 && !loaded) {
			// System state reply: the model and this Qu's MIDI channel.
			midiChannel = channel & 0x0F;
			const [model, inputs] = MODELS[bytes[10]] ?? ['Qu', 32];
			channels = channelLayout(inputs);
			byCh = new Map(channels.map(entry => [entry.ch, entry]));
			syncing = true;
			logger.info(`The mixer is a ${model} on MIDI channel ${midiChannel + 1}.`);
		} else if(command === 0x14 && syncing) {
			syncing = false;
			clearInterval(helloTimer);
			if(!loaded) {
				loaded = true;
				events.ready({
					channels: channels.map(entry => ({ number: entry.number, name: entry.defaultName })),
					mixes: MIX_NAMES.map((name, index) => ({ number: index + 1, name, stereo: STEREO_MIXES.has(index + 1) })),
				});
				for(const entry of channels) write(sysex(midiChannel, 0x01, entry.ch));
				for(let index = 0; index < MIXES; index++) write(sysex(midiChannel, 0x01, 0x60 + index));
			} else {
				// A refresh after a scene recall: send what changed.
				events.sendsChanged();
			}
		} else if(command === 0x02 && loaded) {
			const ch = bytes[10], name = String.fromCharCode(...bytes.slice(11, -1)).replace(/\0+$/, '').trim();
			const channel = byCh.get(ch);
			if(channel) events.name('channel', channel.number, name || channel.defaultName);
			else if(ch >= 0x60 && ch < 0x60 + MIXES) events.name('mix', ch - 0x60 + 1, name || MIX_NAMES[ch - 0x60]);
		}
	}

	function onNrpn(channel, ch, id, va, vx) {
		if(midiChannel === null || channel !== midiChannel) return;
		state.set(key(ch, id, vx), va);
		if(!syncing) report(ch, id, vx);
	}

	function onProgram(channel, program) {
		if(!loaded || channel !== midiChannel) return;
		events.scene(program + 1, 'Scene ' + (program + 1));
		// Ask for the whole state again; sends are reported once it has arrived.
		syncing = true;
		askState();
	}

	function watchSilence(current) {
		clearTimeout(silenceTimer);
		silenceTimer = setTimeout(() => { if(current === socket) { logger.warn('The Qu stopped answering.'); current.destroy(); } }, SILENCE_MS);
	}

	function connect() {
		if(stopped || !config.desk.ip) return;
		const reader = createQuReader({ onNrpn, onSysex, onProgram });
		const current = net.connect({ host: config.desk.ip, port: Number(config.desk.port) || meta.defaultPorts.desk });
		socket = current;
		current.setNoDelay(true);
		current.on('connect', () => {
			logger.info(`Connected to the Qu at ${config.desk.ip}.`);
			askState();
			helloTimer = setInterval(() => { if(loaded || current !== socket) clearInterval(helloTimer); else askState(); }, RECONNECT_MS);
			watchSilence(current);
		});
		current.on('data', chunk => { watchSilence(current); reader(chunk); });
		current.on('error', error => logger.debug('Qu connection: ' + error.message));
		current.on('close', () => {
			if(current !== socket) return;
			socket = null;
			clearTimeout(silenceTimer);
			clearInterval(helloTimer);
			state.clear();
			syncing = false;
			midiChannel = null;
			if(loaded) {
				loaded = false;
				logger.warn('Lost the connection to the Qu. Reconnecting…');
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
			clearTimeout(silenceTimer);
			clearInterval(helloTimer);
			loaded = false;
			const previous = socket;
			socket = null;
			if(previous && !previous.destroyed) {
				if(onClosed) previous.once('close', onClosed);
				previous.destroy();
			} else if(onClosed) onClosed();
		},

		/** The Qu pushed every value when connecting, so requests are answered from that. */
		requestSend(channel, mix, parameter) {
			const entry = channels[channel - 1], id = PARAMETER_IDS[parameter];
			if(!entry || id === undefined || !state.has(key(entry.ch, id, mix - 1))) return;
			setImmediate(() => report(entry.ch, id, mix - 1));
		},

		setSend(channel, mix, parameter, value) {
			const entry = channels[channel - 1], id = PARAMETER_IDS[parameter];
			if(!entry || id === undefined || mix < 1 || mix > MIXES || midiChannel === null) return;
			if(parameter === 'pan' && !STEREO_MIXES.has(mix)) return;
			const va = toDesk(parameter, value);
			state.set(key(entry.ch, id, mix - 1), va);
			write(nrpn(midiChannel, entry.ch, id, va, mix - 1));
		},

		setName(kind, number, name) {
			if(midiChannel === null) return;
			const ch = kind === 'channel' ? channels[number - 1]?.ch : number >= 1 && number <= MIXES ? 0x60 + number - 1 : undefined;
			if(ch === undefined) return;
			// Names are 7-bit ASCII; anything else becomes "?".
			const bytes = [...String(name).slice(0, 6)].map(char => char.charCodeAt(0) < 0x80 && char.charCodeAt(0) >= 0x20 ? char.charCodeAt(0) : 0x3F);
			write(sysex(midiChannel, 0x03, ch, ...bytes));
		},

		clearRequests() {},
	};
}

module.exports = { meta, create: createQuDriver, channelLayout, valueToDb, dbToValue, valueToPan, panToValue, nrpn, sysex, createQuReader, MODELS, MIX_NAMES, PARAMETER_IDS, SYSEX_HEADER };
