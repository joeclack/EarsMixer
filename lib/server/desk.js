"use strict";
// The desk connection: runs the configured desk driver, keeps the mix model up
// to date and passes changes between the desk and connected clients.
const logger = require('../logging/logger.js');
const { driverFor } = require('../desk/drivers/index.js');
const { state } = require('./state.js');
const { allowedOscSource } = require('./security.js');
const protocol = require('./client-protocol.js');
const mixView = require('./mix.js');
const clients = require('./clients.js');
const links = require('./links.js');

/** The running driver, while connected. */
let driver = null;

/** Events from the driver, in mix model units. */
const events = {
	ready(inventory) {
		// A desk that can't report names uses the ones saved in Desk settings.
		if(driver?.meta.capabilities.names === false) inventory = withSavedNames(inventory);
		state.mix.setInventory(inventory);
		state.loaded = true;
		logger.info("Loaded values from mixing desk.");
		primeCache();
		clients.startWebSocketServer();
		logger.info("Webmixer ready to use.");
	},
	send(channel, mix, parameter, value) {
		if(!state.mix.setSend(channel, mix, parameter, value)) return;
		clients.broadcast(protocol.sendMessage(channel, mix, parameter, value), { mix });
		// A new link may be waiting for this level to meet in the middle.
		links.onDeskValue(channel, mix, parameter);
	},
	name(kind, number, name) {
		if(state.mix.setName(kind, number, name)) clients.broadcast(protocol.nameMessage(kind, number, name));
	},
	scene(number, name) {
		if(state.mix.setScene(number, name)) clients.broadcast(protocol.sceneMessage(state.mix.scene.name));
	},
	sendsChanged() {
		state.mix.clearSends();
		clients.broadcast(protocol.reloadMessage());
	},
	reset() {
		state.mix.reset();
		state.loaded = false;
		clients.closeAllWebsocketConnections();
	},
};

/** Desk names replaced by the names saved in Desk settings, where there are any. */
function withSavedNames({ channels, mixes }) {
	const saved = (list, number) => { const name = state.currentState[list]?.[number - 1]?.name; return typeof name === 'string' && name ? name : null; };
	return {
		channels: channels.map(channel => ({ ...channel, name: saved('channels', channel.number) ?? channel.name })),
		mixes: mixes.map(mix => ({ ...mix, name: saved('auxes', mix.number) ?? mix.name })),
	};
}

/** Connect to the desk in the settings. */
function start() {
	let create;
	try { ({ create } = driverFor(state.config)); }
	catch(error) {
		// Settings from a newer version, or edited by hand. Stay disconnected rather than stop the server.
		logger.error(error.message + " Choose the desk in the admin's Desk settings.");
		state.deskInfo = null;
		return;
	}
	driver = create({ config: state.config, events, logger, allowedSource: address => allowedOscSource(address, state.config) });
	state.deskInfo = driver.meta;
	driver.start();
	logger.info("Loading values from mixing desk...");
}

/** Disconnect from the desk. Calls onClosed once it has. */
function stop(onClosed) {
	state.mix.reset();
	state.loaded = false;
	clients.closeAllWebsocketConnections();
	const previous = driver;
	driver = null;
	if(previous) previous.stop(onClosed);
	else if(onClosed) onClosed();
}

/** Ask the desk for a send value unless it is known. It is broadcast when it arrives. */
function requestSend(channel, mix, parameter, priority = true) {
	if(driver && !state.mix.hasSend(channel, mix, parameter)) driver.requestSend(channel, mix, parameter, priority);
}

/**
 * Change a send on the desk and tell other clients.
 * @param {object} [source] The client that made the change, which isn't told.
 * @returns {boolean} Whether the value changed.
 */
function setSend(channel, mix, parameter, value, source) {
	if(!state.mix.setSend(channel, mix, parameter, value)) return false;
	driver?.setSend(channel, mix, parameter, value);
	clients.broadcast(protocol.sendMessage(channel, mix, parameter, value), { mix, except: source });
	return true;
}

/** Rename a channel or mix on the desk and tell clients, when the desk allows it. */
function rename(kind, number, name) {
	if(!state.mix.setName(kind, number, name)) return;
	if(driver?.meta.capabilities.rename) driver.setName(kind, number, name);
	clients.broadcast(protocol.nameMessage(kind, number, name));
}

/** Load a mix's send values for the shown channels, levels first. */
function warmMix(mix, priority = true, visible = mixView.getVisibleConfig()) {
	const stereo = visible.mixes.find(entry => entry.mix === mix)?.stereo;
	for(const channel of visible.channels) {
		requestSend(channel.channel, mix, 'level', priority);
		if(stereo) requestSend(channel.channel, mix, 'pan', priority);
		// Whether the send is on, so musicians can mute it.
		requestSend(channel.channel, mix, 'on', false);
	}
}

/** Load the shown mixes in the background. Musicians can start before they finish. */
function primeCache() {
	const visible = mixView.getVisibleConfig();
	for(const mix of visible.mixes) warmMix(mix.mix, false, visible);
	logger.debug("Background send queries queued");
}

/** The running driver's description, or null when stopped. */
function driverMeta() {
	return driver?.meta ?? null;
}

Object.assign(exports, { start, stop, requestSend, setSend, rename, warmMix, primeCache, driverMeta, events });
