"use strict";
// DiGiCo SD and Quantum consoles, using the DiGiCo iPad OSC protocol over UDP.
//
// Levels are dB, as in the mix model. Pans are 0..1 (0.5 centre) and sends
// are on when send_on is 1.
const osc = require("osc");
const { QueryQueue } = require('../../query-queue.js');
const { clampLevel, clampPan } = require('../model.js');

const meta = Object.freeze({
	id: 'digico',
	label: 'DiGiCo SD / Quantum',
	mixLabel: 'AUX',
	mixesLabel: 'AUX mixes',
	defaultPorts: Object.freeze({ desk: 9000, receive: 8000 }),
	// Connection settings this desk needs: its address, the port it listens on and the port it replies to.
	fields: Object.freeze({ address: true, deskPort: true, receivePort: true }),
	setupHint: 'On the console: Setup › External Control › DiGiCo iPad. Use the same ports there.',
	selectable: true,
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: true, scenes: true, rename: true }),
});

const SEND = /^\/Input_Channels\/(\d{1,3})\/Aux_Send\/(\d{1,3})\/send_(level|pan|on)$/;
const CHANNEL_NAME = /^\/Input_Channels\/(\d{1,3})\/Channel_Input\/name$/;
const MIX_NAME = /^\/Aux_Outputs\/(\d{1,3})\/Buss_Trim\/name$/;
// Desk metadata the driver reads before it is ready.
const CHANNEL_COUNT = '/Console/Input_Channels';
const AUX_MODES = '/Console/Aux_Outputs/modes';

const sendAddress = (channel, mix, parameter) => `/Input_Channels/${channel}/Aux_Send/${mix}/send_${parameter}`;
const channelNameAddress = channel => `/Input_Channels/${channel}/Channel_Input/name`;
const mixNameAddress = mix => `/Aux_Outputs/${mix}/Buss_Trim/name`;

/** A desk value in mix model units, or null when it can't be read. */
function fromDesk(parameter, value) {
	if(parameter === 'level') return clampLevel(value);
	if(parameter === 'pan') return Number.isFinite(value) ? clampPan(value * 2 - 1) : null;
	if(parameter === 'on') return value === 1 || value === 0 ? value === 1 : null;
	return null;
}

/** A mix model value as the desk expects it. */
function toDesk(parameter, value) {
	if(parameter === 'pan') return (value + 1) / 2;
	if(parameter === 'on') return value ? 1 : 0;
	return value;
}

/**
 * Connect to a DiGiCo desk.
 * @param {object} options
 * @param {{ desk: { ip: string, port: number }, osc: { port: number } }} options.config
 * @param {import('./index.js').DriverEvents} options.events
 * @param {{ info: Function, warn: Function, error: Function, debug: Function }} options.logger
 * @param {(address: string) => boolean} [options.allowedSource] Whether OSC may come from this address.
 */
