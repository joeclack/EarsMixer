"use strict";
// Behringer X32 and Midas M32 consoles, using their OSC protocol over UDP
// port 10023. The console answers whoever asks, on the port the request came
// from, and sends changes to clients that renewed /xremote in the last 10 s.
//
// Musicians' channels are the 32 inputs, then the 8 aux inputs (33–40) and
// the 8 FX returns (41–48). Their mixes are the 16 mix buses; a linked pair
// (1-2, 3-4 …) is one stereo mix numbered by its odd bus.
//
// Levels are 0..1 fader positions on the X32's four-segment law; pans are 0..1
// with 0.5 centre; a send is on when `on` is 1.
const osc = require("osc");
const { QueryQueue } = require('../../query-queue.js');
const { clampLevel, clampPan, LEVEL_OFF } = require('../model.js');

const meta = Object.freeze({
	id: 'x32',
	label: 'Behringer X32 / Midas M32',
	mixLabel: 'Mix bus',
	mixesLabel: 'Mix buses',
	defaultPorts: Object.freeze({ desk: 10023, receive: 10024 }),
	// The console replies to the port it was asked from, so there is no port to set on it.
	fields: Object.freeze({ address: true, deskPort: true, receivePort: false }),
	setupHint: 'Enter the console\'s IP address (Setup › Network). Remote control over OSC is always on, on port 10023.',
	selectable: true,
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: true, scenes: true, rename: true }),
});

const BUSES = 16;
const NAME_LENGTH = 12;
// Musicians' channels: [first channel number, X32 address prefix, count, name until one is set].
const SOURCES = [[1, 'ch', 32, 'Ch'], [33, 'auxin', 8, 'Aux In'], [41, 'fxrtn', 8, 'FX Return']];
const CHANNELS = SOURCES.reduce((total, [, , count]) => total + count, 0);
const KEEPALIVE_MS = 8000;

const two = number => String(number).padStart(2, '0');

/** The X32 address prefix of a musician's channel, such as /ch/05 or /auxin/02. */
function sourcePrefix(channel) {
	for(const [first, kind, count] of SOURCES) if(channel >= first && channel < first + count) return `/${kind}/${two(channel - first + 1)}`;
	return null;
}

/** What the console shows for a channel with no name, such as "Ch 5" or "Aux In 2". */
function defaultName(channel) {
	for(const [first, , count, label] of SOURCES) if(channel >= first && channel < first + count) return label + ' ' + (channel - first + 1);
	return 'Channel ' + channel;
}

/** A musician's channel number from an X32 kind and number. */
function sourceChannel(kind, number) {
	const source = SOURCES.find(([, name]) => name === kind);
	return source && number >= 1 && number <= source[2] ? source[0] + number - 1 : null;
}

/** dB from an X32 fader position (0..1). */
function faderToDb(f) {
	if(!Number.isFinite(f)) return null;
	if(f <= 0) return LEVEL_OFF;
	const db = f >= 0.5 ? f * 40 - 30 : f >= 0.25 ? f * 80 - 50 : f >= 0.0625 ? f * 160 - 70 : f * 480 - 90;
	// To 0.1 dB, as the console shows it, so a level set here reads back the same.
	return clampLevel(Math.round(db * 10) / 10 || 0);
}

/** An X32 fader position (0..1) from dB, on the console's 1024 steps. */
function dbToFader(db) {
	if(!Number.isFinite(db) || db <= -90) return 0;
	const f = db < -60 ? (db + 90) / 480 : db < -30 ? (db + 70) / 160 : db < -10 ? (db + 50) / 80 : (db + 30) / 40;
	return Math.round(Math.max(0, Math.min(1, f)) * 1023) / 1023;
}

/** A desk value in mix model units, or null when it can't be read. */
function fromDesk(parameter, value) {
	if(parameter === 'level') return faderToDb(value);
	if(parameter === 'pan') return Number.isFinite(value) ? clampPan(Math.round((value * 2 - 1) * 1000) / 1000) : null;
	if(parameter === 'on') return value === 1 || value === 0 ? value === 1 : null;
	return null;
}

/** A mix model value as an OSC argument for the console. */
function toDesk(parameter, value) {
	if(parameter === 'level') return { type: 'f', value: dbToFader(value) };
	if(parameter === 'pan') return { type: 'f', value: (value + 1) / 2 };
	return { type: 'i', value: value ? 1 : 0 };
}

