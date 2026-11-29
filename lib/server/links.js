"use strict";
// Linked channels at runtime: the admin creates and removes links, linking
// brings both channels to the same level in every mix, and a musician's level
// or mute change on one channel is copied to the other.
const configManager = require('../config/configManager.js');
const logger = require('../logging/logger.js');
const { readLinks, createLink, partnerOf, midpointLevel, LINKED_PARAMETERS } = require('../channel-links.js');
const { state } = require('./state.js');

// desk.js and clients.js require this module, so load them when first used.
const desk = () => require('./desk.js');
const clients = () => require('./clients.js');

// How long a new link waits for the desk to report a channel's level.
const PENDING_MS = 30000;
// Links still waiting to meet in the middle, by `first:second:mix`.
const pending = new Map();

/** The saved links, validated. */
function links() {
	return readLinks(state.currentState.links);
}

/** The desk's channel numbers. */
function deskChannels() {
	return state.mix.channelList().map(channel => channel.number);
}

/** Every mix on the desk, shown to musicians or not, so a link stays even in mixes shown later. */
function deskMixes() {
	return state.mix.mixList().map(mix => mix.number);
}

const level = (channel, mix) => state.mix.getSend(channel, mix, 'level');

/** Set both channels to the level halfway between them in this mix. */
function meet(link, mix) {
	const target = midpointLevel(level(link.channels[0], mix), level(link.channels[1], mix));
	if(target === null) return;
	for(const channel of link.channels) desk().setSend(channel, mix, 'level', target);
}

/**
 * Bring a link's channels to the same level in every mix. Levels the server
 * hasn't loaded yet are asked for, and the link meets in the middle when they
 * arrive.
 */
function syncLink(link) {
	for(const mix of deskMixes()) {
		const missing = link.channels.filter(channel => !Number.isFinite(level(channel, mix)));
		if(!missing.length) { meet(link, mix); continue; }
		pending.set(link.channels.join(':') + ':' + mix, Date.now());
		for(const channel of missing) desk().requestSend(channel, mix, 'level', true);
	}
}

/** Called for each value from the desk: finish any link that was waiting for it. */
function onDeskValue(channel, mix, parameter) {
	if(!pending.size || parameter !== 'level') return;
	const now = Date.now();
	for(const [key, since] of pending) if(now - since > PENDING_MS) pending.delete(key);
	const link = links().find(entry => entry.channels.includes(channel));
	const key = link && link.channels.join(':') + ':' + mix;
	if(!key || !pending.has(key) || link.channels.some(member => !Number.isFinite(level(member, mix)))) return;
	pending.delete(key);
	meet(link, mix);
}

/**
 * A musician changed a send: copy a level or mute change to the linked channel.
 * Pan isn't copied, so a stereo pair keeps its left and right.
 */
function mirror(channel, mix, parameter, value) {
	if(!LINKED_PARAMETERS.has(parameter)) return;
	const partner = partnerOf(links(), channel);
	if(partner === null) return;
	desk().setSend(partner, mix, parameter, value);
}

/** Links with each channel's desk name, for the admin dashboard. */
function list() {
	return links().map(link => ({ ...link,
		labels: link.channels.map(channel => state.mix.channelName(channel) ?? 'Channel ' + channel) }));
}

/** Save a new link, bring its channels together and reload musicians' mixes. */
function create(body) {
	const result = createLink(links(), body, deskChannels());
	if(result.error) return result;
	state.currentState.links = [...links(), result.link];
	configManager.saveCurrentState(state.currentState);
	logger.info(`Linked channels ${result.link.channels.join(' and ')} as "${result.link.name}".`);
	syncLink(result.link);
	// Phones reconnect and get the mix with the new link.
	clients().closeAllWebsocketConnections();
	return { link: list().find(link => link.id === result.link.id) };
}

/** Remove a link. The channels keep their current levels. */
function remove(id) {
	const current = links();
	if(!current.some(link => link.id === id)) return false;
	state.currentState.links = current.filter(link => link.id !== id);
	configManager.saveCurrentState(state.currentState);
	for(const key of pending.keys()) if(!state.currentState.links.some(link => key.startsWith(link.channels.join(':') + ':'))) pending.delete(key);
	clients().closeAllWebsocketConnections();
	return true;
}

module.exports = { links, list, create, remove, mirror, onDeskValue, syncLink, deskChannels, deskMixes };
