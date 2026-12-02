"use strict";
// A pretend desk inside the server, for demo mode: no network and no hardware.
// It has a band's channels and monitor mixes, keeps the sends musicians set,
// and answers requests the way a desk would.
const { FIRST_SCENE, channelName, mixName, sceneName, mixIsStereo } = require('../demo-data.js');

const meta = Object.freeze({
	id: 'demo',
	label: 'Demo desk',
	mixLabel: 'AUX',
	mixesLabel: 'AUX mixes',
	defaultPorts: Object.freeze({ desk: 9013, receive: 8013 }),
	fields: Object.freeze({ address: false, deskPort: false, receivePort: false }),
	setupHint: 'A pretend desk inside EarsMixer, for trying it out. It needs no connection settings.',
	// Demo mode chooses it; the desk picker doesn't offer it.
	selectable: false,
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: true, scenes: true, rename: true }),
});

const CHANNELS = 20;
const MIXES = 8;

// Like a real desk, the demo keeps its sends and names while the server runs,
// even when the driver restarts after a settings change.
const sends = new Map();
const names = { channel: new Map(), mix: new Map() };

/** A send before anyone has moved it, in mix model units. */
function defaultSend(parameter) {
	return parameter === 'pan' ? 0 : parameter === 'on' ? true : -12;
}

/**
 * Start the demo desk.
 * @param {object} options
 * @param {import('./index.js').DriverEvents} options.events
 * @param {{ channels?: number, mixes?: number }} [options.config] `config.demo` can change the size, for tests.
 */
function createDemoDriver({ events, config = {} }) {
	const channelCount = config.demo?.channels ?? CHANNELS;
	const mixCount = config.demo?.mixes ?? MIXES;
	// Replies arrive on a later tick, as they would from a real desk.
	const timers = new Set(), replies = new Set();
	let running = false;
	const later = (callback, group = timers) => {
		const timer = setImmediate(() => { group.delete(timer); if(running) callback(); });
		group.add(timer);
	};
	const key = (channel, mix, parameter) => channel + '/' + mix + '/' + parameter;
	const inRange = (channel, mix) => Number.isInteger(channel) && Number.isInteger(mix) && channel >= 1 && channel <= channelCount && mix >= 1 && mix <= mixCount;

	return {
		meta,

		start() {
			running = true;
			later(() => {
				events.ready({
					channels: Array.from({ length: channelCount }, (_, index) => ({ number: index + 1, name: names.channel.get(index + 1) ?? channelName(index + 1) })),
					mixes: Array.from({ length: mixCount }, (_, index) => ({ number: index + 1, name: names.mix.get(index + 1) ?? mixName(index + 1), stereo: mixIsStereo(index + 1) })),
				});
				events.scene(FIRST_SCENE, sceneName(FIRST_SCENE));
			});
		},

		stop(onClosed) {
			running = false;
			for(const timer of [...timers, ...replies]) clearImmediate(timer);
			timers.clear(); replies.clear();
			if(onClosed) setImmediate(onClosed);
		},

		requestSend(channel, mix, parameter) {
			if(!inRange(channel, mix)) return;
			later(() => events.send(channel, mix, parameter, sends.get(key(channel, mix, parameter)) ?? defaultSend(parameter)), replies);
		},

		setSend(channel, mix, parameter, value) {
			if(inRange(channel, mix)) sends.set(key(channel, mix, parameter), value);
		},

		setName(kind, number, name) {
			names[kind]?.set(number, name);
		},

		clearRequests() {
			for(const timer of replies) clearImmediate(timer);
			replies.clear();
		},
	};
}

/** Forget the demo's sends and names, for tests. */
function resetDemoDesk() {
	sends.clear();
	names.channel.clear();
	names.mix.clear();
}

module.exports = { meta, create: createDemoDriver, defaultSend, resetDemoDesk };