const sendAddress = (channel, bus, parameter) => `${sourcePrefix(channel)}/mix/${two(bus)}/${parameter}`;
const linkAddress = pair => `/config/buslink/${pair * 2 - 1}-${pair * 2}`;
const busNameAddress = bus => `/bus/${two(bus)}/config/name`;
const sceneNameAddress = scene => `/-show/showfile/scene/${String(scene).padStart(3, '0')}/name`;

const SEND = /^\/(ch|auxin|fxrtn)\/(\d\d)\/mix\/(\d\d)\/(level|pan|on)$/;
const SOURCE_NAME = /^\/(ch|auxin|fxrtn)\/(\d\d)\/config\/name$/;
const BUS_NAME = /^\/bus\/(\d\d)\/config\/name$/;
const BUS_LINK = /^\/config\/buslink\/(\d+)-(\d+)$/;
const SCENE = '/-show/prepos/current';
const SCENE_NAME = /^\/-show\/showfile\/scene\/(\d{3})\/name$/;

/**
 * Connect to an X32 or M32.
 * @param {object} options
 * @param {{ desk: { ip: string, port: number }, osc: { port: number } }} options.config
 * @param {import('./index.js').DriverEvents} options.events
 * @param {{ info: Function, warn: Function, error: Function, debug: Function }} options.logger
 * @param {(address: string) => boolean} [options.allowedSource]
 */
