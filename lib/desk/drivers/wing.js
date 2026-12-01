"use strict";
// Behringer WING, WING Compact and WING Rack, using the WING's OSC server on
// UDP port 2223 ("WING Remote Protocols" by Patrick-Gilles Maillot, v3.0.5).
//
// An address with no arguments is a query. The WING answers floats as
// ",sff" (text, raw 0..1, value) and ints as ",sfi"; the last argument is the
// value. "/*S" subscribes to changes with plain values, and must be renewed
// within 10 seconds. The WING allows one OSC subscription at a time, held by
// whichever client asked last.
//
// Musicians' channels are the 40 channels then the 8 aux channels (41–48).
// Their mixes are the 16 buses. A bus is stereo unless its busmono is on.
// Send levels are dB (-144 is -inf), pans -100 to 100.
const osc = require("osc");
const { QueryQueue } = require('../../query-queue.js');
const { clampLevel, clampPan, LEVEL_OFF } = require('../model.js');

const meta = Object.freeze({
	id: 'wing',
	label: 'Behringer WING',
	mixLabel: 'Bus',
	mixesLabel: 'Buses',
	defaultPorts: Object.freeze({ desk: 2223, receive: 0 }),
	fields: Object.freeze({ address: true, deskPort: true, receivePort: false }),
	setupHint: 'Enter the WING\'s IP address. OSC is on UDP port 2223. The WING sends changes to one OSC client at a time, so other OSC apps can take changes away from EarsMixer.',
	selectable: true,
	beta: true,
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: true, scenes: true, rename: true }),
});

const CHANNELS = 40, AUXES = 8, BUSES = 16;
const KEEPALIVE_MS = 8000;
const NAME_LENGTH = 16;
const LEVEL_FLOOR = -144;

/** A musician's channel's address prefix: /ch/1 to /ch/40, then /aux/1 to /aux/8. */
const channelPrefix = channel => channel >= 1 && channel <= CHANNELS ? `/ch/${channel}` : channel > CHANNELS && channel <= CHANNELS + AUXES ? `/aux/${channel - CHANNELS}` : null;
const defaultName = channel => channel <= CHANNELS ? 'CH ' + channel : 'AUX ' + (channel - CHANNELS);
const sendAddress = (channel, bus, parameter) => `${channelPrefix(channel)}/send/${bus}/${parameter === 'level' ? 'lvl' : parameter}`;

/** The value from a reply or event: the last argument (",sff" and ",sfi" end with it). */
function valueOf(message) {
	const args = message.args ?? [];
	return args.length ? args[args.length - 1] : undefined;
}

function fromDesk(parameter, value) {
	if(typeof value !== 'number' || !Number.isFinite(value)) return null;
	if(parameter === 'level') return value <= LEVEL_FLOOR ? LEVEL_OFF : clampLevel(Math.round(value * 10) / 10);
	if(parameter === 'pan') return clampPan(value / 100);
	if(parameter === 'on') return value === 1 || value === 0 ? value === 1 : null;
	return null;
}

function toDesk(parameter, value) {
	if(parameter === 'level') return { type: 'f', value: value <= -144 ? LEVEL_FLOOR : value };
	if(parameter === 'pan') return { type: 'f', value: Math.round(value * 100) };
	return { type: 'i', value: value ? 1 : 0 };
}

const SEND = /^\/(ch|aux)\/(\d+)\/send\/(\d+)\/(lvl|on|pan)$/;
const NAME = /^\/(ch|aux|bus)\/(\d+)\/name$/;
const BUS_MONO = /^\/bus\/(\d+)\/busmono$/;
const SCENE = '/$ctl/lib/$actidx';
/** The active scene's name from its path, such as "I:SHOW2/scene_1.snap". */
const sceneName = path => String(path).split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, '').trim();
const SCENE_NAME = '/$ctl/lib/$active';

/**
 * Connect to a WING.
 * @param {object} options
 * @param {{ desk: { ip: string, port: number } }} options.config
 * @param {import('./index.js').DriverEvents} options.events
 * @param {{ info: Function, warn: Function, error: Function, debug: Function }} options.logger
 * @param {(address: string) => boolean} [options.allowedSource]
 */
