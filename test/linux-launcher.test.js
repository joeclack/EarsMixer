const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { productVersion } = require("../lib/product-info.js");

const launcher = path.join(__dirname, "..", "tools", "linux-launcher.cjs");

test("--version prints the product version without starting the server or creating settings", () => {
  const dataHome = fs.mkdtempSync(path.join(os.tmpdir(), "earsmixer-linux-"));
  try {
    const output = execFileSync(process.execPath, [launcher, "--version"], { encoding: "utf8", env: { ...process.env, OSC_WEBMIXER_HOME: "", XDG_DATA_HOME: dataHome } });
    assert.equal(output.trim(), productVersion());
    assert.deepEqual(fs.readdirSync(dataHome), []);
  } finally { fs.rmSync(dataHome, { recursive: true, force: true }); }
});

test("run by hand, the Linux server keeps its settings in the user's data folder", { timeout: 30000 }, async () => {
  const dataHome = fs.mkdtempSync(path.join(os.tmpdir(), "earsmixer-linux-"));
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));

  let output = "";
  const child = spawn(process.execPath, [launcher], {
    env: { ...process.env, OSC_WEBMIXER_HOME: "", XDG_DATA_HOME: dataHome, OSC_WEBMIXER_DEMO: "1", OSC_WEBMIXER_DISCOVERY: "0",
      OSC_WEBMIXER_CONFIG_DIR: "", OSC_WEBMIXER_DATA_DIR: "", OSC_WEBMIXER_WEB_PORT: String(port), OSC_WEBMIXER_OSC_PORT: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  try {
    let connection = null;
    for (const deadline = Date.now() + 15000; !connection && Date.now() < deadline;) {
      connection = await fetch(`http://127.0.0.1:${port}/api/connection`).then(response => response.json()).catch(() => null);
      if (!connection) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(connection?.name, "EarsMixer Demo", output);
    assert.ok(fs.existsSync(path.join(dataHome, "earsmixer", "demo", "config", "global.json")));
  } finally {
    child.kill("SIGTERM");
    await once(child, "exit");
    fs.rmSync(dataHome, { recursive: true, force: true });
  }
});
