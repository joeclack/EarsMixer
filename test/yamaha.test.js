"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const yamaha = require("../lib/desk/drivers/yamaha.js");
const { driverFor, listDrivers } = require("../lib/desk/drivers/index.js");
const { startMockYamaha } = require("../tools/mock-yamaha.js");

test("Yamaha models, layouts and values", () => {
  assert.equal(yamaha.familyOf("TF5"), "TF");
  assert.equal(yamaha.familyOf("TF-RACK"), "TF");
  assert.equal(yamaha.familyOf("DM3 Standard"), "DM3");
  assert.equal(yamaha.familyOf("CL5"), "CL5");
  assert.equal(yamaha.familyOf("QL1"), "QL1");
  assert.equal(yamaha.familyOf("CL"), "CL1", "an unknown CL is taken as the smallest");
  assert.equal(yamaha.familyOf("Something"), "TF");
  const tf = yamaha.channelLayout("TF");
  assert.equal(tf.length, 48);
  assert.deepEqual(tf[40], { number: 41, type: "StInCh", index: 0, defaultName: "StIn 1" });
  assert.deepEqual(tf[47], { number: 48, type: "FxRtnCh", index: 3, defaultName: "FxRtn 4" });
  assert.equal(yamaha.channelLayout("DM3").length, 22);
  assert.equal(yamaha.channelLayout("CL5").length, 88);
  assert.equal(yamaha.channelLayout("CL1").length, 64);
  assert.equal(yamaha.channelLayout("QL1").length, 48);
  assert.equal(yamaha.FAMILIES.QL5.mixes, 16, "QL consoles have 16 mix buses");
  assert.equal(yamaha.FAMILIES.CL5.nameLength, 8);
  assert.equal(yamaha.fromDesk("level", 1000), 10);
  assert.equal(yamaha.fromDesk("level", -1250), -12.5);
  assert.equal(yamaha.fromDesk("level", -32768), -150);
  assert.equal(yamaha.fromDesk("level", -13800), -150);
  assert.equal(yamaha.toDesk("level", -150), -32768);
  assert.equal(yamaha.toDesk("level", -6.25), -625);
  assert.equal(yamaha.fromDesk("pan", -63), -1);
  assert.equal(yamaha.toDesk("pan", 0.5), 32);
  assert.equal(yamaha.fromDesk("on", 0), false);
  assert.deepEqual(yamaha.words('OK get MIXER:Current/InCh/Label/Name 0 0 "Lead vox"'), ["OK", "get", "MIXER:Current/InCh/Label/Name", "0", "0", "Lead vox"]);
  assert.equal(driverFor({ desk: { type: "yamaha" } }), yamaha);
  assert(listDrivers().some(meta => meta.id === "yamaha" && meta.selectable && meta.defaultPorts.desk === 49280));
});

async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitFor(check, description, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for " + description);
}

test("the Yamaha driver reads the model, names, sends and changes made on the console", { timeout: 20000 }, async () => {
  const mock = await startMockYamaha({ port: await freePort(), model: "TF5" });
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
  const driver = yamaha.create({ config: { desk: { type: "yamaha", ip: "127.0.0.1", port: mock.port } }, events, logger: quiet });
  const find = (kind, match = () => true) => log.find(entry => entry[0] === kind && match(entry));
  const all = (kind, match = () => true) => log.filter(entry => entry[0] === kind && match(entry));
  try {
    driver.start();
    const [, inventory] = await waitFor(() => find("ready"), "the console's model");
    assert.equal(inventory.channels.length, 48);
    assert.equal(inventory.mixes.length, 20);
    // Names arrive after ready: 48 channels and 20 mixes.
    await waitFor(() => all("name").length === 68, "every name");
    assert.deepEqual(find("name", entry => entry[1] === "channel" && entry[2] === 1).slice(1), ["channel", 1, "Kick"]);
    assert.deepEqual(find("name", entry => entry[1] === "channel" && entry[2] === 42).slice(1), ["channel", 42, "Rt1R"]);
    assert.deepEqual(find("name", entry => entry[1] === "mix" && entry[2] === 2).slice(1), ["mix", 2, "Bass IEM"]);
    assert.deepEqual(find("scene"), ["scene", 1, "A01"]);
    await waitFor(() => find("scene", entry => entry[2] === "Sunday Service"), "the scene's name");

    log.length = 0;
    driver.requestSend(3, 2, "level"); driver.requestSend(41, 20, "pan"); driver.requestSend(48, 1, "on");
    await waitFor(() => all("send").length === 3, "three sends");
    assert.deepEqual(find("send", entry => entry[3] === "level").slice(1), [3, 2, "level", -12]);
    assert.deepEqual(find("send", entry => entry[3] === "pan").slice(1), [41, 20, "pan", 0]);
    assert.deepEqual(find("send", entry => entry[3] === "on").slice(1), [48, 1, "on", true]);
    assert(mock.received.includes("get MIXER:Current/StInCh/ToMix/Pan 0 19"), "channel 41 is stereo input side 1, mix 20 is index 19");

    driver.setSend(1, 1, "level", -6.5);
    driver.setSend(2, 4, "pan", -1);
    driver.setSend(45, 6, "on", false);
    driver.setName("mix", 3, 'Keys "IEM"');
    await waitFor(() => mock.values.has("MIXER:Current/Mix/Label/Name 2 0"), "writes to reach the console");
    assert.equal(mock.values.get("MIXER:Current/InCh/ToMix/Level 0 0"), -650);
    assert.equal(mock.values.get("MIXER:Current/InCh/ToMix/Pan 1 3"), -63);
    assert.equal(mock.values.get("MIXER:Current/FxRtnCh/ToMix/On 0 5"), 0);
    assert.equal(mock.values.get("MIXER:Current/Mix/Label/Name 2 0"), "Keys 'IEM'");

    // Changes made on the console.
    log.length = 0;
    mock.change("MIXER:Current/InCh/ToMix/Level", 6, 9, 500);
    mock.change("MIXER:Current/InCh/Label/Name", 6, 0, "Gtr");
    await waitFor(() => find("name"), "the console's changes");
    assert.deepEqual(find("send").slice(1), [7, 10, "level", 5]);
    assert.deepEqual(find("name").slice(1), ["channel", 7, "Gtr"]);

    // A scene recall makes known sends out of date.
    mock.recallScene(3);
    await waitFor(() => find("scene", entry => entry[1] === 3 && entry[2] === "Support"), "the recalled scene");
    assert(find("sendsChanged"));

    // Losing the console resets and reconnects.
    log.length = 0;
    mock.close();
    await waitFor(() => find("reset"), "the lost connection");
  } finally {
    await new Promise(resolve => driver.stop(resolve));
    mock.close();
  }
});

test("a DM3 has 16 inputs, 2 stereo inputs, 4 FX returns and 6 mixes", { timeout: 20000 }, async () => {
  const mock = await startMockYamaha({ port: await freePort(), model: "DM3" });
  let inventory = null;
  const noop = () => {};
  const driver = yamaha.create({ config: { desk: { ip: "127.0.0.1", port: mock.port } },
    events: { ready: value => { inventory = value; }, send: noop, name: noop, scene: noop, sendsChanged: noop, reset: noop },
    logger: { info: noop, warn: noop, error: noop, debug: noop } });
  try {
    driver.start();
    await waitFor(() => inventory, "the DM3");
    assert.equal(inventory.channels.length, 22);
    assert.equal(inventory.mixes.length, 6);
  } finally {
    await new Promise(resolve => driver.stop(resolve));
    mock.close();
  }
});
