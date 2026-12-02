"use strict";
// Allen & Heath SQ-5, SQ-6 and SQ-7, using their MIDI protocol over TCP port
// 51325 (Allen & Heath "SQ MIDI Protocol", Issue 5, firmware 1.5 and later).
//
// The TCP stream is plain MIDI bytes on the SQ's MIDI channel. Parameters are
// NRPN messages: Bn 63 MSB, Bn 62 LSB, Bn 06 VC, Bn 26 VF. A "get" is
// Bn 63 MSB, Bn 62 LSB, Bn 60 7F and the SQ answers with the NRPN. Changes made
// on the desk are sent the same way.
//
// Musicians' channels are inputs 1–48 then FX returns 1–8 (49–56). Their mixes
// are Aux 1–12. A send's on/off is its assignment to the aux.
//
// Levels assume the SQ's default "NRPN Fader Law" of Linear Taper, where the
// 14-bit value is linear in dB: 0 is -inf, 15196 is 0 dB and each dB is 118.723
// (fitted to the protocol's level table, to within one step).
// The SQ doesn't send names or whether an aux is stereo over MIDI, so names
// come from Desk settings and every aux is treated as mono.
const net = require('node:net');
const { clampLevel, clampPan, LEVEL_OFF } = require('../model.js');

const meta = Object.freeze({
	id: 'sq',
	label: 'Allen & Heath SQ (SQ-5, SQ-6, SQ-7)',
	mixLabel: 'Aux',
	mixesLabel: 'Aux mixes',
	defaultPorts: Object.freeze({ desk: 51325, receive: 0 }),
	fields: Object.freeze({ address: true, deskPort: true, receivePort: false, midiChannel: true }),
	setupHint: 'Enter the SQ\'s IP address and its MIDI channel (Utility › General › MIDI). Leave NRPN Fader Law on Linear Taper. The SQ doesn\'t share channel names over MIDI, so name channels and mixes here.',
	selectable: true,
	beta: true,
	// names: false means the desk can't report or take names, so EarsMixer keeps them.
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: false, scenes: true, rename: false, names: false }),
});

const INPUTS = 48;
const FX_RETURNS = 8;
const CHANNELS = INPUTS + FX_RETURNS;
const AUXES = 12;
const RECONNECT_MS = 3000;
const ZERO_DB = 15196, PER_DB = 118.723;
const QUERY_GAP_MS = 4;

// First parameter number (MSB << 7 | LSB) for input 1 → Aux 1 and FX return 1 → Aux 1.
// Each further source adds 12, each further aux adds 1.
const BASES = {
	level: { input: 0x40 << 7 | 0x44, fx: 0x46 << 7 | 0x14 },
	pan: { input: 0x50 << 7 | 0x44, fx: 0x56 << 7 | 0x14 },
	on: { input: 0x60 << 7 | 0x44, fx: 0x66 << 7 | 0x14 },
};

/** The NRPN parameter number of a send, or null when there is none. */
function parameterNumber(channel, aux, parameter) {
	const base = BASES[parameter];
	if(!base || !Number.isInteger(aux) || aux < 1 || aux > AUXES) return null;
	if(channel >= 1 && channel <= INPUTS) return base.input + (channel - 1) * AUXES + (aux - 1);
	if(channel > INPUTS && channel <= CHANNELS) return base.fx + (channel - INPUTS - 1) * AUXES + (aux - 1);
	return null;
}

/** The send a parameter number belongs to: { channel, aux, parameter }, or null. */
function sendOf(number) {
	for(const [parameter, base] of Object.entries(BASES)) {
		for(const [kind, first, count, offset] of [['input', base.input, INPUTS, 0], ['fx', base.fx, FX_RETURNS, INPUTS]]) {
			const index = number - first;
			if(index >= 0 && index < count * AUXES) return { channel: offset + Math.floor(index / AUXES) + 1, aux: index % AUXES + 1, parameter, kind };
		}
	}
	return null;
}

/** dB from a 14-bit linear taper level. */
function valueToDb(value) {
	if(!Number.isInteger(value) || value <= 0) return LEVEL_OFF;
	const db = (value - ZERO_DB) / PER_DB;
	// The SQ's quietest level above -inf is -89 dB.
	if(db < -89.5) return LEVEL_OFF;
	return clampLevel(Math.round(db * 10) / 10 || 0);
}

