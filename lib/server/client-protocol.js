"use strict";
// The messages the app and browser mixer send and receive over the WebSocket.
//
// Clients still use the DiGiCo iPad OSC addresses and units, whatever desk is
// connected: level in dB, pan 0..1 (0.5 centre), send_on 1 or 0. This module
// converts between those and the mix model, so the rest of the server works
// only with the model. A desk-neutral protocol replaces it in a later step.
const { validSendValue, LEVEL_OFF, LEVEL_MAX } = require('../desk/model.js');

const SEND = /^\/Input_Channels\/(\d+)\/Aux_Send\/(\d+)\/send_(level|pan|on)(\/\?)?$/;

const sendAddress = (channel, mix, parameter) => `/Input_Channels/${channel}/Aux_Send/${mix}/send_${parameter}`;

function toClientValue(parameter, value) {
	if(parameter === 'pan') return (value + 1) / 2;
	if(parameter === 'on') return value ? 1 : 0;
	return value;
}

function fromClientValue(parameter, value) {
	if(!Number.isFinite(value)) return null;
	if(parameter === 'level') return value >= LEVEL_OFF && value <= LEVEL_MAX ? value : null;
	if(parameter === 'pan') return value >= 0 && value <= 1 ? value * 2 - 1 : null;
	if(parameter === 'on') return value === 1 ? true : value === 0 ? false : null;
	return null;
}

/**
 * Read a send change or query from a client.
 * @returns {{ channel: number, mix: number, parameter: 'level' | 'pan' | 'on', query: boolean, value?: number | boolean } | null}
 *   null when the message isn't a valid send message.
 */
function readSendMessage(message) {
	if(!message || typeof message.address !== 'string' || !Array.isArray(message.args)) return null;
	const match = SEND.exec(message.address);
	if(!match) return null;
	const channel = Number(match[1]), mix = Number(match[2]), parameter = match[3], query = !!match[4];
	if(query) return message.args.length === 0 ? { channel, mix, parameter, query } : null;
	if(message.args.length !== 1) return null;
	const value = fromClientValue(parameter, message.args[0]);
	if(value === null || !validSendValue(parameter, value)) return null;
	return { channel, mix, parameter, query, value };
}

/** A send value for clients. */
function sendMessage(channel, mix, parameter, value) {
	return { address: sendAddress(channel, mix, parameter), args: [toClientValue(parameter, value)] };
}

/** A channel or mix name for clients. */
function nameMessage(kind, number, name) {
	return { address: kind === 'channel' ? `/Input_Channels/${number}/Channel_Input/name` : `/Aux_Outputs/${number}/Buss_Trim/name`, args: [name] };
}

/** The current scene's name for clients. */
function sceneMessage(name) {
	return { address: '/SnapshotName', args: [name] };
}

/** Tells clients to ask for their mix's values again after a scene recall. */
function reloadMessage() {
	return { address: '/MixReload', args: [] };
}

module.exports = { readSendMessage, sendMessage, nameMessage, sceneMessage, reloadMessage, toClientValue, fromClientValue };
