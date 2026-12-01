"use strict";

/**
 * A pretend Yamaha TF, DM3 or CL/QL for development and tests of the Yamaha
 * driver. It speaks the remote control protocol (RCP) on TCP like the console:
 * lines of "get …" and "set …", answered with "OK …", with "NOTIFY set …" sent
 * to the other clients.
 *
 * Usage:
 *   node tools/mock-yamaha.js                    # a TF5 on 0.0.0.0:49280
 *   node tools/mock-yamaha.js --model DM3 --port 49280
 */

const net = require("node:net");
const { CHANNEL_NAMES, MIX_NAMES, SCENE_NAMES, FIRST_SCENE } = require("../lib/desk/demo-data.js");
const { words } = require("../lib/desk/drivers/yamaha.js");

function defaultValue(address, x) {
	if (/\/ToMix\/Level$/.test(address)) return -1200;
	if (/\/ToMix\/On$/.test(address)) return 1;
	if (/\/ToMix\/Pan$/.test(address)) return 0;
	if (address === "MIXER:Current/InCh/Label/Name") return CHANNEL_NAMES[x] ?? `ch ${x + 1}`;
	if (address === "MIXER:Current/StInCh/Label/Name") return `Rt${Math.floor(x / 2) + 1}${x % 2 ? "R" : "L"}`;
	if (address === "MIXER:Current/FxRtnCh/Label/Name") return `Fx${Math.floor(x / 2) + 1}${x % 2 ? "R" : "L"}`;
	if (address === "MIXER:Current/Mix/Label/Name") return MIX_NAMES[x] ?? `MX ${x + 1}`;
	return undefined;
}

const format = value => typeof value === "string" ? `"${value}"` : String(value);

/**
 * Start the mock console.
 * @param {{ host?: string, port: number, model?: string, log?: (line: string) => void }} options
 * @returns {Promise<{ port: number, values: Map<string, unknown>, received: string[],
 *   change: (address: string, x: number, y: number, value: unknown) => void,
 *   recallScene: (scene: number) => void, close: () => void }>}
 */
function startMockYamaha({ host = "127.0.0.1", port, model = "TF5", log = () => {} }) {
	const values = new Map();
	const received = [];
	const clients = new Set();
	let scene = FIRST_SCENE;
	const key = (address, x, y) => `${address} ${x} ${y}`;
	const read = (address, x, y) => values.has(key(address, x, y)) ? values.get(key(address, x, y)) : defaultValue(address, x);
	const send = (client, line) => { if (!client.destroyed) { client.write(line + "\n"); log("  -> " + line); } };
	const others = (except, line) => { for (const client of clients) if (client !== except) send(client, line); };

	function onLine(client, line) {
		received.push(line);
		log("<- " + line);
		const [command, address, x, y, value] = words(line);
		if (command === "devinfo" && address === "productname") return send(client, `OK devinfo productname "${model}"`);
		if (command === "sscurrent_ex") {
			if (address === "scene_b") return send(client, `ERROR sscurrent_ex scene_b InvalidArgument`);
			return send(client, `OK sscurrent_ex ${address} ${scene}`);
		}
		// Fields after the number, as Companion reads them: text value, scene name, comment.
		if (command === "ssinfo_ex") return send(client, `OK ssinfo_ex ${address} ${x} "" "${SCENE_NAMES[Number(x)] ?? ""}" ""`);
		if (command === "devstatus") return send(client, `OK devstatus ${address} "normal"`);
		const current = read(address, Number(x), Number(y));
		if (current === undefined) return send(client, `ERROR ${command} ${address} ${x} ${y} UnknownAddress`);
		if (command === "get") return send(client, `OK get ${address} ${x} ${y} ${format(current)}`);
		if (command === "set") {
			const next = typeof current === "string" ? String(value) : Number(value);
			values.set(key(address, Number(x), Number(y)), next);
			send(client, `OK set ${address} ${x} ${y} ${format(next)}`);
			others(client, `NOTIFY set ${address} ${x} ${y} ${format(next)}`);
		}
	}

	const server = net.createServer(client => {
		clients.add(client);
		client.setEncoding("utf8");
		let buffer = "";
		client.on("data", chunk => {
			buffer += chunk;
			const lines = buffer.split("\n");
			buffer = lines.pop();
			for (const line of lines) if (line.trim()) onLine(client, line.trim());
		});
		client.on("close", () => clients.delete(client));
		client.on("error", () => {});
	});

	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, host, () => resolve({
			port: server.address().port,
			values,
			received,
			/** A change made on the console itself. */
			change(address, x, y, value) { values.set(key(address, x, y), value); others(null, `NOTIFY set ${address} ${x} ${y} ${format(value)}`); },
			/** A scene recalled on the console. */
			recallScene(next) { scene = next; others(null, `NOTIFY sscurrent_ex scene_a ${next}`); },
			close() { for (const client of clients) client.destroy(); server.close(); },
		}));
	});
}

module.exports = { startMockYamaha };

if (require.main === module) {
	const args = process.argv.slice(2);
	const option = (name, fallback) => { const index = args.indexOf("--" + name); return index >= 0 ? args[index + 1] : fallback; };
	const port = Number(option("port", 49280)), host = option("host", "0.0.0.0"), model = option("model", "TF5");
	startMockYamaha({ host, port, model, log: line => console.log(line) }).then(desk => {
		console.log(`Mock Yamaha ${model} listening on ${host}:${desk.port}.`);
		process.on("SIGINT", () => { desk.close(); process.exit(0); });
	}, error => { console.error(error); process.exitCode = 1; });
}
