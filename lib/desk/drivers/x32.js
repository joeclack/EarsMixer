"use strict";
// Behringer X32 and Midas M32 consoles, over OSC on UDP port 10023. The
// protocol is shared with the X Air mixers; see behringer-osc.js.
//
// Musicians' channels are the 32 inputs, then the 8 aux inputs (33–40) and
// the 8 FX returns (41–48). Their mixes are the 16 mix buses.
const { createBehringerDriverType, channelLayout, faderToDb, dbToFader, fromDesk, toDesk, two } = require('./behringer-osc.js');

const meta = Object.freeze({
	id: 'x32',
	label: 'Behringer X32 / Midas M32',
	mixLabel: 'Mix bus',
	mixesLabel: 'Mix buses',
	defaultPorts: Object.freeze({ desk: 10023, receive: 10024 }),
	// The console replies to the port it was asked from, so there is no port to set on it.
	fields: Object.freeze({ address: true, deskPort: true, receivePort: false }),
	setupHint: 'Enter the console\'s IP address (Setup › Network). Remote control over OSC is always on, on port 10023.',
	selectable: true,
	beta: true,
	capabilities: Object.freeze({ pan: true, mute: true, stereoMixes: true, scenes: true, rename: true }),
});

const BUSES = 16;
const SOURCES = [
	{ address: index => `/ch/${two(index)}`, count: 32, label: 'Ch' },
	{ address: index => `/auxin/${two(index)}`, count: 8, label: 'Aux In' },
	{ address: index => `/fxrtn/${two(index)}`, count: 8, label: 'FX Return' },
];
const LAYOUT = channelLayout(SOURCES);
const CHANNELS = LAYOUT.length;

const driver = createBehringerDriverType({
	meta,
	layout: () => ({ sources: SOURCES, buses: BUSES }),
	busAddress: bus => `/bus/${two(bus)}`,
	// The current show item is a scene only when Preferences › Show control is set to Scenes.
	scenes: { current: '/-show/prepos/current', name: scene => `/-show/showfile/scene/${String(scene).padStart(3, '0')}/name`, mode: '/-prefs/show_control' },
});

/** The X32 address prefix of a musician's channel, such as /ch/05 or /auxin/02. */
const sourcePrefix = channel => LAYOUT[channel - 1]?.prefix ?? null;
/** A musician's channel number from an X32 kind and number, such as ("auxin", 2). */
const sourceChannel = (kind, number) => LAYOUT.find(entry => entry.prefix === `/${kind}/${two(number)}`)?.number ?? null;
const sendAddress = (channel, bus, parameter) => `${sourcePrefix(channel)}/mix/${two(bus)}/${parameter}`;

module.exports = { meta, create: driver.create, fromDesk, toDesk, faderToDb, dbToFader, sendAddress, sourcePrefix, sourceChannel, CHANNELS, BUSES };
