"use strict";

/**
 * A pretend Behringer X32, or X Air (--xair), for development and tests of
 * their drivers.
 *
 * It listens for OSC on UDP like the console (port 10023 by default). An
 * address with no arguments is a query and is answered with the stored value;
 * with arguments it is a change. Clients that sent /xremote in the last 10
 * seconds hear about changes made by anyone else, as on the console.
 *
 * Usage:
 *   node tools/mock-x32.js                  # listens on 0.0.0.0:10023
 *   node tools/mock-x32.js --port 10023 --host 127.0.0.1
 *   node tools/mock-x32.js --xair XR18      # an X Air on port 10024 (XR12, XR16, XR18)
 *
 * Choose "Behringer X32 / Midas M32" in the admin's Desk settings and enter
 * this machine's address.
 */

const osc = require("osc");
const { CHANNEL_NAMES, MIX_NAMES, SCENE_NAMES, FIRST_SCENE } = require("../lib/desk/demo-data.js");

const two = number => String(number).padStart(2, "0");
const XREMOTE_MS = 10000;
// A send at -12 dB on the console's fader law, before anything moves it.
const DEFAULT_LEVEL = 0.4751;

// An X Air: /ch/NN inputs, /rtn/aux and /rtn/N returns, /bus/N buses. It has
// no per-send on/off or pan here, and no snapshots.
function defaultXAirValue(address, links) {
	let match;
	if ((match = /^\/ch\/(\d\d)\/config\/name$/.exec(address))) return CHANNEL_NAMES[Number(match[1]) - 1] ?? "";
	if (address === "/rtn/aux/config/name") return "Track";
	if (/^\/rtn\/\d\/config\/name$/.test(address)) return "";
	if ((match = /^\/bus\/(\d)\/config\/name$/.exec(address))) return MIX_NAMES[Number(match[1]) - 1] ?? "";
	if ((match = /^\/config\/buslink\/(\d)-\d$/.exec(address))) return links.includes(Math.ceil(Number(match[1]) / 2)) ? 1 : 0;
	if (/^\/(ch\/\d\d|rtn\/aux|rtn\/\d)\/mix\/\d\d\/level$/.test(address)) return DEFAULT_LEVEL;
	return undefined;
}

function defaultValue(address, links) {
	let match;
	if ((match = /^\/ch\/(\d\d)\/config\/name$/.exec(address))) return CHANNEL_NAMES[Number(match[1]) - 1] ?? "";
	if (/^\/(auxin|fxrtn)\/\d\d\/config\/name$/.test(address)) return address.startsWith("/auxin/01") ? "Track" : "";
	if ((match = /^\/bus\/(\d\d)\/config\/name$/.exec(address))) return MIX_NAMES[Number(match[1]) - 1] ?? "";
	if ((match = /^\/config\/buslink\/(\d+)-\d+$/.exec(address))) return links.includes(Math.ceil(Number(match[1]) / 2)) ? 1 : 0;
	if ((match = /^\/(ch|auxin|fxrtn)\/\d\d\/mix\/\d\d\/(level|pan|on)$/.exec(address))) return match[2] === "level" ? DEFAULT_LEVEL : match[2] === "pan" ? 0.5 : 1;
	if (address === "/-show/prepos/current") return FIRST_SCENE;
	// Preferences › Show control: 0 cues, 1 scenes, 2 snippets.
	if (address === "/-prefs/show_control") return 1;
	if ((match = /^\/-show\/showfile\/scene\/(\d{3})\/name$/.exec(address))) return SCENE_NAMES[Number(match[1])] ?? "";
	return undefined;
}

// The OSC type the console uses for a value at this address.
function typed(address, value) {
	if (typeof value === "string") return { type: "s", value };
	if (/\/on$|\/buslink\/|\/prepos\/current$|\/show_control$/.test(address)) return { type: "i", value };
	return { type: "f", value };
}

