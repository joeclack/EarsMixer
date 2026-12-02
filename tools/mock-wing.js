"use strict";

/**
 * A pretend Behringer WING for development and tests of the WING driver.
 *
 * It listens for OSC on UDP like the WING (port 2223). An address with no
 * arguments is a query, answered as ",sff" for floats, ",sfi" for ints and
 * ",s" for text, as the WING does. With arguments it is a change. The client
 * that last sent /*S hears about changes made by anyone else.
 *
 * Usage:
 *   node tools/mock-wing.js                   # 0.0.0.0:2223, buses 7 and 8 stereo
 */

const osc = require("osc");
const { CHANNEL_NAMES, MIX_NAMES } = require("../lib/desk/demo-data.js");

function defaultValue(address, stereoBuses) {
	let match;
	if ((match = /^\/ch\/(\d+)\/name$/.exec(address))) return Number(match[1]) <= 40 ? CHANNEL_NAMES[Number(match[1]) - 1] ?? "" : undefined;
	if ((match = /^\/aux\/(\d+)\/name$/.exec(address))) return Number(match[1]) <= 8 ? (match[1] === "1" ? "Track" : "") : undefined;
	if ((match = /^\/bus\/(\d+)\/name$/.exec(address))) return Number(match[1]) <= 16 ? MIX_NAMES[Number(match[1]) - 1] ?? "" : undefined;
	if ((match = /^\/bus\/(\d+)\/busmono$/.exec(address))) return stereoBuses.includes(Number(match[1])) ? 0 : 1;
	if ((match = /^\/(ch|aux)\/\d+\/send\/\d+\/(lvl|on|pan)$/.exec(address))) return match[2] === "lvl" ? -10 : match[2] === "on" ? 1 : 0;
	if (address === "/$ctl/lib/$actidx") return 1;
	// The real console gives the scene file's path.
	if (address === "/$ctl/lib/$active") return "I:SUNDAY/Sunday Service.snap";
	return undefined;
}

const isInt = address => /\/(on|busmono|\$actidx)$/.test(address);

/** A query reply in the WING's format: ",sff" / ",sfi" (text, raw, value) or ",s". */
function reply(address, value) {
	if (typeof value === "string") return { address, args: [{ type: "s", value }] };
	const text = { type: "s", value: String(value) };
	return { address, args: [text, { type: "f", value: 0 }, isInt(address) ? { type: "i", value } : { type: "f", value }] };
}

/** An event for a /*S subscription: the value with its own type. */
const event = (address, value) => ({ address, args: [typeof value === "string" ? { type: "s", value } : isInt(address) ? { type: "i", value } : { type: "f", value }] });

/**
 * @param {{ host?: string, port: number, stereoBuses?: number[], log?: (line: string) => void }} options
 */
function startMockWing({ host = "127.0.0.1", port, stereoBuses = [7, 8], log = () => {} }) {
	const values = new Map();
	const received = [];
	let subscriber = null; // only one OSC subscription at a time
	const udpPort = new osc.UDPPort({ localAddress: host, localPort: port, metadata: false });
	const read = address => values.has(address) ? values.get(address) : defaultValue(address, stereoBuses);
	const send = (message, target) => udpPort.send(message, target.address, target.port);
	const notify = (address, value, from) => {
		if (subscriber && subscriber.expiry > Date.now() && subscriber.key !== from) send(event(address, value), subscriber);
	};

	udpPort.on("message", (message, timeTag, info) => {
		received.push(message);
		const from = info.address + ":" + info.port, args = message.args || [];
		log(`<- ${message.address} ${args.length ? JSON.stringify(args) : ""}`.trimEnd());
		if (message.address === "/*S") { subscriber = { key: from, address: info.address, port: info.port, expiry: Date.now() + 10000 }; return; }
		const current = read(message.address);
		if (current === undefined) return;
		if (!args.length) { send(reply(message.address, current), info); return; }
		values.set(message.address, args[0]);
		notify(message.address, args[0], from);
	});

	return new Promise((resolve, reject) => {
		let ready = false;
		udpPort.on("error", error => { if (!ready) reject(error); else log("Mock WING UDP error: " + error.message); });
		udpPort.on("ready", () => {
			ready = true;
			resolve({
				port: udpPort.socket.address().port,
				values,
				received,
				/** A change made on the console itself. */
				change(address, value) { values.set(address, value); notify(address, value, null); },
				close() { try { udpPort.close(); } catch {} },
			});
		});
		udpPort.open();
	});
}

module.exports = { startMockWing };

if (require.main === module) {
	const args = process.argv.slice(2);
	const option = (name, fallback) => { const index = args.indexOf("--" + name); return index >= 0 ? args[index + 1] : fallback; };
	const port = Number(option("port", 2223)), host = option("host", "0.0.0.0");
	startMockWing({ host, port, log: line => console.log(line) }).then(desk => {
		console.log(`Mock WING listening on ${host}:${desk.port}. Buses 7 and 8 are stereo.`);
		process.on("SIGINT", () => { desk.close(); process.exit(0); });
	}, error => { console.error(error); process.exitCode = 1; });
}
