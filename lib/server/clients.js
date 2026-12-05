"use strict";
// Musician and dashboard WebSocket connections.
const webSocket = require("ws");
const logger = require('../logging/logger.js');
const { deviceUsername } = require('../templates.js');
const { dbToSlider } = require('../mix-values.js');
const { sendMixPresence, broadcastMixPresence, recordMixChange } = require('../mix-presence.js');
const { parseRequest, createRequestLimit } = require('../requests.js');
const { clientType } = require('../client-access.js');
const { state } = require('./state.js');
const { sameOrigin, trustedHost, createRateLimit } = require('./security.js');
const protocol = require('./client-protocol.js');
const mixView = require('./mix.js');
const desk = require('./desk.js');
const links = require('./links.js');
let nextClientId = 1;

function logClient(socket, entry) {
	socket.clientInfo.log.push({ at: Date.now(), ...entry });
	if(socket.clientInfo.log.length > 100) socket.clientInfo.log.shift();
}

function selectClientMix(socket, mix) {
	const selected = socket.mixConfig.mixes.find(entry => entry.mix === mix);
	if(!selected) return false;
	if(socket.clientInfo.mix !== mix) {
		logClient(socket, { type: 'mix', mix, mixLabel: selected.label, value: mix });
		const previous = socket.clientInfo.mix;
		socket.clientInfo.mix = mix;
		desk.warmMix(mix, true, socket.mixConfig);
		broadcastMixPresence(state.connections, previous);
		broadcastMixPresence(state.connections, mix);
	}
	return true;
}

// A phone chose no mix: it leaves its mix, so others on that mix stop seeing it.
function leaveClientMix(socket) {
	const previous = socket.clientInfo.mix;
	if(previous == null) return;
	logClient(socket, { type: 'mix', mix: null, mixLabel: null, value: null });
	socket.clientInfo.mix = null;
	broadcastMixPresence(state.connections, previous);
}

