"use strict";

/**
 * Demo mode for the packaged server: run against the demo desk driver, a
 * pretend desk inside the server, so people can try EarsMixer with no desk set up.
 *
 * Demo mode is on when OSC_WEBMIXER_DEMO=1 (the macOS menu bar app sets it) or
 * when a "demo-mode" file exists in the EarsMixer home folder (the Windows tray
 * creates it, because the service's environment is fixed at install time).
 *
 * It keeps its own settings and data in <home>/demo, so the real desk address,
 * connection PIN, admin password and layouts are never touched. The demo uses
 * the real web port, so the menu bar app, tray, QR code and phones connect as
 * usual, and it is advertised as "EarsMixer Demo" unless renamed in its admin.
 */

const fs = require("node:fs");
const path = require("node:path");

/**
 * Placeholder desk and OSC ports. The demo desk is inside the server and opens
 * no ports; these keep the demo's desk settings valid in its admin.
 */
const DEMO_OSC_PORT = 8013;
const DEMO_DESK_PORT = 9013;
const DEMO_FLAG = "demo-mode";

function demoRequested(home, env = process.env) {
	return env.OSC_WEBMIXER_DEMO === "1" || fs.existsSync(path.join(home, DEMO_FLAG));
}

function readJson(file) {
	try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/**
 * Point the server at demo settings. Call before loading the server modules,
 * which read the config and data folders when they are first required.
 * @param {string} home The EarsMixer home folder.
 * @param {string} realConfigDir The normal config folder, used for the web port.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ configDir: string }}
 */
function prepareDemo(home, realConfigDir, env = process.env) {
	const root = path.join(home, "demo");
	const configDir = path.join(root, "config");
	const dataDir = path.join(root, "data");
	fs.mkdirSync(configDir, { recursive: true });
	fs.mkdirSync(dataDir, { recursive: true });

	const real = readJson(path.join(realConfigDir, "global.json")) || {};
	const file = path.join(configDir, "global.json");
	const saved = readJson(file) || {};
	const webPort = Number(real.server?.port) || 80;
	const { externalDevices, ...kept } = saved;
	const config = {
		...kept,
		debug: saved.debug === true,
		// The demo's own admin can rename it; the port always follows the real server.
		server: { ...saved.server, name: saved.server?.name || "EarsMixer Demo", port: webPort },
		osc: { port: DEMO_OSC_PORT },
		desk: { type: "demo", ip: "127.0.0.1", port: DEMO_DESK_PORT },
	};
	const temporary = file + ".tmp";
	fs.writeFileSync(temporary, JSON.stringify(config, null, 2) + "\n");
	fs.renameSync(temporary, file);

	env.OSC_WEBMIXER_DEMO = "1";
	env.OSC_WEBMIXER_CONFIG_DIR = configDir;
	env.OSC_WEBMIXER_DATA_DIR = dataDir;
	// An OSC port override is meant for the real desk.
	delete env.OSC_WEBMIXER_OSC_PORT;
	return { configDir };
}

/**
 * Start the server, in demo mode when requested. Launchers call this after
 * setting the normal config and data folders.
 * @param {string} home The EarsMixer home folder.
 * @param {() => void} startServer Loads the server (require("../index.js")).
 */
async function launch(home, startServer, env = process.env) {
	if (!demoRequested(home, env)) { startServer(); return; }
	prepareDemo(home, env.OSC_WEBMIXER_CONFIG_DIR, env);
	console.log("Demo mode: using the built-in demo desk (20 channels, 8 mixes). Desk settings are unchanged.");
	startServer();
}

module.exports = { demoRequested, prepareDemo, launch, DEMO_FLAG, DEMO_OSC_PORT, DEMO_DESK_PORT };