function createX32Driver({ config, events, logger, allowedSource = () => true }) {
	let udpPort;
	let loaded = false;
	let retryTimer = null, keepaliveTimer = null;
	// Names and bus links by address, while loading and after.
	const metadata = new Map();
	let scene = null;
	// The last level set at each send address, as dB and as the fader position sent.
	// Below -30 dB the console's steps are coarser than 0.1 dB, so a level read
	// back would differ slightly from the one a musician set; this keeps it.
	const lastLevels = new Map();

	const deskPort = () => Number(config.desk.port) || meta.defaultPorts.desk;
	const deskSend = message => { if(udpPort && config.desk.ip) udpPort.send(message, config.desk.ip, deskPort()); };
	const queryQueue = new QueryQueue(deskSend, { querySuffix: '' });

	const linked = bus => metadata.get(linkAddress(Math.ceil(bus / 2)))?.args[0] === 1;
	/** The model's mix for a bus: a linked pair is its odd bus. */
	const mixOf = bus => linked(bus) && bus % 2 === 0 ? bus - 1 : bus;

	function metadataAddresses() {
		const addresses = [];
		for(let pair = 1; pair <= BUSES / 2; pair++) addresses.push(linkAddress(pair));
		for(let bus = 1; bus <= BUSES; bus++) addresses.push(busNameAddress(bus));
		for(let channel = 1; channel <= CHANNELS; channel++) addresses.push(sourcePrefix(channel) + '/config/name');
		return addresses;
	}

	function inventory() {
		const name = address => String(metadata.get(address)?.args[0] ?? '');
		const channels = Array.from({ length: CHANNELS }, (_, index) => {
			const number = index + 1;
			return { number, name: name(sourcePrefix(number) + '/config/name') || defaultName(number) };
		});
		const mixes = [];
		for(let bus = 1; bus <= BUSES; bus++) {
			if(mixOf(bus) !== bus) continue;
			mixes.push({ number: bus, name: name(busNameAddress(bus)) || 'Bus ' + bus, stereo: linked(bus) });
		}
		return { channels, mixes };
	}

	/** Ask for whatever metadata is still missing, until all of it has arrived. */
	function loadMissing() {
		if(loaded || !udpPort) return;
		const missing = metadataAddresses().filter(address => !metadata.has(address));
		if(!missing.length) {
			loaded = true;
			clearTimeout(retryTimer);
			events.ready(inventory());
			deskSend({ address: SCENE, args: [] });
			return;
		}
		for(const address of missing) queryQueue.request(address);
		clearTimeout(retryTimer);
		retryTimer = setTimeout(loadMissing, 3000);
	}

	function resetLoading() {
		queryQueue.clear();
		metadata.clear();
		lastLevels.clear();
		loaded = false;
		scene = null;
	}

	function keepalive() {
		deskSend({ address: '/xremote', args: [] });
	}

	function onMessage(message, timeTag, info) {
		if(!allowedSource(info?.address)) {
			logger.debug("Ignored OSC from unexpected address " + info?.address);
			return;
		}
		logger.debug("Message received over UDP: " + JSON.stringify(message));
		queryQueue.received(message.address);
		const value = message.args?.[0];
		let match;

		if((match = BUS_LINK.exec(message.address))) {
			const changed = metadata.has(message.address) && metadata.get(message.address).args[0] !== value;
			metadata.set(message.address, message);
			// Linking or unlinking buses changes the mixes: read everything again.
			if(loaded && changed) {
				resetLoading();
				events.reset();
				loadMissing();
			} else if(!loaded) loadMissing();
			return;
		}
		if((match = SOURCE_NAME.exec(message.address)) || (match = BUS_NAME.exec(message.address))) {
			if(typeof value !== 'string') return;
			metadata.set(message.address, message);
			if(!loaded) { loadMissing(); return; }
			if(match.length === 3) {
				const channel = sourceChannel(match[1], Number(match[2]));
				if(channel) events.name('channel', channel, value || defaultName(channel));
			} else {
				const bus = Number(match[1]);
				if(mixOf(bus) === bus) events.name('mix', bus, value || 'Bus ' + bus);
			}
			return;
		}
		if(!loaded) return;

		if((match = SEND.exec(message.address))) {
			const channel = sourceChannel(match[1], Number(match[2])), bus = Number(match[3]), parameter = match[4];
			// The even bus of a linked pair follows the odd one; its own messages repeat it.
			if(!channel || bus < 1 || bus > BUSES || mixOf(bus) !== bus) return;
			const sent = parameter === 'level' ? lastLevels.get(message.address) : undefined;
			const converted = sent && Math.abs(sent.fader - value) < 1e-4 ? sent.db : fromDesk(parameter, value);
			if(converted !== null) events.send(channel, bus, parameter, converted);
			return;
		}
		if(message.address === SCENE) {
			if(!Number.isInteger(value)) return;
			// Recalling a scene changes sends on the desk.
			if(scene !== null && scene !== value) {
				queryQueue.clear();
				events.sendsChanged();
			}
			scene = value;
			if(value < 0) events.scene(null, '');
			else deskSend({ address: sceneNameAddress(value), args: [] });
			return;
		}
		if((match = SCENE_NAME.exec(message.address)) && Number(match[1]) === scene && typeof value === 'string') {
			events.scene(scene, value);
		}
	}

	function onError(err) {
		if(err.code == "EHOSTDOWN" || err.code == "EHOSTUNREACH") {
			logger.error(err.address + " is not responding");
			return;
		}
		if(err.code == "EADDRINUSE" || err.code == "EACCES") {
			logger.error(`OSC port ${config.osc.port} is ${err.code == "EACCES" ? "not permitted" : "already in use"}. ` +
				`Close whatever is using it or change the OSC Receive Port in the admin area.`);
			process.exit(1);
		}
		if(/malformed type tag/i.test(String(err && err.message))) { logger.debug("Untagged OSC packet: " + err.message); return; }
		logger.error("UDP error: " + (err && err.stack ? err.stack : err));
	}

	return {
		meta,

		start() {
			udpPort = new osc.UDPPort({ localAddress: process.env.OSC_WEBMIXER_BIND_ADDRESS || "0.0.0.0", localPort: Number(config.osc.port) || 0, metadata: false });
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
			if(sourcePrefix(channel) && mix >= 1 && mix <= BUSES) queryQueue.request(sendAddress(channel, mix, parameter), priority);
		},

		setSend(channel, mix, parameter, value) {
			if(!sourcePrefix(channel) || mix < 1 || mix > BUSES) return;
			const message = { address: sendAddress(channel, mix, parameter), args: [toDesk(parameter, value)] };
			if(parameter === 'level') lastLevels.set(message.address, { fader: message.args[0].value, db: value });
			deskSend(message);
			logger.debug(`Sent ${JSON.stringify(message)} to the desk (${config.desk.ip}:${deskPort()})`);
		},

		/** Rename a channel or mix bus. The console keeps 12 characters. */
		setName(kind, number, name) {
			const address = kind === 'channel' ? sourcePrefix(number) && sourcePrefix(number) + '/config/name' : busNameAddress(number);
			if(address) deskSend({ address, args: [{ type: 's', value: String(name).slice(0, NAME_LENGTH) }] });
		},

		clearRequests() {
			queryQueue.clear();
		},
	};
}

module.exports = { meta, create: createX32Driver, fromDesk, toDesk, faderToDb, dbToFader, sendAddress, sourcePrefix, sourceChannel, CHANNELS, BUSES };
