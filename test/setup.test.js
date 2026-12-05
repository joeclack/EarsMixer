"use strict";
// First-time setup: a new install opens it, finishing it is saved, and installs
// from before setup existed never see it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { once } = require("node:events");

async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startServer(home, webPort) {
  const child = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], {
    env: { ...process.env, OSC_WEBMIXER_CONFIG_DIR: path.join(home, "config"), OSC_WEBMIXER_DATA_DIR: path.join(home, "data"),
      OSC_WEBMIXER_WEB_PORT: String(webPort), OSC_WEBMIXER_OSC_PORT: String(await freePort()), OSC_WEBMIXER_DISCOVERY: "0",
      OSC_WEBMIXER_BIND_ADDRESS: "127.0.0.1", OSC_WEBMIXER_DEMO: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try { await status(webPort); return child; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  child.kill("SIGTERM");
  throw new Error("The server did not start.\n" + output.slice(-2000));
}
async function stop(child) { child.kill("SIGTERM"); await once(child, "exit"); }
async function status(port) {
  const response = await fetch(`http://127.0.0.1:${port}/api/admin/status`);
  if (!response.ok) throw new Error("status " + response.status);
  return response.json();
}
const savedConfig = home => JSON.parse(fs.readFileSync(path.join(home, "config", "global.json"), "utf8"));

test("a new install opens setup until it is finished, and stays finished after a restart", { timeout: 60000 }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "earsmixer-setup-"));
  const port = await freePort();
  let child = await startServer(home, port);
  try {
    assert.equal((await status(port)).setupPending, true);
    const complete = await fetch(`http://127.0.0.1:${port}/api/admin/setup/complete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(complete.status, 200);
    assert.equal((await status(port)).setupPending, false);
    assert.equal("setupPending" in savedConfig(home), false);
  } finally { await stop(child); }
  child = await startServer(home, port);
  try { assert.equal((await status(port)).setupPending, false); } finally { await stop(child); }
});

test("settings saved during setup keep it open until it is finished", { timeout: 60000 }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "earsmixer-setup-"));
  const port = await freePort();
  let child = await startServer(home, port);
  try {
    const body = new URLSearchParams({ server_port: String(port), osc_port: "8000", desk_type: "digico", desk_ip: "10.0.0.5", desk_port: "9000" });
    const saved = await fetch(`http://127.0.0.1:${port}/admin`, { method: "POST", body });
    assert.equal(saved.status, 200);
    assert.equal(savedConfig(home).desk.ip, "10.0.0.5");
    assert.equal(savedConfig(home).setupPending, true);
  } finally { await stop(child); }
  child = await startServer(home, port);
  try { assert.equal((await status(port)).setupPending, true); } finally { await stop(child); }
});

test("an install from before setup existed never sees it", { timeout: 60000 }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "earsmixer-setup-"));
  const port = await freePort();
  fs.mkdirSync(path.join(home, "config"));
  fs.writeFileSync(path.join(home, "config", "global.json"), JSON.stringify({ server: { port }, osc: { port: 8000 }, desk: { ip: "10.0.0.5", port: 9000 } }));
  const child = await startServer(home, port);
  try { assert.equal((await status(port)).setupPending, false); } finally { await stop(child); }
});