function createWingDriver({ config, events, logger, allowedSource = () => true }) {
	let udpPort, loaded = false, retryTimer = null, keepaliveTimer = null, scene = null;
	const metadata = new Map();

	const deskPort = () => Number(config.desk.port) || meta.defaultPorts.desk;
	const deskSend = message => { if(udpPort && config.desk.ip) udpPort.send(message, config.desk.ip, deskPort()); };
	const queryQueue = new QueryQueue(deskSend, { querySuffix: '' });

	const stereo = bus => metadata.get(`/bus/${bus}/busmono`) === 0;
	const nameOf = address => typeof metadata.get(address) === 'string' ? metadata.get(address) : '';

	function metadataAddresses() {
		const addresses = [];
		for(let bus = 1; bus <= BUSES; bus++) addresses.push(`/bus/${bus}/busmono`, `/bus/${bus}/name`);
		for(let channel = 1; channel <= CHANNELS + AUXES; channel++) addresses.push(channelPrefix(channel) + '/name');
		return addresses;
	}

	function loadMissing() {
		if(loaded || !udpPort) return;
		const missing = metadataAddresses().filter(address => !metadata.has(address));
		if(missing.length) {
			for(const address of missing) queryQueue.request(address);
			clearTimeout(retryTimer);
			retryTimer = setTimeout(loadMissing, 3000);
			return;
		}
		loaded = true;
		clearTimeout(retryTimer);
		events.ready({
			channels: Array.from({ length: CHANNELS + AUXES }, (_, index) => ({ number: index + 1, name: nameOf(channelPrefix(index + 1) + '/name') || defaultName(index + 1) })),
			mixes: Array.from({ length: BUSES }, (_, index) => ({ number: index + 1, name: nameOf(`/bus/${index + 1}/name`) || 'BUS ' + (index + 1), stereo: stereo(index + 1) })),
		});
		deskSend({ address: SCENE, args: [] });
	}

	function resetLoading() {
		queryQueue.clear();
		metadata.clear();
		loaded = false;
		scene = null;
	}

	const keepalive = () => deskSend({ address: '/*S', args: [] });

	function onMessage(message, timeTag, info) {
		if(!allowedSource(info?.address)) {
			logger.debug("Ignored OSC from unexpected address " + info?.address);
			return;
		}
		logger.debug("Message received over UDP: " + JSON.stringify(message));
		queryQueue.received(message.address);
		const value = valueOf(message);
		let match;

		if((match = BUS_MONO.exec(message.address))) {
			const changed = metadata.has(message.address) && metadata.get(message.address) !== value;
			metadata.set(message.address, value);
			// A bus changing between mono and stereo changes the mixes: read everything again.
			if(loaded && changed) { resetLoading(); events.reset(); loadMissing(); }
			else if(!loaded) loadMissing();
			return;
		}
		if((match = NAME.exec(message.address))) {
			if(typeof value !== 'string') return;
			metadata.set(message.address, value);
			if(!loaded) { loadMissing(); return; }
			const number = Number(match[2]);
			if(match[1] === 'bus') { if(number <= BUSES) events.name('mix', number, value || 'BUS ' + number); }
			else {
				const channel = match[1] === 'ch' ? number : CHANNELS + number;
				if(channelPrefix(channel)) events.name('channel', channel, value || defaultName(channel));
			}
			return;
		}
		if(!loaded) return;

		if((match = SEND.exec(message.address))) {
			const channel = match[1] === 'ch' ? Number(match[2]) : CHANNELS + Number(match[2]), bus = Number(match[3]);
			const parameter = match[4] === 'lvl' ? 'level' : match[4];
			if(!channelPrefix(channel) || bus < 1 || bus > BUSES) return;
			const converted = fromDesk(parameter, value);
			if(converted !== null) events.send(channel, bus, parameter, converted);
			return;
		}
		// $actidx is the loaded scene in the open show, or 0 when none is loaded.
		if(message.address === SCENE && Number.isInteger(value)) {
			if(scene !== null && scene !== value) { queryQueue.clear(); events.sendsChanged(); }
			scene = value;
			if(value <= 0) { events.scene(null, ''); return; }
			events.scene(value, 'Scene ' + value);
			deskSend({ address: SCENE_NAME, args: [] });
			return;
		}
		if(message.address === SCENE_NAME && typeof value === 'string' && scene > 0) {
			const name = sceneName(value);
			if(name) events.scene(scene, name);
		}
	}

	function onError(err) {
		if(err.code == "EHOSTDOWN" || err.code == "EHOSTUNREACH") { logger.error(err.address + " is not responding"); return; }
		if(/malformed type tag/i.test(String(err && err.message))) { logger.debug("Untagged OSC packet: " + err.message); return; }
		logger.error("UDP error: " + (err && err.stack ? err.stack : err));
	}

	return {
		meta,

		start() {
			// The WING replies to the port it was asked from, so any free port will do.
			udpPort = new osc.UDPPort({ localAddress: process.env.OSC_WEBMIXER_BIND_ADDRESS || "0.0.0.0", localPort: 0, metadata: false });
			udpPort.on("error", onError);
			udpPort.on("message", onMessage);
			udpPort.on("ready", () => {
				keepalive();
				keepaliveTimer = setInterval(keepalive, KEEPALIVE_MS);
				loadMissing();
			});
			udpPort.open();
		},

		stop(onClosed) {
			clearTimeout(retryTimer);
			clearInterval(keepaliveTimer);
			resetLoading();
			const previous = udpPort;
			udpPort = undefined;
			if(previous) {
				if(onClosed) previous.once('close', onClosed);
				previous.close();
			} else if(onClosed) onClosed();
		},

		requestSend(channel, mix, parameter, priority = false) {
			if(channelPrefix(channel) && mix >= 1 && mix <= BUSES) queryQueue.request(sendAddress(channel, mix, parameter), priority);
		},

		setSend(channel, mix, parameter, value) {
			if(!channelPrefix(channel) || mix < 1 || mix > BUSES) return;
			deskSend({ address: sendAddress(channel, mix, parameter), args: [toDesk(parameter, value)] });
		},

		setName(kind, number, name) {
			const address = kind === 'channel' ? channelPrefix(number) && channelPrefix(number) + '/name' : number >= 1 && number <= BUSES ? `/bus/${number}/name` : null;
			if(address) deskSend({ address, args: [{ type: 's', value: String(name).slice(0, NAME_LENGTH).trimEnd() }] });
		},

		clearRequests() {
			queryQueue.clear();
		},
	};
}

module.exports = { meta, create: createWingDriver, fromDesk, toDesk, sendAddress, channelPrefix, valueOf, sceneName };
