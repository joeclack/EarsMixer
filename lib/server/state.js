"use strict";
// Shared server state. Modules read and update these fields rather than
// keeping their own copies, so a settings change is seen everywhere.
const configManager = require("../config/configManager.js");
const logger = require('../logging/logger.js');
const { productVersion } = require('../product-info.js');
const { createRequestBoard } = require('../requests.js');
const { MixModel } = require('../desk/model.js');

configManager.ensureConfigDirectoryExists();
const config = configManager.getGlobalConfigOrDefault();
for(const [name, section] of [['OSC_WEBMIXER_WEB_PORT', 'server'], ['OSC_WEBMIXER_OSC_PORT', 'osc']]) {
	if(process.env[name]) {
		const port = Number(process.env[name]);
		if(!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(name + ' must be a valid port.');
		config[section].port = port;
	}
}
// Configure logger to use settings from global config
logger.configure(config.debug, Boolean(process.env.OSC_WEBMIXER_SERVICE));

const state = {
	/** Global configuration (ports and desk address). */
	config,
	/** Enabled/ordered AUX mixes and channels shown to musicians. */
	currentState: configManager.getCurrentStateOrDefault(),
	/** Admitted WebSocket connections. */
	connections: [],
	/** Whether the desk's channels and mixes have loaded. */
	loaded: false,
	/** The desk's channels, mixes, sends and scene, whatever desk it is. */
	mix: new MixModel(),
	/** The connected desk driver's description: type, labels and capabilities. */
	deskInfo: null,
	/** The HTTP server and its WebSocket server. */
	server: null,
	wss: null,
	adminAuth: null,
	clientAccess: null,
	/** Recently disconnected clients, newest first, for the admin dashboard. */
	disconnectedClients: [],
	/** Requests from musicians to the engineer, newest first. */
	requests: createRequestBoard(),
};
module.exports = { state, appVersion: productVersion() };
