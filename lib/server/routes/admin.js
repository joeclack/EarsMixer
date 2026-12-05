"use strict";
// Admin dashboard API: mobile access, live status and the mixer link.
const webSocket = require('ws');
const configManager = require('../../config/configManager.js');
const logger = require('../../logging/logger.js');
const { colourToRGB } = require('../../mix-values.js');
const { normalizeMixerUrl } = require('../../mixer-url.js');
const { appVersion } = require('../state.js');
const mixView = require('../mix.js');
const desk = require('../desk.js');
const links = require('../links.js');
const { state } = require('../state.js');

function useAdminRoutes(app)
{
	app.get('/api/admin/access', (req, res) => {
		const online = new Set(state.connections.filter(socket => !socket.isObserver).map(socket => socket.clientInfo.deviceId).filter(Boolean));
		const summary = state.clientAccess.summary();
		res.json({ ...summary, devices: summary.devices.map(device => ({ ...device, online: online.has(device.id) })) });
	});
	app.put('/api/admin/access', async (req, res, next) => {
		if(typeof req.body?.enabled !== 'boolean') { res.status(400).json({ error: 'Choose whether a PIN is required.' }); return; }
		try { await state.clientAccess.setEnabled(req.body.enabled); res.json(state.clientAccess.summary()); } catch(error) { next(error); }
	});
	app.post('/api/admin/access/pin', async (req, res, next) => {
		try { await state.clientAccess.changePin(); res.json(state.clientAccess.summary()); } catch(error) { next(error); }
	});
	app.post('/api/admin/access/revoke-all', async (req, res, next) => {
		try { await state.clientAccess.revokeAll(); res.json(state.clientAccess.summary()); } catch(error) { next(error); }
	});
	app.delete('/api/admin/access/devices/:id', async (req, res, next) => {
		try {
			const removed = req.query.forget === '1' ? await state.clientAccess.forget(req.params.id) : await state.clientAccess.revoke(req.params.id);
			if(!removed) { res.status(404).json({ error: 'That device is no longer listed. Refresh the list.' }); return; }
			res.json(state.clientAccess.summary());
		} catch(error) { next(error); }
	});
	app.get('/api/admin/status', async (req, res) => {
		const visible = mixView.getVisibleConfig();
		const clients = state.connections.filter(socket => !socket.isObserver && socket.readyState === webSocket.OPEN);
		const selectedMix = Number(req.query.mix);
		if(state.loaded && visible.mixes.some(entry => entry.mix === selectedMix)) desk.warmMix(selectedMix);
		const connection = await mixView.getConnectionInfo();
		res.json({
			...connection, customMixerUrl: state.config.server.publicUrl || "", loaded: state.loaded, scene: state.mix.scene.name,
			version: appVersion, connections: clients.length, authEnabled: false,
			adminPasswordEnabled: state.adminAuth.isEnabled(),
			setupPending: state.config.setupPending === true,
			clients: clients.map(socket => mixView.serializeClient(socket, null, visible)), disconnectedClients: state.disconnectedClients,
			mixes: visible.mixes.map(entry => ({ ...entry, colour: colourToRGB(entry.colour) })),
			channels: visible.channels,
			mixLevels: Object.fromEntries(visible.mixes.map(entry => [entry.mix, mixView.getClientLevels(entry.mix, visible.channels)])),
			requests: state.requests.list()
		});
	});

	// Linked channels: two desk channels musicians control with one fader.
	app.get('/api/admin/links', (req, res) => {
		res.json({ links: links.list(), channels: links.deskChannels().map(channel => ({ channel,
			label: state.mix.channelName(channel) ?? 'Channel ' + channel })) });
	});
	app.post('/api/admin/links', (req, res) => {
		if(!state.loaded) { res.status(409).json({ error: 'Wait for the desk to load its channels, then link them.' }); return; }
		const result = links.create(req.body);
		if(result.error) { res.status(400).json({ error: result.error }); return; }
		res.status(201).json(result);
	});
	app.delete('/api/admin/links/:id', (req, res) => {
		if(!links.remove(req.params.id)) { res.status(404).json({ error: 'That link is no longer listed. Refresh the list.' }); return; }
		res.json({ success: true });
	});

	// The engineer has seen a musician's request; tell that musician.
	app.post('/api/admin/requests/:id/acknowledge', (req, res) => {
		const id = Number(req.params.id);
		const item = Number.isInteger(id) ? state.requests.acknowledge(id) : null;
		if(!item) { res.status(404).json({ error: 'That request is no longer listed.' }); return; }
		for(const socket of state.connections) {
			if(!socket.isObserver && socket.clientInfo?.id === item.clientId && socket.readyState === webSocket.OPEN)
				socket.send(JSON.stringify({ requestAcknowledged: { id: item.id } }));
		}
		res.json({ requests: state.requests.list() });
	});
	// Close one request on the dashboard. The musician's app is not told.
	app.delete('/api/admin/requests/:id', (req, res) => {
		state.requests.remove(Number(req.params.id));
		res.json({ requests: state.requests.list() });
	});
	app.delete('/api/admin/requests', (req, res) => {
		state.requests.clear();
		res.json({ requests: [] });
	});

	// First-time setup is finished or skipped: the dashboard opens normally from now on.
	app.post('/api/admin/setup/complete', (req, res) => {
		if(state.config.setupPending !== true) { res.json({ setupPending: false }); return; }
		const nextConfig = { ...state.config };
		delete nextConfig.setupPending;
		try {
			configManager.saveGlobalConfig(nextConfig);
			state.config = nextConfig;
			res.json({ setupPending: false });
		} catch(error) {
			logger.error('Could not save the end of setup: ' + error.message);
			res.status(500).json({ error: 'Could not save. Please try again.' });
		}
	});

	app.put('/api/admin/mixer-url', async (req, res) => {
		let publicUrl;
		try { publicUrl = normalizeMixerUrl(req.body?.url); }
		catch(error) { res.status(400).json({ error: error.message }); return; }
		try {
			const connection = await mixView.getConnectionInfo(publicUrl || mixView.getServerURL());
			const nextConfig = { ...state.config, server: { ...state.config.server, publicUrl } };
			configManager.saveGlobalConfig(nextConfig);
			state.config = nextConfig;
			res.json({ ...connection, customMixerUrl: publicUrl });
		} catch(error) {
			logger.error('Mixer URL save failed: ' + error.message);
			res.status(500).json({ error: 'Could not save the mixer URL. Please try again.' });
		}
	});
}

module.exports = { useAdminRoutes };
