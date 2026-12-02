"use strict";

/**
 * A pretend Allen & Heath SQ for development and tests of the SQ driver.
 *
 * It listens on TCP like the SQ (port 51325) and speaks its MIDI protocol:
 * an NRPN with a value sets a parameter, and an NRPN followed by Bn 60 7F asks
 * for one. Changes from one client are sent to the others, as the SQ does.
 *
 * Usage:
 *   node tools/mock-sq.js                        # 0.0.0.0:51325, MIDI channel 1
 *   node tools/mock-sq.js --port 51325 --channel 3
 *
 * Choose "Allen & Heath SQ" in the admin's Desk settings with this computer's
 * address and the same MIDI channel.
 */

const net = require("node:net");
const { sendOf, dbToValue, nrpnSet } = require("../lib/desk/drivers/sq.js");

/** A parameter's value before anything sets it: sends at -12 dB, centre pan, assigned. */
function defaultValue(number) {
	const send = sendOf(number);
	if (!send) return 0;
	return send.parameter === "level" ? dbToValue(-12) : send.parameter === "pan" ? 8191 : 1;
}

/**
 * Start the mock SQ.
 * @param {{ host?: string, port: number, channel?: number, log?: (line: string) => void }} options
 *   channel is the MIDI channel, 1 to 16.
 * @returns {Promise<{ port: number, values: Map<number, number>, received: object[],
 *   change: (number: number, value: number) => void, recallScene: (scene: number) => void, close: () => void }>}
 */
function startMockSq({ host = "127.0.0.1", port, channel = 1, log = () => {} }) {
	const midi = channel - 1;
	const values = new Map();
	const received = [];
	const clients = new Set();
	const read = number => values.has(number) ? values.get(number) : defaultValue(number);

	function broadcast(bytes, except) {
		for (const client of clients) if (client !== except && !client.destroyed) client.write(bytes);
	}

	const server = net.createServer(client => {
		clients.add(client);
		client.on("close", () => clients.delete(client));
		client.on("error", () => {});
		// Running status is allowed; the parser keeps the last status byte.
		let status = 0, data = [], msb = null, lsb = null, coarse = null;
		client.on("data", chunk => {
			for (const byte of chunk) {
				if (byte & 0x80) { status = byte; data = []; continue; }
				if ((status & 0xF0) !== 0xB0 || (status & 0x0F) !== midi) continue;
				data.push(byte);
				if (data.length < 2) continue;
				const [controller, value] = data; data = [];
				if (controller === 0x63) { msb = value; lsb = null; coarse = null; }
				else if (controller === 0x62) lsb = value;
				else if (controller === 0x06) coarse = value;
				else if (controller === 0x60 && value === 0x7F && msb !== null && lsb !== null) {
					const number = msb << 7 | lsb;
					received.push({ get: number });
					log(`<- get ${number.toString(16)}`);
					client.write(nrpnSet(midi, number, read(number)));
				} else if (controller === 0x26 && msb !== null && lsb !== null && coarse !== null) {
					const number = msb << 7 | lsb, full = coarse << 7 | value;
					received.push({ set: number, value: full });
					log(`<- set ${number.toString(16)} = ${full}`);
					values.set(number, full);
					broadcast(nrpnSet(midi, number, full), client);
				}
			}
		});
	});

	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, host, () => {
			resolve({
				port: server.address().port,
				values,
				received,
				/** A change made on the desk itself, sent to every client. */
				change(number, value) { values.set(number, value); broadcast(nrpnSet(midi, number, value)); },
				/** A scene recalled on the desk: bank change then program change. */
				recallScene(scene) {
					const index = scene - 1;
					broadcast(Buffer.from([0xB0 | midi, 0x00, index >> 7, 0xC0 | midi, index & 0x7F]));
				},
				close() { for (const client of clients) client.destroy(); server.close(); },
			});
		});
	});
}

module.exports = { startMockSq };

if (require.main === module) {
	const args = process.argv.slice(2);
	const option = (name, fallback) => { const index = args.indexOf("--" + name); return index >= 0 ? args[index + 1] : fallback; };
	const port = Number(option("port", 51325)), host = option("host", "0.0.0.0"), channel = Number(option("channel", 1));
	startMockSq({ host, port, channel, log: line => console.log(line) }).then(desk => {
		console.log(`Mock SQ listening on ${host}:${desk.port}, MIDI channel ${channel}.`);
		process.on("SIGINT", () => { desk.close(); process.exit(0); });
	}, error => { console.error(error); process.exitCode = 1; });
}
