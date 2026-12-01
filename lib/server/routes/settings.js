"use strict";
// Desk settings saved from the admin dashboard, and the data its form loads.
const path = require('node:path');
const configManager = require('../../config/configManager.js');
const logger = require('../../logging/logger.js');
const { getMainIPAddress, generateColour } = require('../../utils/utils.js');
const { channelColour } = require('../../mix-values.js');
const mixView = require('../mix.js');
const desk = require('../desk.js');
const clients = require('../clients.js');
const web = require('../web.js');
const { validAddress } = require('../security.js');
const { readDeskLayout } = require('../../desk-layout.js');
const { drivers, deskType } = require('../../desk/drivers/index.js');
const { cleanServerName, MAX_NAME_BYTES } = require('../../discovery.js');
const { state } = require('../state.js');

/** Save the names from the form with the mix and channel settings. */
function keepNames(saved, layout) {
	const entry = (list, index) => (list[index] && typeof list[index] === 'object') ? list[index] : (list[index] = {});
	if(layout.channelNames && Array.isArray(saved.channels)) layout.channelNames.forEach((name, index) => { entry(saved.channels, index).name = name; });
	if(layout.auxNames) {
		if(!Array.isArray(saved.auxes)) saved.auxes = [];
		for(const { mix, name } of layout.auxNames) {
			while(saved.auxes.length < mix - 1) saved.auxes.push(null);
			entry(saved.auxes, mix - 1).name = name;
		}
	}
}

