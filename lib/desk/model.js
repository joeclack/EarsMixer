"use strict";
// The desk as EarsMixer sees it, whatever desk it is: channels, mixes (the
// AUX or bus mixes musicians control), each channel's send to each mix, and
// the current scene. Drivers translate their desk's protocol to and from this.
//
// Units are the same for every desk:
// - level: dB, from LEVEL_OFF (off) to LEVEL_MAX
// - pan: -1 (left) to 1 (right), 0 is centre
// - on: true when the send is on, false when it is muted in that mix

const LEVEL_OFF = -150;
const LEVEL_MAX = 10;
const SEND_PARAMETERS = Object.freeze(['level', 'pan', 'on']);

/** Whether a value is valid for a send parameter, in model units. */
function validSendValue(parameter, value) {
	if(parameter === 'on') return typeof value === 'boolean';
	if(!Number.isFinite(value)) return false;
	if(parameter === 'level') return value >= LEVEL_OFF && value <= LEVEL_MAX;
	if(parameter === 'pan') return value >= -1 && value <= 1;
	return false;
}

/** Clamp a level a desk reports to the range EarsMixer uses. Returns null when it isn't a number. */
function clampLevel(db) {
	if(db === -Infinity) return LEVEL_OFF;
	return Number.isFinite(db) ? Math.max(LEVEL_OFF, Math.min(LEVEL_MAX, db)) : null;
}

/** Clamp a pan to -1..1. Returns null when it isn't a number. */
function clampPan(pan) {
	return Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : null;
}

const positive = number => Number.isInteger(number) && number > 0;
const sendKey = (channel, mix) => channel + ':' + mix;

class MixModel {
	constructor() {
		this.reset();
	}

	/** Forget everything, for example when the desk loads another session. */
	reset() {
		/** @type {Map<number, { name: string }>} */
		this.channels = new Map();
		/** @type {Map<number, { name: string, stereo: boolean }>} */
		this.mixes = new Map();
		/** @type {Map<string, { level?: number, pan?: number, on?: boolean }>} */
		this.sends = new Map();
		/** The current scene (DiGiCo snapshot, X32 scene). Number is null when there is none. */
		this.scene = { number: null, name: '' };
		this.loaded = false;
	}

	/**
	 * Set the desk's channels and mixes once the driver has read them.
	 * @param {{ channels: { number: number, name: string }[], mixes: { number: number, name: string, stereo?: boolean }[] }} inventory
	 */
	setInventory({ channels, mixes }) {
		this.channels = new Map(channels.filter(entry => positive(entry.number))
			.map(entry => [entry.number, { name: String(entry.name ?? '') }]));
		this.mixes = new Map(mixes.filter(entry => positive(entry.number))
			.map(entry => [entry.number, { name: String(entry.name ?? ''), stereo: entry.stereo === true }]));
		this.loaded = true;
	}

	/** Channels in desk order. */
	channelList() {
		return [...this.channels].sort((a, b) => a[0] - b[0]).map(([number, entry]) => ({ number, ...entry }));
	}

	/** Mixes in desk order. */
	mixList() {
		return [...this.mixes].sort((a, b) => a[0] - b[0]).map(([number, entry]) => ({ number, ...entry }));
	}

	channelName(number) {
		return this.channels.get(number)?.name;
	}

	mixName(number) {
		return this.mixes.get(number)?.name;
	}

	/**
	 * Rename a channel or mix the desk has. Returns whether the name changed.
	 * @param {'channel' | 'mix'} kind
	 */
	setName(kind, number, name) {
		const entry = (kind === 'channel' ? this.channels : this.mixes).get(number);
		if(!entry || typeof name !== 'string' || entry.name === name) return false;
		entry.name = name;
		return true;
	}

	getSend(channel, mix, parameter) {
		return this.sends.get(sendKey(channel, mix))?.[parameter];
	}

	hasSend(channel, mix, parameter) {
		return this.getSend(channel, mix, parameter) !== undefined;
	}

	/**
	 * Store a send value. Returns whether it changed; invalid values are ignored.
	 * @param {'level' | 'pan' | 'on'} parameter
	 */
	setSend(channel, mix, parameter, value) {
		if(!positive(channel) || !positive(mix) || !validSendValue(parameter, value)) return false;
		const key = sendKey(channel, mix);
		const send = this.sends.get(key) ?? {};
		if(send[parameter] === value) return false;
		send[parameter] = value;
		this.sends.set(key, send);
		return true;
	}

	/** Forget every send value, for example after a scene recall changes them on the desk. */
	clearSends() {
		this.sends.clear();
	}

	/** Set the current scene. Returns whether it changed. */
	setScene(number, name) {
		const next = { number: number ?? null, name: typeof name === 'string' ? name : '' };
		if(next.number === this.scene.number && next.name === this.scene.name) return false;
		this.scene = next;
		return true;
	}
}

module.exports = { MixModel, LEVEL_OFF, LEVEL_MAX, SEND_PARAMETERS, validSendValue, clampLevel, clampPan };