function startWebSocketServer() {
	if(state.wss) return;
	// Mixer messages are tiny; refuse anything large before parsing it.
	state.wss = new webSocket.Server({ server: state.server, maxPayload: 64 * 1024 });
	const presenceServer = state.wss;
	const presenceHeartbeat = setInterval(() => {
		for (const socket of presenceServer.clients) {
			if (socket.isAlive === false) { socket.terminate(); continue; }
			socket.isAlive = false; socket.ping();
		}
	}, 30000);
	presenceHeartbeat.unref();
	state.wss.on('close', () => clearInterval(presenceHeartbeat));
	state.wss.on('connection', function(socket, req) {
		if(!state.loaded) { socket.close(); return; }
		socket.isAlive = true;
		socket.on('pong', () => { socket.isAlive = true; });
		// Apps from before 2.0 speak the old protocol. Show them the update notice and nothing else.
		if(protocol.requestedVersion(req.url) < protocol.PROTOCOL_VERSION) {
			socket.send(JSON.stringify(protocol.updateRequiredConfig(state.config.server.publicUrl || mixView.getServerURL())));
			setTimeout(() => socket.close(4426, 'Update the app'), 60000).unref();
			return;
		}
		socket.isObserver = new URL(req.url, 'http://localhost').searchParams.get('role') === 'observer';
		// The admin dashboard's live view observes with the admin session instead of a PIN.
		// It must also come from the dashboard itself, so another website open in
		// the admin's browser cannot watch the live mix. Musician connections may
		// come from other origins by design (the app's web build).
		if(socket.isObserver && (!sameOrigin(req) || !trustedHost(req, state.config) || !state.adminAuth.authenticated(req))) { socket.close(4403, 'Admin sign-in required'); return; }
		// A fader drag sends a few dozen messages a second; ignore floods beyond that.
		const withinRate = createRateLimit(300);
		const withinRequestLimit = createRequestLimit();
		// Settings changes close clients; reuse this configuration during fader moves.
		socket.mixConfig = mixView.getVisibleConfig();
		socket.clientInfo = { id: nextClientId++, username: null, deviceId: null, deviceName: null, client: null, address: req.socket.remoteAddress,
			connectedAt: Date.now(), lastActivity: Date.now(), mix: null, log: [] };
		// A client joins the live mix only once admitted. With no PIN required it is
		// admitted straight away; otherwise it must send its device and token first.
		const admit = () => {
			socket.admitted = true;
			clearTimeout(socket.authTimer);
			state.connections.push(socket);
			socket.send(mixView.buildConfig());
			sendMixPresence(socket, state.connections);
		};
		if(socket.isObserver || !state.clientAccess.required()) admit();
		else socket.authTimer = setTimeout(() => rejectClient(socket, 'required'), 10000);
		socket.on('message', function(data) {
			if(!withinRate()) return;
			let msg;
			try { msg = JSON.parse(data.toString()); } catch { return; }
			if(!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
			if(socket.isObserver) return;
			if('auth' in msg) {
				const device = state.clientAccess.identify(msg.auth && typeof msg.auth === 'object' ? msg.auth : {}, req.socket.remoteAddress);
				if(!device) { rejectClient(socket, 'required'); return; }
				socket.clientInfo.deviceId = device.id; socket.clientInfo.deviceName = device.name ?? null;
				socket.clientInfo.client = clientType(msg.auth?.client);
				if(!socket.admitted) admit();
				return;
			}
			if(!socket.admitted) return;
			socket.clientInfo.lastActivity = Date.now();
			if('username' in msg) {
				try {
					const nickname = deviceUsername(msg.username);
					if (nickname !== socket.clientInfo.username) {
						socket.clientInfo.username = nickname;
						if (socket.clientInfo.deviceId)
							socket.clientInfo.deviceName = state.clientAccess.rename(socket.clientInfo.deviceId, nickname) ?? socket.clientInfo.deviceName;
						broadcastMixPresence(state.connections, socket.clientInfo.mix);
					}
				} catch {}
				return;
			}
			if('request' in msg) {
				// A request to the engineer. Too many close together are dropped.
				const request = parseRequest(msg.request);
				if(!request || !withinRequestLimit()) { socket.send(JSON.stringify({ requestRejected: true })); return; }
				const info = socket.clientInfo;
				const item = state.requests.add(request, { clientId: info.id, name: info.username || info.deviceName, mix: info.mix,
					mixLabel: info.mix ? state.mix.mixName(info.mix) ?? null : null });
				logClient(socket, { type: 'request', label: item.label, text: item.text, value: item.id });
				socket.send(JSON.stringify({ requestSent: { id: item.id, kind: item.kind, text: item.text, at: item.at } }));
				return;
			}
			if('selectedMix' in msg) {
				if(msg.selectedMix === null) { leaveClientMix(socket); sendMixPresence(socket, state.connections); return; }
				const previous = socket.clientInfo.mix;
				if (selectClientMix(socket, Number(msg.selectedMix)) && previous === socket.clientInfo.mix) sendMixPresence(socket, state.connections);
				return;
			}
			const send = protocol.readSendMessage(msg);
			if(!send) return;
			const { channel, mix, parameter } = send;
			const visible = socket.mixConfig;
			if(!visible.channels.some(entry => entry.channel === channel) || !visible.mixes.some(entry => entry.mix === mix)) return;
			selectClientMix(socket, mix);
			if(send.query) {
				const value = state.mix.getSend(channel, mix, parameter);
				if(value !== undefined) socket.send(JSON.stringify(protocol.sendMessage(channel, mix, parameter, value)));
				else desk.requestSend(channel, mix, parameter, true);
				return;
			}
			const previous = state.mix.getSend(channel, mix, parameter);
			if(previous === send.value) return;
			const labels = { mix, mixLabel: state.mix.mixName(mix), channel, channelLabel: state.mix.channelName(channel) };
			if(parameter === 'on') logClient(socket, { type: 'mute', ...labels, value: send.value ? 1 : 0, previousValue: previous === undefined ? null : previous ? 1 : 0 });
			else logClient(socket, { type: parameter, ...labels,
				value: parameter === 'level' ? dbToSlider(send.value) : send.value,
				previousValue: parameter === 'level' ? dbToSlider(previous) : previous ?? null });
			// Remember who last changed this mix, so the next phone to open it can be told.
			recordMixChange(socket, mix);
			desk.setSend(channel, mix, parameter, send.value, socket);
			// A linked channel's partner follows its level and mute.
			links.mirror(channel, mix, parameter, send.value);
		});
		socket.on('close', () => {
			clearTimeout(socket.authTimer);
			if(!socket.admitted) return;
			if(!socket.isObserver) state.disconnectedClients.unshift(mixView.serializeClient(socket, Date.now()));
			if(state.disconnectedClients.length > 50) state.disconnectedClients.pop();
			state.connections = state.connections.filter(connection => connection !== socket);
			if (!socket.isObserver) broadcastMixPresence(state.connections, socket.clientInfo.mix);
		});
		socket.on('error', err => logger.debug('Client socket error: ' + err.message));
	});
	state.wss.on('error', err => logger.error('wss error: ' + err));
}

/**
 * Tell a client it needs the connection PIN (or that its access was revoked),
 * then close it. Clients stop reconnecting and ask for the PIN.
 */
function rejectClient(socket, reason)
{
	clearTimeout(socket.authTimer);
	if(socket.readyState === webSocket.OPEN) {
		socket.send(JSON.stringify({ auth: reason }));
		socket.close(4401, reason === 'revoked' ? 'Access revoked' : 'PIN required');
	}
}

/**
 * Send a message to every connected client and the dashboard's live view.
 * @param {object} message
 * @param {{ mix?: number, except?: object }} [options] With mix, only clients on
 *   that mix (or on none) get it. The except client doesn't.
 */
function broadcast(message, { mix, except } = {})
{
	const payload = JSON.stringify(message);
	state.connections = state.connections.filter(connection => connection.readyState === webSocket.OPEN);
	for(const connection of state.connections)
	{
		if(connection === except) continue;
		if(mix !== undefined && connection.clientInfo?.mix != null && connection.clientInfo.mix !== mix) continue;
		connection.send(payload);
	}
}

/**
 * Close all webmixer connections
 */
function closeAllWebsocketConnections()
{
	for(let connection of state.connections)
	{
		connection.close();
	}
	state.connections = [];
}
Object.assign(exports, { logClient, selectClientMix, startWebSocketServer, rejectClient, broadcast, closeAllWebsocketConnections });