function useSettingsRoutes(app)
{
	//when a post request occurs in the admin area
	app.post('/admin', (req, res) => {
		const body = req.body && typeof req.body === 'object' ? req.body : {};
		// Read and check the whole form first. Nothing changes unless all of it is valid.
		// A form without a desk type keeps the current desk.
		const currentType = deskType(state.config);
		const requestedType = body.desk_type === undefined ? currentType : String(body.desk_type);
		const driver = drivers[requestedType];
		if(!driver || (!driver.meta.selectable && requestedType !== currentType)) {
			res.status(400).json({ error: 'Choose one of the desks in the list.' }); return;
		}
		// Only the connection settings this desk uses are read; the others keep their saved values.
		const { fields } = driver.meta;
		const requestedWebPort = Number(process.env.OSC_WEBMIXER_WEB_PORT || body.server_port);
		const requestedOscPort = fields.receivePort ? Number(process.env.OSC_WEBMIXER_OSC_PORT || body.osc_port) : Number(state.config.osc.port);
		const requestedDeskPort = fields.deskPort ? Number(body.desk_port) : Number(state.config.desk.port);
		const requestedDeskIp = !fields.address ? state.config.desk.ip : typeof body.desk_ip === 'string' ? body.desk_ip.trim() : '';
		const validPort = port => Number.isInteger(port) && port >= 1 && port <= 65535;
		if(![requestedWebPort, requestedOscPort, requestedDeskPort].every(validPort) || (fields.address && !validAddress(requestedDeskIp))) {
			res.status(400).json({ error: 'Enter a desk IP address or hostname, and port numbers between 1 and 65535.' }); return;
		}
		const requestedMidiChannel = fields.midiChannel ? Number(body.desk_midi_channel ?? state.config.desk.midiChannel ?? 1) : state.config.desk.midiChannel;
		if(fields.midiChannel && !(Number.isInteger(requestedMidiChannel) && requestedMidiChannel >= 1 && requestedMidiChannel <= 16)) {
			res.status(400).json({ error: 'Choose a MIDI channel from 1 to 16.' }); return;
		}
		// A form without the field keeps the current name; an empty one clears it.
		const requestedName = body.server_name === undefined ? (state.config.server.name || '') : cleanServerName(body.server_name);
		if(requestedName === null) {
			res.status(400).json({ error: `Keep the server name to ${MAX_NAME_BYTES} characters or fewer.` }); return;
		}
		const layout = readDeskLayout(body, state.currentState.channels, state.currentState.auxes);
		if(!layout) {
			res.status(400).json({ error: 'Some AUX or channel settings could not be read. Reload the page and try again.' }); return;
		}

		// Everything is valid: apply it.
		const nameChanged = (state.config.server.name || '') !== requestedName;
		if(requestedName) state.config.server.name = requestedName;
		else delete state.config.server.name;
		const deskChanged = state.config.desk.ip !== requestedDeskIp || Number(state.config.desk.port) !== requestedDeskPort || currentType !== requestedType ||
			state.config.desk.midiChannel !== requestedMidiChannel;
		const portChanged = state.config.server.port != requestedWebPort;
		const oscPortChanged = state.config.osc.port != requestedOscPort;
		state.config.server.port = requestedWebPort;
		state.config.osc.port = requestedOscPort;

		state.config.debug = body.debug == "debug";
		logger.setDebug(state.config.debug);

		state.config.desk.type = requestedType;
		state.config.desk.ip = requestedDeskIp;
		state.config.desk.port = requestedDeskPort;
		if(requestedMidiChannel === undefined) delete state.config.desk.midiChannel;
		else state.config.desk.midiChannel = requestedMidiChannel;

		// Forwarding to external OSC devices was removed in 2.0.
		delete state.config.externalDevices;

		if(layout.auxes) state.currentState.auxes = layout.auxes;
		if(layout.channels) state.currentState.channels = layout.channels;
		// A desk that can't keep names, such as an Allen & Heath SQ, has them kept here instead.
		if(driver.meta.capabilities.names === false) keepNames(state.currentState, layout);

		logger.info("Configuration updated via web interface. Saving current configuration state to disk.")
		configManager.saveGlobalConfig(state.config);
		configManager.saveCurrentState(state.currentState);
		if(nameChanged) web.refreshDiscovery();

		// Names edited in the dashboard are written to the desk.
		layout.auxNames?.forEach(({ mix, name }) => desk.rename('mix', mix, name));
		layout.channelNames?.forEach((name, index) => desk.rename('channel', index + 1, name));

		//force webmixer client and admin connections to reload
		clients.closeAllWebsocketConnections();

		if(oscPortChanged || deskChanged)
		{
			desk.stop(desk.start);
		}

		if(portChanged)
		{
			clients.closeAllWebsocketConnections();

			//close web socket server if it is running
			if(state.wss)
			{
				state.wss.close();
				state.wss = null;
			}

			//close web server
			state.server.close();

			logger.warn(`Server port has changed. Please visit ${mixView.getServerURL()} to continue.`);

			//respond with redirection to the new port
			res.send(`<script>document.location.href="${mixView.getServerURL()}/admin.html#desk-settings";</script>`);

			web.startServer();
			return;
		}

		res.json({ success: true });
	});

	//when a get request occurs in the admin area
	app.get('/admin', (req, res) => {
		res.sendFile(path.join(__dirname, '..', '..', '..', 'web', 'admin.html'));
	});

	//provide the current config to the admin area when it has been requested by ajax.
	app.get('/config', (req, res) => {
		if(!state.config.server)
		{
			state.config.server = {};
		}
		state.config.server.ip = getMainIPAddress() || '127.0.0.1';
		res.json({ ...state.config, desk: { ...state.config.desk, type: deskType(state.config) } });
	});

	// The desks EarsMixer supports, for the desk picker. The current desk is listed even if it can't be chosen, such as the demo.
	app.get('/api/admin/desks', (req, res) => {
		const current = deskType(state.config);
		res.json(Object.values(drivers).map(driver => driver.meta).filter(meta => meta.selectable || meta.id === current)
			.map(({ id, label, mixLabel, mixesLabel, defaultPorts, fields, setupHint, beta = false }) => ({ id, label, mixLabel, mixesLabel, defaultPorts, fields, setupHint, beta })));
	});

	// The desk's mixes with their dashboard settings.
	app.get('/aux', (req, res) => {
		const mixes = state.mix.mixList();
		const mixRange = Math.max(0, ...mixes.map(mix => mix.number));
		res.json(mixes.map(mix => {
			const saved = state.currentState.auxes?.[mix.number - 1] ?? {};
			return {
				number: mix.number,
				enabled: saved.enabled ?? true,
				name: mix.name,
				colour: saved.colour ?? generateColour(mixRange, mix.number - 1),
				icon: saved.icon ?? ""
			};
		}));
	});

	// The desk's channels with their dashboard settings.
	app.get('/channels', (req, res) => {
		res.json(state.mix.channelList().map(channel => {
			const saved = state.currentState.channels?.[channel.number - 1] ?? {};
			return {
				enabled: saved.enabled ?? true,
				name: channel.name,
				order: saved.displayOrder ?? channel.number,
				title: saved.title ?? "",
				colour: channelColour(saved.colour),
				icon: saved.icon ?? ""
			};
		}));
	});
}

module.exports = { useSettingsRoutes };
