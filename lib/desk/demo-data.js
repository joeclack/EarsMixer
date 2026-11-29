"use strict";
// The pretend band used by the demo desk driver and the mock DiGiCo desk.

const CHANNEL_NAMES = [
	"Kick", "Snare Top", "Snare Btm", "Hi Hat", "Rack Tom", "Floor Tom",
	"OH L", "OH R", "Bass", "Gtr 1", "Gtr 2",
	"Acoustic", "Keys", "MD", "Click", "Track",
	"Vox 1", "Vox 2", "Vox 3", "Vox 4", "MC"
];
const MIX_NAMES = [
	"Drums IEM", "Bass IEM", "Gtr IEM", "Keys IEM", "Vox 1 IEM", "MD Mix",
	"Vox 2 IEM", "Vox 3 IEM", "Vox 4 IEM"
];
const SCENE_NAMES = ["Default", "Sunday Service", "Band 1", "Support", "Headliner", "Walk Out"];
/** The scene the demo starts on. */
const FIRST_SCENE = 1;

const channelName = number => CHANNEL_NAMES[(number - 1) % CHANNEL_NAMES.length] || `Channel ${number}`;
const mixName = number => MIX_NAMES[(number - 1) % MIX_NAMES.length] || `Aux ${number}`;
const sceneName = number => SCENE_NAMES[number] || `Snapshot ${number}`;
/** Every third mix is stereo. */
const mixIsStereo = number => number % 3 === 0;

module.exports = { CHANNEL_NAMES, MIX_NAMES, SCENE_NAMES, FIRST_SCENE, channelName, mixName, sceneName, mixIsStereo };
