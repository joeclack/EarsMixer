"use strict";

/**
 * A pretend Soundcraft Ui mixer for development and tests of its driver.
 *
 * It serves a WebSocket like the mixer's web app: on connecting it sends its
 * whole state as "3:::SETD^key^value" and "3:::SETS^key^text" lines, keeps the
 * changes clients send and passes them to the other clients.
 *
 * Usage:
 *   node tools/mock-soundcraft.js                 # a Ui24R on 0.0.0.0:8080
 *   node tools/mock-soundcraft.js --model ui16 --port 8080
 */

const { WebSocketServer } = require("ws");
const { channelLayout, dbToFader, MODELS } = require("../lib/desk/drivers/soundcraft.js");
const { CHANNEL_NAMES, MIX_NAMES } = require("../lib/desk/demo-data.js");

/**
 * @param {{ host?: string, port: number, model?: string, linked?: number[], log?: (line: string) => void }} options
 *   linked lists AUX buses that start a stereo pair, such as [3] for AUX 3-4.
 */
function startMockSoundcraft({ host = "127.0.0.1", port, model = "ui24", linked = [3], log = () => {} }) {
	const state = new Map([["model", model], ["var.currentSnapshot", "Sunday Service"]]);
	const { aux } = MODELS[model];
	for (let bus = 0; bus < aux; bus++) {
		state.set(`a.${bus}.name`, MIX_NAMES[bus] ?? "");
		state.set(`a.${bus}.stereoIndex`, linked.includes(bus + 1) ? 0 : linked.includes(bus) ? 1 : -1);
	}
	for (const channel of channelLayout(model)) {
		state.set(`${channel.type}.${channel.index}.name`, channel.type === "i" ? CHANNEL_NAMES[channel.index] ?? "" : "");
		for (let bus = 0; bus < aux; bus++) {
			state.set(`${channel.type}.${channel.index}.aux.${bus}.value`, dbToFader(-10));
			state.set(`${channel.type}.${channel.index}.aux.${bus}.mute`, 0);
			state.set(`${channel.type}.${channel.index}.aux.${bus}.pan`, 0.5);
		}
	}
	const line = (key, value) => `${typeof value === "string" ? "SETS" : "SETD"}^${key}^${value}`;
	const received = [];
	const server = new WebSocketServer({ host, port });
	const others = (except, text) => { for (const client of server.clients) if (client !== except && client.readyState === 1) client.send(text); };

	server.on("connection", client => {
		// The whole state, several lines to a message as the mixer does.
		const lines = [...state].map(([key, value]) => line(key, value));
		for (let start = 0; start < lines.length; start += 50) client.send("3:::" + lines.slice(start, start + 50).join("\n"));
		client.on("message", data => {
			const text = String(data);
			if (!text.startsWith("3:::")) return;
			for (const message of text.slice(4).split("\n")) {
				if (message === "ALIVE") continue;
				received.push(message);
				log("<- " + message);
				const [command, key, ...rest] = message.split("^");
				if (command !== "SETD" && command !== "SETS") continue;
				state.set(key, command === "SETD" ? Number(rest.join("^")) : rest.join("^"));
				others(client, "3:::" + message);
			}
		});
	});

	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.once("listening", () => resolve({
			port: server.address().port,
			state,
			received,
			/** A change made on the mixer itself, sent to every client. */
			change(key, value) { state.set(key, value); others(null, "3:::" + line(key, value)); },
			close() { for (const client of server.clients) client.terminate(); server.close(); },
		}));
	});
}

module.exports = { startMockSoundcraft };

if (require.main === module) {
	const args = process.argv.slice(2);
	const option = (name, fallback) => { const index = args.indexOf("--" + name); return index >= 0 ? args[index + 1] : fallback; };
	const port = Number(option("port", 8080)), host = option("host", "0.0.0.0"), model = option("model", "ui24");
	startMockSoundcraft({ host, port, model, log: text => console.log(text) }).then(desk => {
		console.log(`Mock Soundcraft ${model} listening on ${host}:${desk.port}. AUX 3-4 are linked.`);
		process.on("SIGINT", () => { desk.close(); process.exit(0); });
	}, error => { console.error(error); process.exitCode = 1; });
}