/** A 14-bit linear taper level from dB. */
function dbToValue(db) {
	if(!Number.isFinite(db) || db <= -89.5) return 0;
	return Math.max(0, Math.min(16383, Math.round(ZERO_DB + Math.min(db, 10) * PER_DB)));
}

/** A model pan (-1..1) from 14 bits: 0 left, 8191 centre, 16383 right. */
function valueToPan(value) {
	if(!Number.isInteger(value)) return null;
	const pan = value >= 8191 ? (value - 8191) / 8192 : (value - 8191) / 8191;
	return clampPan(Math.round(pan * 1000) / 1000);
}

function panToValue(pan) {
	return pan >= 0 ? Math.min(16383, 8191 + Math.round(pan * 8192)) : Math.max(0, 8191 + Math.round(pan * 8191));
}

function fromDesk(parameter, value) {
	if(parameter === 'level') return valueToDb(value);
	if(parameter === 'pan') return valueToPan(value);
	if(parameter === 'on') return value === 1 || value === 0 ? value === 1 : null;
	return null;
}

function toDesk(parameter, value) {
	if(parameter === 'level') return dbToValue(value);
	if(parameter === 'pan') return panToValue(value);
	return value ? 1 : 0;
}

/** The bytes of an NRPN set: Bn 63 MSB, Bn 62 LSB, Bn 06 VC, Bn 26 VF. */
function nrpnSet(channel, number, value) {
	const status = 0xB0 | channel;
	return Buffer.from([status, 0x63, number >> 7, status, 0x62, number & 0x7F, status, 0x06, value >> 7 & 0x7F, status, 0x26, value & 0x7F]);
}

/** The bytes of an NRPN get: Bn 63 MSB, Bn 62 LSB, Bn 60 7F. */
function nrpnGet(channel, number) {
	const status = 0xB0 | channel;
	return Buffer.from([status, 0x63, number >> 7, status, 0x62, number & 0x7F, status, 0x60, 0x7F]);
}

/**
 * Reads a MIDI byte stream and reports NRPN values and scene recalls on one
 * MIDI channel. Handles running status and messages split across packets.
 */
function createMidiReader(channel, { onNrpn, onScene }) {
	let status = 0, data = [];
	const nrpn = { msb: null, lsb: null, coarse: null };
	let bank = 0;
	function message(statusByte, bytes) {
		if((statusByte & 0x0F) !== channel) return;
		const kind = statusByte & 0xF0;
		if(kind === 0xC0) { onScene(bank * 128 + bytes[0] + 1); return; }
		if(kind !== 0xB0) return;
		const [controller, value] = bytes;
		if(controller === 0x00) bank = value;
		else if(controller === 0x63) { nrpn.msb = value; nrpn.lsb = null; nrpn.coarse = null; }
		else if(controller === 0x62) { nrpn.lsb = value; nrpn.coarse = null; }
		else if(controller === 0x06) nrpn.coarse = value;
		else if(controller === 0x26 && nrpn.msb !== null && nrpn.lsb !== null && nrpn.coarse !== null)
			onNrpn(nrpn.msb << 7 | nrpn.lsb, nrpn.coarse << 7 | value);
	}
	const length = byte => { const kind = byte & 0xF0; return kind === 0xC0 || kind === 0xD0 ? 1 : kind >= 0x80 && kind <= 0xE0 ? 2 : 0; };
	let inSysex = false;
	return chunk => {
		for(const byte of chunk) {
			if(byte === 0xF0) { inSysex = true; continue; }
			if(inSysex) { if(byte === 0xF7) inSysex = false; continue; }
			if(byte >= 0xF8) continue; // real-time bytes can appear anywhere
			if(byte & 0x80) { status = byte >= 0xF0 ? 0 : byte; data = []; continue; }
			if(!status) continue;
			data.push(byte);
			if(data.length === length(status)) { message(status, data); data = []; }
		}
	};
}

/**
 * Connect to an SQ.
 * @param {object} options
 * @param {{ desk: { ip: string, port: number, midiChannel?: number } }} options.config
 * @param {import('./index.js').DriverEvents} options.events
 * @param {{ info: Function, warn: Function, error: Function, debug: Function }} options.logger
 */