/**
 * Start the mock console.
 * @param {object} options
 * @param {string} [options.host]
 * @param {number} options.port UDP port to listen on.
 * @param {number[]} [options.links] Linked bus pairs, by pair number (4 is buses 7-8). Default [4] on an X32, [] on an X Air.
 * @param {string} [options.xair] Act as this X Air model, such as "XR18", instead of an X32.
 * @param {(line: string) => void} [options.log]
 * @returns {Promise<{ port: number, values: Map<string, unknown>, received: object[],
 *   change: (address: string, value: unknown) => void, close: () => void }>}
 */
function startMockX32({ host = "127.0.0.1", port, xair = null, links = xair ? [] : [4], log = () => {} }) {
	const values = new Map();
	const received = [];
	const subscribers = new Map(); // "address:port" -> expiry time
	const udpPort = new osc.UDPPort({ localAddress: host, localPort: port, metadata: false });
	const read = address => values.has(address) ? values.get(address) : (xair ? defaultXAirValue : defaultValue)(address, links);

	function sendTo(target, address, value) {
		udpPort.send({ address, args: [typed(address, value)] }, target.address, target.port);
		log(`  -> ${address} ${JSON.stringify(value)}`);
	}

	/** Tell /xremote clients about a change, except the one that made it. */
	function notify(address, value, from) {
		const now = Date.now();
		for (const [key, expiry] of subscribers) {
			if (expiry < now) { subscribers.delete(key); continue; }
			if (key === from) continue;
			const [target, targetPort] = [key.slice(0, key.lastIndexOf(":")), Number(key.slice(key.lastIndexOf(":") + 1))];
			sendTo({ address: target, port: targetPort }, address, value);
		}
	}

	udpPort.on("message", (message, timeTag, info) => {
		received.push(message);
		const from = info.address + ":" + info.port;
		const args = message.args || [];
		log(`<- ${message.address} ${args.length ? JSON.stringify(args) : ""}`.trimEnd());
		if (message.address === "/xremote") { subscribers.set(from, Date.now() + XREMOTE_MS); return; }
		if (message.address === "/xinfo") {
			// Address, name, model and firmware version, as the console reports them.
			const args = ["127.0.0.1", "Mock", xair || "X32", xair ? "1.18" : "4.06"].map(value => ({ type: "s", value }));
			udpPort.send({ address: "/xinfo", args }, info.address, info.port);
			return;
		}
		if (!args.length) {
			const value = read(message.address);
			if (value !== undefined) sendTo(info, message.address, value);
			return; // The console doesn't answer unknown addresses either.
		}
		if (read(message.address) === undefined) return;
		values.set(message.address, args[0]);
		notify(message.address, args[0], from);
	});

	return new Promise((resolve, reject) => {
		let ready = false;
		udpPort.on("error", error => { if (!ready) reject(error); else log("Mock X32 UDP error: " + error.message); });
		udpPort.on("ready", () => {
			ready = true;
			resolve({
				port: udpPort.socket.address().port,
				values,
				received,
				/** A change made on the console itself, sent to every /xremote client. */
				change(address, value) { values.set(address, value); notify(address, value, null); },
				close() { try { udpPort.close(); } catch {} },
			});
		});
		udpPort.open();
	});
}

module.exports = { startMockX32, DEFAULT_LEVEL };

if (require.main === module) {
	const args = process.argv.slice(2);
	const option = (name, fallback) => { const index = args.indexOf("--" + name); return index >= 0 ? args[index + 1] : fallback; };
	const xair = option("xair", null);
	const port = Number(option("port", xair ? 10024 : 10023)), host = option("host", "0.0.0.0");
	startMockX32({ host, port, xair, log: line => console.log(line) }).then(desk => {
		console.log(xair ? `Mock ${xair} listening on ${host}:${desk.port}.` : `Mock X32 listening on ${host}:${desk.port}. Buses 7-8 are linked.`);
		process.on("SIGINT", () => { desk.close(); process.exit(0); });
	}, error => { console.error(error); process.exitCode = 1; });
}
