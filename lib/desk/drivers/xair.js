"use strict";
// Behringer X Air (XR12, XR16, XR18, X18) and Midas MR (MR12, MR18) mixers,
// over OSC on UDP port 10024. The protocol is shared with the X32; see
// behringer-osc.js. The mixer reports its model in /xinfo, which sets how many
// inputs and buses it has.
//
// Musicians' channels are the inputs, then the stereo aux return, then the
// four FX returns. Their mixes are the aux buses (2, 4 or 6).
//
// The X Air's per-send on/off and send pan aren't in the documentation used
// here, so this driver doesn't offer mute or pan until they are checked on a
// mixer. Nor does it follow snapshots.
const { createBehringerDriverType, two } = require('./behringer-osc.js');

const meta = Object.freeze({
	id: 'xair',
	label: 'Behringer X Air / Midas MR (XR12, XR16, XR18)',
	mixLabel: 'Bus',
	mixesLabel: 'Buses',
	defaultPorts: Object.freeze({ desk: 10024, receive: 10025 }),
	fields: Object.freeze({ address: true, deskPort: true, receivePort: false }),
	setupHint: 'Enter the mixer\'s IP address (in the X AIR app: Setup › Connection). Remote control over OSC is always on, on port 10024. In access point mode the mixer is usually 192.168.1.1.',
	selectable: true,
	beta: true,
	capabilities: Object.freeze({ pan: false, mute: false, stereoMixes: false, scenes: false, rename: true }),
});

/** Inputs and buses for each model /xinfo reports. */
const MODELS = {
	XR12: { inputs: 12, buses: 2 }, MR12: { inputs: 12, buses: 2 },
	XR16: { inputs: 16, buses: 4 },
	XR18: { inputs: 16, buses: 6 }, X18: { inputs: 16, buses: 6 }, MR18: { inputs: 16, buses: 6 },
};
const FX_RETURNS = 4;

/** A model's sizes. An unknown model is treated as the largest, the XR18. */
function modelSize(model) {
	const key = String(model ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
	return MODELS[key] ?? MODELS.XR18;
}

function layout(model) {
	const { inputs, buses } = modelSize(model);
	return {
		buses,
		sources: [
			{ address: index => `/ch/${two(index)}`, count: inputs, label: 'Ch' },
			{ address: () => '/rtn/aux', count: 1, label: 'Aux Return' },
			{ address: index => `/rtn/${index}`, count: FX_RETURNS, label: 'FX Return' },
		],
	};
}

const driver = createBehringerDriverType({ meta, layout, busAddress: bus => `/bus/${bus}`, detectModel: true, scenes: null });

module.exports = { meta, create: driver.create, modelSize, layout, MODELS };
