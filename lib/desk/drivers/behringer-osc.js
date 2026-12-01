"use strict";
// The OSC protocol shared by Behringer and Midas consoles: the X32 and M32
// (x32.js) and the X Air and MR mixers (xair.js). Each file gives a profile:
// its port, channels, buses and address details; this file does the rest.
//
// The console answers whoever asks, on the port the request came from: an
// address with no arguments is a query. It sends changes to clients that
// renewed /xremote in the last 10 seconds.
//
// Levels are 0..1 fader positions on the console's four-segment law; pans are
// 0..1 with 0.5 centre; a send is on when `on` is 1. A linked bus pair is one
// stereo mix numbered by its odd bus.
const osc = require("osc");
const { QueryQueue } = require('../../query-queue.js');
const { clampLevel, clampPan, LEVEL_OFF } = require('../model.js');

const KEEPALIVE_MS = 8000;
const NAME_LENGTH = 12;

const two = number => String(number).padStart(2, '0');

/** dB from a fader position (0..1). */
function faderToDb(f) {
	if(!Number.isFinite(f)) return null;
	if(f <= 0) return LEVEL_OFF;
	const db = f >= 0.5 ? f * 40 - 30 : f >= 0.25 ? f * 80 - 50 : f >= 0.0625 ? f * 160 - 70 : f * 480 - 90;
	// To 0.1 dB, as the console shows it, so a level set here reads back the same.
	return clampLevel(Math.round(db * 10) / 10 || 0);
}

/** A fader position (0..1) from dB, on the console's 1024 steps. */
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

/**
 * Musicians' channels in order, numbered from 1.
 * @param {{ address: (index: number) => string, count: number, label: string }[]} sources
 *   Each source's address for its index (from 1) and the name the console shows when none is set.
 * @returns {{ number: number, prefix: string, defaultName: string }[]}
 */
function channelLayout(sources) {
	const channels = [];
	for(const source of sources) {
		for(let index = 1; index <= source.count; index++) {
			channels.push({ number: channels.length + 1, prefix: source.address(index), defaultName: source.count === 1 ? source.label : source.label + ' ' + index });
		}
	}
	return channels;
}

const SEND = /^(.+)\/mix\/(\d\d)\/(level|pan|on)$/;
const NAME = /^(.+)\/config\/name$/;
const BUS_LINK = /^\/config\/buslink\/(\d+)-(\d+)$/;

/**
 * A driver for one console family.
 * @param {object} profile
 * @param {object} profile.meta The driver's description (see index.js).
 * @param {(model: string | null) => { sources: object[], buses: number }} profile.layout
 *   The channels and number of buses, for the model the console reports (null when not asked).
 * @param {(bus: number) => string} profile.busAddress The bus prefix, such as /bus/01 or /bus/1.
 * @param {boolean} [profile.detectModel] Ask /xinfo for the model before loading.
 * @param {{ current: string, name: (scene: number) => string, mode?: string } | null} [profile.scenes]
 *   Where the current scene is. With `mode`, the current item is a scene only while that
 *   preference is 1 (the X32's Show control: 0 cues, 1 scenes, 2 snippets).
 */