function createDigicoDriver({ config, events, logger, allowedSource = () => true }) {
	let udpPort;
	let loaded = false;
	let retryTimer = null;
	// Desk metadata by address, while loading: channel count, AUX modes and names.
	const metadata = new Map();
	let currentSnapshot = -1;

	const deskSend = message => { if(udpPort) udpPort.send(message, config.desk.ip, config.desk.port); };
	const queryQueue = new QueryQueue(message => { if(loaded) deskSend(message); });

	function resetLoading() {
		queryQueue.clear();
		metadata.clear();
		loaded = false;
		currentSnapshot = -1;
	}

	/** Ask for the desk's metadata until it has all arrived. */
	function retryLoading() {
		if(loaded) return;
		if(config.desk.ip) loadNext();
		clearTimeout(retryTimer);
		if(!loaded) retryTimer = setTimeout(retryLoading, 3000);
	}

	/** Request the next missing piece of metadata. Called for every message until loaded. */
	function loadNext() {
		if(!metadata.has(CHANNEL_COUNT)) { deskSend({ address: "/Console/Channels/?", args: [] }); return; }
		if(!metadata.has(AUX_MODES)) { deskSend({ address: AUX_MODES + "/?", args: [] }); return; }
		const modes = metadata.get(AUX_MODES).args;
		for(let mix = 1; mix <= modes.length; mix++) {
			if(!metadata.has(mixNameAddress(mix))) { deskSend({ address: mixNameAddress(mix) + "/?", args: [] }); return; }
		}
		const channelCount = metadata.get(CHANNEL_COUNT).args[0];
		for(let channel = 1; channel <= channelCount; channel++) {
			if(!metadata.has(channelNameAddress(channel))) { deskSend({ address: channelNameAddress(channel) + "/?", args: [] }); return; }
		}

		// The current snapshot's index comes back, then its name is asked for.
		deskSend({ address: "/Snapshots/Current_Snapshot/?", args: [] });
		loaded = true;
		clearTimeout(retryTimer);
		events.ready({
			channels: Array.from({ length: channelCount }, (_, index) => ({ number: index + 1, name: metadata.get(channelNameAddress(index + 1)).args[0] })),
			mixes: modes.map((mode, index) => ({ number: index + 1, name: metadata.get(mixNameAddress(index + 1)).args[0], stereo: mode == 2 })),
		});
	}

	/** Keep the metadata messages needed to finish loading. */
	function keepMetadata(message) {
		if(message.address === CHANNEL_COUNT || message.address === AUX_MODES || CHANNEL_NAME.test(message.address) || MIX_NAME.test(message.address)) {
			metadata.set(message.address, message);
		}
	}

	/** Snapshot recall, rename and name replies. */
	function handleSnapshot(message) {
		if(message.address === "/Snapshots/Current_Snapshot") {
			const index = message.args[0];
			// Recalling another snapshot changes sends on the desk.
			if(loaded && currentSnapshot !== -1 && currentSnapshot !== index) {
				queryQueue.clear();
				events.sendsChanged();
			}
			currentSnapshot = index;
			if(index < 0) { events.scene(null, ''); return true; }
			// The name arrives as /Snapshots/name.
			deskSend({ address: "/Snapshots/names/?", args: [] });
			return true;
		}
		const rename = /^\/Snapshots\/Rename_Snapshot\/([0-9]+)$/.exec(message.address);
		if(rename) {
			if(Number(rename[1]) === currentSnapshot) events.scene(currentSnapshot, message.args[0]);
			return true;
		}
		if(message.address === "/Snapshots/name") {
			if(message.args[0] === currentSnapshot) events.scene(currentSnapshot, message.args[message.args.length - 1]);
			return true;
		}
		return false;
	}

	function onMessage(message, timeTag, info) {
		if(!allowedSource(info?.address)) {
			logger.debug("Ignored OSC from unexpected address " + info?.address);
			return;
		}
		logger.debug("Message received over UDP: " + JSON.stringify(message));

		// The desk loaded another session: everything must be read again.
		if(message.address === "/Console/Session/!") {
			resetLoading();
			events.reset();
			retryLoading();
			return;
		}

		queryQueue.received(message.address);
		if(handleSnapshot(message)) { if(!loaded) loadNext(); return; }

		if(!loaded) {
			keepMetadata(message);
			loadNext();
			return;
		}

		let match;
		if((match = SEND.exec(message.address))) {
			const value = fromDesk(match[3], message.args[0]);
			if(value !== null) events.send(Number(match[1]), Number(match[2]), match[3], value);
		} else if((match = CHANNEL_NAME.exec(message.address)) && typeof message.args[0] === 'string') {
			events.name('channel', Number(match[1]), message.args[0]);
		} else if((match = MIX_NAME.exec(message.address)) && typeof message.args[0] === 'string') {
			events.name('mix', Number(match[1]), message.args[0]);
		}
	}

	function onError(err) {
		if(err.code == "EHOSTDOWN" || err.code == "EHOSTUNREACH") {
			logger.error(err.address + " is not responding");
			return;
		}
		if(err.code == "EADDRINUSE" || err.code == "EACCES") {
			// The desk's replies can't arrive without this port, so retrying is pointless.
			logger.error("Could not open OSC port.");
			logger.error(`OSC port ${config.osc.port} is ${err.code == "EACCES" ? "not permitted" : "already in use"}. ` +
				`Close whatever is using it or change the OSC Receive Port in the admin area.`);
			process.exit(1);
		}
		// Packets without OSC type tags can't be parsed and carry nothing the server uses.
		if(/malformed type tag/i.test(String(err && err.message))) { logger.debug("Untagged OSC packet: " + err.message); return; }
		logger.error("UDP error: " + (err && err.stack ? err.stack : err));
	}

	return {
		meta,

		start() {
			udpPort = new osc.UDPPort({ localAddress: process.env.OSC_WEBMIXER_BIND_ADDRESS || "0.0.0.0", localPort: config.osc.port });
			udpPort.on("error", onError);
			udpPort.on("message", onMessage);
			udpPort.on("ready", retryLoading);
			udpPort.open();
		},

		stop(onClosed) {
			clearTimeout(retryTimer);
			resetLoading();
			const previous = udpPort;
			udpPort = undefined;
			if(previous) {
				if(onClosed) previous.once('close', onClosed);
				previous.close();
			} else if(onClosed) onClosed();
		},

		/** Ask the desk for a send value. It arrives as a send event. */
		requestSend(channel, mix, parameter, priority = false) {
			queryQueue.request(sendAddress(channel, mix, parameter), priority);
		},

		setSend(channel, mix, parameter, value) {
			const message = { address: sendAddress(channel, mix, parameter), args: [toDesk(parameter, value)] };
			deskSend(message);
			logger.debug(`Sent ${JSON.stringify(message)} to the desk (${config.desk.ip}:${config.desk.port})`);
		},

		/** Rename a channel or AUX on the desk. */
		setName(kind, number, name) {
			deskSend({ address: kind === 'channel' ? channelNameAddress(number) : mixNameAddress(number), args: [name] });
		},

		/** Drop queued requests, for example when sends are reloaded. */
		clearRequests() {
			queryQueue.clear();
		},
	};
}

module.exports = { meta, create: createDigicoDriver, fromDesk, toDesk, sendAddress };
