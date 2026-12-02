"use strict";

/**
 * A pretend Allen & Heath Qu for development and tests of the Qu driver.
 *
 * It listens on TCP like the Qu (port 51325) and speaks its MIDI protocol: a
 * "Get System State" SysEx is answered with the model, every send as NRPN
 * messages and an End Sync; NRPN changes are kept and sent to other clients;
 * names are read and written with SysEx. It sends Active Sense every 300 ms.
 *
 * Usage:
 *   node tools/mock-qu.js                         # a Qu-24 on 0.0.0.0:51325, MIDI channel 1
 *   node tools/mock-qu.js --model 3 --channel 2   # 1 Qu-16, 2 Qu-24, 3 Qu-32, 4 Qu-Pac, 5 Qu-SB
 */

const net = require("node:net");
const { channelLayout, nrpn, sysex, createQuReader, dbToValue, MODELS, PARAMETER_IDS, SYSEX_HEADER } = require("../lib/desk/drivers/qu.js");
const { CHANNEL_NAMES, MIX_NAMES } = require("../lib/desk/demo-data.js");

/**
 * @param {{ host?: string, port: number, model?: number, channel?: number, log?: (line: string) => void }} options
 *   model is the BoxID (1–5); channel is the MIDI channel, 1 to 16.
 */
function startMockQu({ host = "127.0.0.1", port, model = 2, channel = 1, log = () => {} }) {
	const midi = channel - 1;
	const channels = channelLayout(MODELS[model][1]);
	const values = new Map();
	const names = new Map();
	const received = [];
	const clients = new Set();
	for (const entry of channels) {
		for (let vx = 0; vx < 7; vx++) {
			values.set(`${entry.ch} ${PARAMETER_IDS.level} ${vx}`, dbToValue(-10));
			values.set(`${entry.ch} ${PARAMETER_IDS.on} ${vx}`, 1);
			if (vx >= 4) values.set(`${entry.ch} ${PARAMETER_IDS.pan} ${vx}`, 0x25);
		}
		names.set(entry.ch, entry.ch >= 0x20 && entry.ch < 0x40 ? (CHANNEL_NAMES[entry.ch - 0x20] ?? "").slice(0, 6) : "");
	}
	for (let index = 0; index < 7; index++) names.set(0x60 + index, (MIX_NAMES[index] ?? "").slice(0, 6));

	const broadcast = (bytes, except) => { for (const client of clients) if (client !== except && !client.destroyed) client.write(bytes); };

	function pushState(client) {
		client.write(sysex(midi, 0x11, model, 1, 9));
		for (const [key, value] of values) {
			const [ch, id, vx] = key.split(" ").map(Number);
			client.write(nrpn(midi, ch, id, value, vx));
		}
		client.write(sysex(midi, 0x14));
	}

	const server = net.createServer(client => {
		clients.add(client);
		const sense = setInterval(() => { if (!client.destroyed) client.write(Buffer.from([0xFE])); }, 300);
		client.on("close", () => { clients.delete(client); clearInterval(sense); });
		client.on("error", () => {});
		client.on("data", createQuReader({
			onSysex(bytes) {
				if (SYSEX_HEADER.some((byte, index) => bytes[index] !== byte)) return;
				const command = bytes[9];
				received.push({ sysex: command, bytes });
				if (command === 0x10) { log("<- get system state"); pushState(client); }
				else if (command === 0x01) client.write(sysex(midi, 0x02, bytes[10], ...Buffer.from(names.get(bytes[10]) ?? "")));
				else if (command === 0x03) names.set(bytes[10], String.fromCharCode(...bytes.slice(11, -1)));
			},
			onNrpn(from, ch, id, va, vx) {
				if (from !== midi) return;
				received.push({ ch, id, va, vx });
				log(`<- ${ch.toString(16)} ${id.toString(16)} = ${va} (${vx})`);
				values.set(`${ch} ${id} ${vx}`, va);
				broadcast(nrpn(midi, ch, id, va, vx), client);
			},
			onProgram() {},
		}));
	});

	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, host, () => resolve({
			port: server.address().port,
			values,
			names,
			received,
			/** A change made on the desk itself. */
			change(ch, id, vx, va) { values.set(`${ch} ${id} ${vx}`, va); broadcast(nrpn(midi, ch, id, va, vx)); },
			/** A scene recalled on the desk: bank 1, then program change. */
			recallScene(scene) { broadcast(Buffer.from([0xB0 | midi, 0x00, 0x00, 0xB0 | midi, 0x20, 0x00, 0xC0 | midi, scene - 1])); },
			close() { for (const client of clients) client.destroy(); server.close(); },
		}));
	});
}

module.exports = { startMockQu };

if (require.main === module) {
	const args = process.argv.slice(2);
	const option = (name, fallback) => { const index = args.indexOf("--" + name); return index >= 0 ? args[index + 1] : fallback; };
	const port = Number(option("port", 51325)), host = option("host", "0.0.0.0"), model = Number(option("model", 2)), channel = Number(option("channel", 1));
	startMockQu({ host, port, model, channel, log: line => console.log(line) }).then(desk => {
		console.log(`Mock ${MODELS[model][0]} listening on ${host}:${desk.port}, MIDI channel ${channel}.`);
		process.on("SIGINT", () => { desk.close(); process.exit(0); });
	}, error => { console.error(error); process.exitCode = 1; });
}
