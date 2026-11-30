"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const soundcraft = require("../lib/desk/drivers/soundcraft.js");
const { driverFor } = require("../lib/desk/drivers/index.js");
const { startMockSoundcraft } = require("../tools/mock-soundcraft.js");

test("Soundcraft fader law, values and layouts", () => {
  assert.equal(soundcraft.faderToDb(0), -150);
  assert.equal(soundcraft.faderToDb(1), 10);
  for (const db of [10, 0, -6, -12, -20, -40]) assert.equal(soundcraft.faderToDb(soundcraft.dbToFader(db)), db, `${db} dB`);
  assert.equal(soundcraft.dbToFader(-150), 0);
  assert(Math.abs(soundcraft.faderToDb(0.7647) - 0) < 0.2, "0 dB sits about three quarters up, as on the mixer");
  assert.equal(soundcraft.fromDesk("on", 1), false, "the mixer stores mute");
  assert.equal(soundcraft.toDesk("on", false), 1);
  assert.equal(soundcraft.fromDesk("pan", 0), -1);
  assert.equal(soundcraft.toDesk("pan", 0), 0.5);
  assert.equal(soundcraft.channelLayout("ui24").length, 32);
  assert.equal(soundcraft.channelLayout("ui12").length, 16);
  assert.deepEqual(soundcraft.channelLayout("ui16")[12], { number: 13, type: "l", index: 0, defaultName: "LINE IN L" });
  assert.equal(driverFor({ desk: { type: "soundcraft" } }), soundcraft);
});

async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitFor(check, description, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for " + description);
}

test("the Soundcraft driver takes the mixer's state, reads and writes sends and follows changes", { timeout: 20000 }, async () => {
  const mock = await startMockSoundcraft({ port: await freePort(), model: "ui24", linked: [3] });
  const log = [];
  const events = {
    ready: inventory => log.push(["ready", inventory]),
    send: (...args) => log.push(["send", ...args]),
    name: (...args) => log.push(["name", ...args]),
    scene: (...args) => log.push(["scene", ...args]),
    sendsChanged: () => log.push(["sendsChanged"]),
    reset: () => log.push(["reset"]),
  };
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const driver = soundcraft.create({ config: { desk: { type: "soundcraft", ip: "127.0.0.1", port: mock.port } }, events, logger: quiet });
  const find = (kind, match = () => true) => log.find(entry => entry[0] === kind && match(entry));
  const all = (kind, match = () => true) => log.filter(entry => entry[0] === kind && match(entry));
  try {
    driver.start();
    const [, inventory] = await waitFor(() => find("ready"), "the mixer's state");
    assert.equal(inventory.channels.length, 32);
    assert.deepEqual([inventory.channels[0].name, inventory.channels[24].name], ["Kick", "LINE IN L"]);
    // AUX 3-4 are linked: one stereo mix 3, no mix 4.
    assert.deepEqual(inventory.mixes.map(mix => mix.number), [1, 2, 3, 5, 6, 7, 8, 9, 10]);
    assert.equal(inventory.mixes.find(mix => mix.number === 3).stereo, true);
    assert.deepEqual(find("scene").slice(1), ["Sunday Service", "Sunday Service"]);

    log.length = 0;
    driver.requestSend(1, 3, "level"); driver.requestSend(26, 3, "pan"); driver.requestSend(29, 1, "on");
    await waitFor(() => all("send").length === 3, "three sends");
    assert.deepEqual(find("send", entry => entry[3] === "level").slice(1), [1, 3, "level", -10]);
    assert.deepEqual(find("send", entry => entry[3] === "pan").slice(1), [26, 3, "pan", 0]);
    assert.deepEqual(find("send", entry => entry[3] === "on").slice(1), [29, 1, "on", true]);

    driver.setSend(2, 3, "level", -6);
    driver.setSend(2, 3, "pan", -1);
    driver.setSend(5, 1, "on", false);
    driver.setName("mix", 5, "Keys IEM");
    await waitFor(() => mock.state.get("a.4.name") === "Keys IEM", "writes to reach the mixer");
    // A linked pair gets the change on both AUX buses.
    assert.equal(soundcraft.faderToDb(mock.state.get("i.1.aux.2.value")), -6);
    assert.equal(soundcraft.faderToDb(mock.state.get("i.1.aux.3.value")), -6);
    assert.equal(mock.state.get("i.1.aux.3.pan"), 0);
    assert.equal(mock.state.get("i.4.aux.0.mute"), 1);

    // Changes made on the mixer.
    log.length = 0;
    mock.change("i.6.aux.4.value", 1);
    mock.change("i.6.aux.3.value", 0.2); // the second AUX of a linked pair follows the first
    mock.change("f.1.name", "Reverb");
    await waitFor(() => find("name"), "the mixer's changes");
    assert.deepEqual(all("send").map(entry => entry.slice(1)), [[7, 5, "level", 10]]);
    assert.deepEqual(find("name").slice(1), ["channel", 30, "Reverb"]);

    // Linking AUX 1-2 changes the mixes.
    log.length = 0;
    mock.change("a.0.stereoIndex", 0);
    mock.change("a.1.stereoIndex", 1);
    await waitFor(() => find("ready", entry => entry[1].mixes[0].stereo), "the mixes to change");
    assert(find("reset"));
  } finally {
    await new Promise(resolve => driver.stop(resolve));
    mock.close();
  }
});