function createSqDriver({ config, events, logger }) {
	const midiChannel = Math.min(16, Math.max(1, Number(config.desk.midiChannel) || 1)) - 1;
	let socket = null, stopped = true, loaded = false;
	let reconnectTimer = null, queryTimer = null;
	const queue = [];
	// The last level set per parameter, so a level read back reports what was set.
	const lastLevels = new Map();

	function write(bytes) {
		if(socket && !socket.destroyed && socket.writable) socket.write(bytes);
	}

	/** Gets are spaced out so a mix loading doesn't flood the desk. */
	function pump() {
		if(queryTimer || !queue.length) return;
		write(nrpnGet(midiChannel, queue.shift()));
		queryTimer = setTimeout(() => { queryTimer = null; pump(); }, QUERY_GAP_MS);
	}
	function get(number, priority) {
		if(queue.includes(number)) return;
		if(priority) queue.unshift(number); else queue.push(number);
		pump();
	}

	function onNrpn(number, value) {
		const send = sendOf(number);
		if(!send) return;
		if(!loaded) {
			// The first answer shows the SQ is there and speaking on this channel.
			loaded = true;
			events.ready({
				channels: Array.from({ length: CHANNELS }, (_, index) => ({ number: index + 1, name: index < INPUTS ? 'Ip ' + (index + 1) : 'FX ' + (index - INPUTS + 1) + ' Rtn' })),
				mixes: Array.from({ length: AUXES }, (_, index) => ({ number: index + 1, name: 'Aux ' + (index + 1), stereo: false })),
			});
		}
		const sent = send.parameter === 'level' ? lastLevels.get(number) : undefined;
		const converted = sent && sent.value === value ? sent.db : fromDesk(send.parameter, value);
		if(converted !== null) events.send(send.channel, send.aux, send.parameter, converted);
	}

	function onScene(scene) {
		if(!loaded) return;
		queue.length = 0;
		events.sendsChanged();
		events.scene(scene, 'Scene ' + scene);
	}

	function connect() {
		if(stopped || !config.desk.ip) return;
		const reader = createMidiReader(midiChannel, { onNrpn, onScene });
		const current = net.connect({ host: config.desk.ip, port: Number(config.desk.port) || meta.defaultPorts.desk });
		socket = current;
		current.setNoDelay(true);
		current.on('connect', () => {
			logger.info(`Connected to the SQ at ${config.desk.ip}. Waiting for it to answer on MIDI channel ${midiChannel + 1}.`);
			// Any answer will do; this one is Ip 1 to Aux 1.
			get(parameterNumber(1, 1, 'level'), true);
			const check = setInterval(() => { if(loaded || current !== socket) clearInterval(check); else get(parameterNumber(1, 1, 'level'), true); }, RECONNECT_MS);
		});
		current.on('data', reader);
		current.on('error', error => logger.debug('SQ connection: ' + error.message));
		current.on('close', () => {
			if(current !== socket) return;
			socket = null;
			queue.length = 0;
			if(loaded) {
				loaded = false;
				lastLevels.clear();
				logger.warn('Lost the connection to the SQ. Reconnecting…');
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
			queryTimer = null;
			queue.length = 0;
			loaded = false;
			const previous = socket;
			socket = null;
			if(previous && !previous.destroyed) {
				if(onClosed) previous.once('close', onClosed);
				previous.destroy();
			} else if(onClosed) onClosed();
		},

		requestSend(channel, mix, parameter, priority = false) {
			const number = parameterNumber(channel, mix, parameter);
			if(number !== null) get(number, priority);
		},

		setSend(channel, mix, parameter, value) {
			const number = parameterNumber(channel, mix, parameter);
			if(number === null) return;
			const raw = toDesk(parameter, value);
			if(parameter === 'level') lastLevels.set(number, { value: raw, db: value });
			write(nrpnSet(midiChannel, number, raw));
		},

		// The SQ doesn't take names over MIDI; EarsMixer keeps them (capabilities.names).
		setName() {},

		clearRequests() {
			queue.length = 0;
		},
	};
}

module.exports = { meta, create: createSqDriver, parameterNumber, sendOf, valueToDb, dbToValue, valueToPan, panToValue, nrpnSet, nrpnGet, createMidiReader, CHANNELS, AUXES, INPUTS };