function createBehringerDriverType(profile) {
	const { meta } = profile;
	const { pan: hasPan, mute: hasMute } = meta.capabilities;

	function create({ config, events, logger, allowedSource = () => true }) {
		let udpPort;
		let loaded = false;
		let retryTimer = null, keepaliveTimer = null;
		// The console's model and its channels and buses, once known.
		let model = null, layout = null, channels = [], byPrefix = new Map();
		// Names and bus links by address, while loading and after.
		const metadata = new Map();
		let scene = null, showControl = null;
		// The last level set at each send address, as dB and as the fader position sent.
		// Below -30 dB the console's steps are coarser than 0.1 dB, so a level read
		// back would differ slightly from the one a musician set; this keeps it.
		const lastLevels = new Map();

		const deskPort = () => Number(config.desk.port) || meta.defaultPorts.desk;
		const deskSend = message => { if(udpPort && config.desk.ip) udpPort.send(message, config.desk.ip, deskPort()); };
		const queryQueue = new QueryQueue(deskSend, { querySuffix: '' });

		const busCount = () => layout?.buses ?? 0;
		const linkAddress = pair => `/config/buslink/${pair * 2 - 1}-${pair * 2}`;
		const linked = bus => metadata.get(linkAddress(Math.ceil(bus / 2)))?.args[0] === 1;
		/** The model's mix for a bus: a linked pair is its odd bus. */
		const mixOf = bus => linked(bus) && bus % 2 === 0 ? bus - 1 : bus;
		const busNameAddress = bus => profile.busAddress(bus) + '/config/name';
		const channelPrefix = channel => channels[channel - 1]?.prefix ?? null;
		const validSend = (channel, mix) => !!channelPrefix(channel) && Number.isInteger(mix) && mix >= 1 && mix <= busCount();
		const sendAddress = (channel, bus, parameter) => `${channelPrefix(channel)}/mix/${two(bus)}/${parameter}`;
		// Sends this console has no address for are never asked or set. Send pan only exists on odd buses.
		const supported = (parameter, bus = 1) => parameter === 'level' || (parameter === 'pan' && hasPan && bus % 2 === 1) || (parameter === 'on' && hasMute);

		function useLayout(reportedModel) {
			model = reportedModel;
			layout = profile.layout(model);
			channels = channelLayout(layout.sources);
			byPrefix = new Map(channels.map(channel => [channel.prefix, channel]));
		}

		function metadataAddresses() {
			const addresses = [];
			for(let pair = 1; pair <= Math.floor(busCount() / 2); pair++) addresses.push(linkAddress(pair));
			for(let bus = 1; bus <= busCount(); bus++) addresses.push(busNameAddress(bus));
			for(const channel of channels) addresses.push(channel.prefix + '/config/name');
			return addresses;
		}

		function inventory() {
			const name = address => String(metadata.get(address)?.args[0] ?? '');
			const mixes = [];
			for(let bus = 1; bus <= busCount(); bus++) {
				if(mixOf(bus) !== bus) continue;
				// Without send pan, a linked pair is still one mix but can't be panned.
				mixes.push({ number: bus, name: name(busNameAddress(bus)) || 'Bus ' + bus, stereo: linked(bus) && hasPan });
			}
			return {
				channels: channels.map(channel => ({ number: channel.number, name: name(channel.prefix + '/config/name') || channel.defaultName })),
				mixes,
			};
		}

		/** Ask for the model (when needed) and whatever metadata is missing, until all of it has arrived. */
		function loadMissing() {
			if(loaded || !udpPort) return;
			clearTimeout(retryTimer);
			retryTimer = setTimeout(loadMissing, 3000);
			if(!layout) { deskSend({ address: '/xinfo', args: [] }); return; }
			const missing = metadataAddresses().filter(address => !metadata.has(address));
			if(missing.length) { for(const address of missing) queryQueue.request(address); return; }
			loaded = true;
			clearTimeout(retryTimer);
			if(model) logger.info(`The mixer is a ${model}.`);
			events.ready(inventory());
			if(profile.scenes?.mode) deskSend({ address: profile.scenes.mode, args: [] });
			if(profile.scenes) deskSend({ address: profile.scenes.current, args: [] });
		}

		/** Name the current scene, cue or snippet. */
		function reportScene() {
			if(scene === null) return;
			if(scene < 0) { events.scene(null, ''); return; }
			const kind = profile.scenes.mode ? showControl : 1;
			if(kind === 1) deskSend({ address: profile.scenes.name(scene), args: [] });
			else if(kind === 0) events.scene(scene, 'Cue ' + scene);
			else if(kind === 2) events.scene(scene, 'Snippet ' + scene);
		}

		function resetLoading() {
			queryQueue.clear();
			metadata.clear();
			lastLevels.clear();
			loaded = false;
			scene = null;
			showControl = null;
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

			if(message.address === '/xinfo') {
				// Arguments: address, console name, model, firmware version.
				if(!layout) {
					useLayout(typeof message.args?.[2] === 'string' ? message.args[2] : null);
					loadMissing();
				}
				return;
			}
			if(!layout) return;

			if(BUS_LINK.test(message.address)) {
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
			if((match = NAME.exec(message.address))) {
				if(typeof value !== 'string') return;
				const channel = byPrefix.get(match[1]);
				const bus = channel ? null : Array.from({ length: busCount() }, (_, index) => index + 1).find(number => profile.busAddress(number) === match[1]);
				if(!channel && !bus) return;
				metadata.set(message.address, message);
				if(!loaded) { loadMissing(); return; }
				if(channel) events.name('channel', channel.number, value || channel.defaultName);
				else if(mixOf(bus) === bus) events.name('mix', bus, value || 'Bus ' + bus);
				return;
			}
			if(!loaded) return;

			if((match = SEND.exec(message.address))) {
				const channel = byPrefix.get(match[1]), bus = Number(match[2]), parameter = match[3];
				// The even bus of a linked pair follows the odd one; its own messages repeat it.
				if(!channel || bus < 1 || bus > busCount() || mixOf(bus) !== bus || !supported(parameter, bus)) return;
				const sent = parameter === 'level' ? lastLevels.get(message.address) : undefined;
				const converted = sent && Math.abs(sent.fader - value) < 1e-4 ? sent.db : fromDesk(parameter, value);
				if(converted !== null) events.send(channel.number, bus, parameter, converted);
				return;
			}
			if(profile.scenes && message.address === profile.scenes.current) {
				if(!Number.isInteger(value)) return;
				// Recalling a scene changes sends on the desk.
				if(scene !== null && scene !== value) {
					queryQueue.clear();
					events.sendsChanged();
				}
				scene = value;
				reportScene();
				return;
			}
			if(profile.scenes?.mode && message.address === profile.scenes.mode) {
				if(!Number.isInteger(value) || value === showControl) return;
				showControl = value;
				reportScene();
				return;
			}
			if(profile.scenes && scene !== null && (!profile.scenes.mode || showControl === 1) && message.address === profile.scenes.name(scene) && typeof value === 'string') {
				events.scene(scene, value);
			}
		}

		function onError(err) {
			if(err.code == "EHOSTDOWN" || err.code == "EHOSTUNREACH") {
				logger.error(err.address + " is not responding");
				return;
			}
			if(err.code == "EACCES") {
				logger.error(`Could not open a UDP port to talk to the ${meta.label}: ` + err.message);
				return;
			}
			if(/malformed type tag/i.test(String(err && err.message))) { logger.debug("Untagged OSC packet: " + err.message); return; }
			logger.error("UDP error: " + (err && err.stack ? err.stack : err));
		}

		return {
			meta,

			start() {
				if(!profile.detectModel) useLayout(null);
				// The console replies to the port it was asked from, so any free port will do.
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
				if(validSend(channel, mix) && supported(parameter, mix)) queryQueue.request(sendAddress(channel, mix, parameter), priority);
			},

			setSend(channel, mix, parameter, value) {
				if(!validSend(channel, mix) || !supported(parameter, mix)) return;
				const message = { address: sendAddress(channel, mix, parameter), args: [toDesk(parameter, value)] };
				if(parameter === 'level') lastLevels.set(message.address, { fader: message.args[0].value, db: value });
				deskSend(message);
				logger.debug(`Sent ${JSON.stringify(message)} to the desk (${config.desk.ip}:${deskPort()})`);
			},

			/** Rename a channel or bus. The console keeps 12 characters. */
			setName(kind, number, name) {
				const address = kind === 'channel' ? channelPrefix(number) && channelPrefix(number) + '/config/name'
					: number >= 1 && number <= busCount() ? busNameAddress(number) : null;
				if(address) deskSend({ address, args: [{ type: 's', value: String(name).slice(0, NAME_LENGTH).trimEnd() }] });
			},

			clearRequests() {
				queryQueue.clear();
			},
		};
	}

	return { meta, create };
}

module.exports = { createBehringerDriverType, channelLayout, faderToDb, dbToFader, fromDesk, toDesk, two };
