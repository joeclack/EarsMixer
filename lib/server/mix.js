"use strict";
// What musicians and the dashboard see: the visible mix, levels and the mixer link.
const QRCode = require('qrcode');
const { getMainIPAddress, generateColour } = require('../utils/utils.js');
const { dbToSlider, colourToRGB, channelColour } = require('../mix-values.js');
const { readLinks, visibleLinks } = require('../channel-links.js');
const { state } = require('./state.js');
let qrURL = null;
let qrImage = null;

/**
 * Build initial configuration for new connections
 * @returns - the initial configuration
 */
function buildConfig()
{
	const saved = state.currentState;
	const mixes = state.mix.mixList();
	// Mix numbers can skip, as on an X32 with linked buses, so colours spread over the highest.
	const mixRange = Math.max(0, ...mixes.map(mix => mix.number));
	// Settings are kept by position: mix and channel 1 are entry 0.
	// Saved settings still call mixes "auxes".
	const shownMixes = saved.auxes == undefined ? [] : mixes.map(mix => {
		const entry = saved.auxes[mix.number - 1];
		return {
			enabled: entry ? entry.enabled : true,
			label: mix.name,
			mix: mix.number,
			stereo: mix.stereo,
			colour: entry ? entry.colour : generateColour(mixRange, mix.number - 1),
			icon: entry ? entry.icon : ""
		};
	});

	const channels = saved.channels == undefined ? [] : state.mix.channelList().map(channel => {
		const entry = saved.channels[channel.number - 1];
		return {
			enabled: entry ? entry.enabled : true,
			label: channel.name,
			channel: channel.number,
			order: entry?.displayOrder ?? channel.number - 1,
			title: entry ? entry.title : "",
			colour: channelColour(entry?.colour),
			icon: entry ? entry.icon : ""
		};
	});

	return JSON.stringify({
		"config": {
			channels: channels,
			mixes: shownMixes,
			// Channel pairs the admin linked, shown as one fader. The app writes the
			// first channel and the server copies level and mute to the second.
			links: visibleLinks(readLinks(state.currentState.links), channels),
			scene: state.mix.scene.name,
			// What the desk can do, so clients hide controls it lacks.
			desk: state.deskInfo && { type: state.deskInfo.id, label: state.deskInfo.label, mixLabel: state.deskInfo.mixLabel,
				capabilities: { pan: state.deskInfo.capabilities.pan, mute: state.deskInfo.capabilities.mute } }
		}
	});
}

/**
 * Get the current server url
 */
async function getConnectionInfo(publicUrl = state.config.server.publicUrl || getServerURL()) {
	const url = publicUrl.replace(/\/$/, '') + '/';
	if(qrURL !== url) {
		qrURL = url;
		qrImage = QRCode.toDataURL(url, { width: 320, margin: 2 });
		qrImage.catch(() => { if(qrURL === url) qrURL = null; });
	}
	return { url, qr: await qrImage };
}

function getServerURL()
{
	if(process.env.OSC_WEBMIXER_PUBLIC_URL)
	{
		return process.env.OSC_WEBMIXER_PUBLIC_URL.replace(/\/$/, "");
	}
	// A boot-time service may start before the network adapter has an address.
	let url = `http://${getMainIPAddress() || '127.0.0.1'}`;
	if(state.config.server.port != 80)
	{
		url += ":" + state.config.server.port;
	}
	return url;
}

function getVisibleConfig() {
	const result = JSON.parse(buildConfig()).config;
	result.channels = result.channels.filter(channel => channel.enabled).sort((a, b) => a.order - b.order);
	result.mixes = result.mixes.filter(mix => mix.enabled);
	return result;
}

function getClientLevels(mix, channels = getVisibleConfig().channels) {
	return channels.map(channel => ({ channel: channel.channel, label: channel.label,
		level: dbToSlider(state.mix.getSend(channel.channel, mix, 'level')),
		pan: state.mix.getSend(channel.channel, mix, 'pan') ?? null }));
}

function serializeClient(socket, disconnectedAt = null, visible = getVisibleConfig()) {
	const info = socket.clientInfo;
	const selected = visible.mixes.find(entry => entry.mix === info.mix);
	return { ...info, disconnectedAt, mixLabel: selected?.label ?? null,
		mixColour: colourToRGB(selected?.colour), levels: info.mix ? getClientLevels(info.mix, visible.channels) : null };
}
Object.assign(exports, { buildConfig, getConnectionInfo, getServerURL, getVisibleConfig, getClientLevels, serializeClient });
