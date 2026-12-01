"use strict";
// The desks EarsMixer supports. Each driver translates one desk's protocol to
// and from the mix model (lib/desk/model.js), so nothing else in the server
// depends on which desk is connected.
//
// A driver module exports `meta` and `create(options)`:
//
// meta: {
//   id, label,           // "digico", "DiGiCo SD / Quantum"
//   mixLabel,            // what the desk calls a mix: "AUX", "Mix bus"
//   mixesLabel,          // and several: "AUX mixes", "Mix buses"
//   defaultPorts,        // { desk, receive }
//   fields,              // connection settings it uses: { address, deskPort, receivePort, midiChannel }
//   setupHint,           // where to turn on remote control on the desk
//   selectable,          // offered in the admin's desk picker
//   beta,                // not yet tested on a real desk: the picker marks it Beta
//   capabilities: { pan, mute, stereoMixes, scenes, rename, names },
//                        // names: false when the desk can't report names, so EarsMixer keeps them
// }
//
// create({ config, events, logger, allowedSource }) returns:
//   start()                                  connect and read the desk's channels and mixes
//   stop(onClosed?)                          disconnect; calls onClosed once the port is closed
//   requestSend(channel, mix, parameter, priority?)   ask for a send value; it arrives as a send event
//   setSend(channel, mix, parameter, value)  change a send on the desk (model units)
//   setName(kind, number, name)              rename a channel or mix, when capabilities.rename
//   clearRequests()                          drop queued requests

/**
 * What a driver reports. Values are in mix model units.
 * @typedef {Object} DriverEvents
 * @property {(inventory: { channels: { number: number, name: string }[], mixes: { number: number, name: string, stereo: boolean }[] }) => void} ready
 *   The desk's channels and mixes have loaded.
 * @property {(channel: number, mix: number, parameter: 'level' | 'pan' | 'on', value: number | boolean) => void} send
 *   A send value from the desk, changed there or asked for.
 * @property {(kind: 'channel' | 'mix', number: number, name: string) => void} name
 *   A channel or mix was renamed on the desk.
 * @property {(number: number | null, name: string) => void} scene
 *   The current scene, or null when there is none.
 * @property {() => void} sendsChanged
 *   A scene recall changed sends on the desk, so known values are out of date.
 * @property {() => void} reset
 *   The desk loaded something else. Everything is out of date until ready is reported again.
 */

const drivers = {
	digico: require('./digico.js'),
	x32: require('./x32.js'),
	xair: require('./xair.js'),
	sq: require('./sq.js'),
	qu: require('./qu.js'),
	wing: require('./wing.js'),
	soundcraft: require('./soundcraft.js'),
	yamaha: require('./yamaha.js'),
	demo: require('./demo.js'),
};

const DEFAULT_DRIVER = 'digico';

/** The driver for a configuration. Settings from before 2.0 have no type and are DiGiCo. */
function driverFor(config) {
	const type = deskType(config);
	const driver = drivers[type];
	if(!driver) throw new Error(`Unknown desk type "${type}".`);
	return driver;
}

/** Every supported desk, for the admin dashboard. */
function listDrivers() {
	return Object.values(drivers).map(driver => driver.meta);
}

/** The desk type a configuration uses. Settings from before 2.0 have none and are DiGiCo. */
function deskType(config) {
	return config?.desk?.type ?? DEFAULT_DRIVER;
}

module.exports = { drivers, driverFor, listDrivers, deskType, DEFAULT_DRIVER };
