"use strict";
// The messages the app and browser mixer send and receive over the WebSocket,
// the same whatever desk is connected. Values use the mix model's units:
// level in dB from -150 (off) to +10, pan from -1 (left) to 1 (right), on as a
// boolean (false when the send is muted in that mix).
//
// Clients connect with ?protocol=2. To the server:
//   { get: { channel, mix, parameter } }          ask for a send value
//   { set: { channel, mix, parameter, value } }   change a send
//   { selectedMix: mix | null }                   the mix this client is on
//   { auth }, { username }, { request }
// From the server:
//   { config: { channels, mixes, links, scene, desk } }
//   { presence: { mix, peers, lastChange? } }    who else is on this client's mix
//   { send: { channel, mix, parameter, value } }  a send value
//   { channelName: { channel, name } }, { mixName: { mix, name } }
//   { scene: { name } }                           the desk's current scene
//   { mixReload: true }                           send values changed; ask again
//   { requestSent }, { requestAcknowledged }, { requestRejected }, { auth }
const { validSendValue, SEND_PARAMETERS } = require('../desk/model.js');

const PROTOCOL_VERSION = 2;

const positive = value => Number.isInteger(value) && value > 0;

/** The protocol version a client asked for in its connection URL, or 0 for apps from before 2.0. */
function requestedVersion(url) {
	try {
		const value = Number(new URL(url, 'http://localhost').searchParams.get('protocol'));
		return Number.isInteger(value) && value > 0 ? value : 0;
	} catch { return 0; }
}

/**
 * Read a send change or query from a client.
 * @returns {{ channel: number, mix: number, parameter: 'level' | 'pan' | 'on', query: boolean, value?: number | boolean } | null}
 *   null when the message isn't a valid send message.
 */
function readSendMessage(message) {
	const body = message?.get ?? message?.set;
	if(!body || typeof body !== 'object' || Array.isArray(body)) return null;
	const { channel, mix, parameter } = body;
	if(!positive(channel) || !positive(mix) || !SEND_PARAMETERS.includes(parameter)) return null;
	if(message.get) return { channel, mix, parameter, query: true };
	if(!validSendValue(parameter, body.value)) return null;
	return { channel, mix, parameter, query: false, value: body.value };
}

/** A send value for clients. */
function sendMessage(channel, mix, parameter, value) {
	return { send: { channel, mix, parameter, value } };
}

/** A channel or mix name for clients. */
function nameMessage(kind, number, name) {
	return kind === 'channel' ? { channelName: { channel: number, name } } : { mixName: { mix: number, name } };
}

/** The current scene's name for clients. */
function sceneMessage(name) {
	return { scene: { name } };
}

/** Tells clients to ask for their mix's values again after a scene recall. */
function reloadMessage() {
	return { mixReload: true };
}

/**
 * What an app from before 2.0 is sent instead of the mixer. It understands
 * only the old messages, so the notice is a pair of mixes: one asking for the
 * update, and one pointing to the browser mixer for anyone who can't update.
 * @param {string} [mixerUrl] - The browser mixer's address.
 */
function updateRequiredConfig(mixerUrl) {
	const notice = (channel, label) => ({ enabled: true, label, channel, stereo: false, colour: '#ef4444', icon: '' });
	const aux = [notice(1, 'Update the EarsMixer app to use this mixer')];
	if(mixerUrl) aux.push(notice(2, "Can't update? Open " + mixerUrl + ' in a web browser'));
	// These are the names those apps read, not the 2.0 ones.
	return { config: { channels: [], links: [], snapshot: mixerUrl ? 'Update the app, or use ' + mixerUrl : 'Update the EarsMixer app', aux } };
}

module.exports = { PROTOCOL_VERSION, requestedVersion, readSendMessage, sendMessage, nameMessage, sceneMessage, reloadMessage, updateRequiredConfig };
