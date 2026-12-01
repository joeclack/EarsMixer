"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const { once } = require("node:events");
const wing = require("../lib/desk/drivers/wing.js");
const { driverFor } = require("../lib/desk/drivers/index.js");
const { startMockWing } = require("../tools/mock-wing.js");

test("WING addresses and values", () => {
  assert.equal(wing.channelPrefix(1), "/ch/1");
  assert.equal(wing.channelPrefix(40), "/ch/40");
  assert.equal(wing.channelPrefix(41), "/aux/1");
  assert.equal(wing.channelPrefix(49), null);
  assert.equal(wing.sendAddress(41, 16, "level"), "/aux/1/send/16/lvl");
  assert.equal(wing.fromDesk("level", -144), -150);
  assert.equal(wing.fromDesk("level", -6.04), -6);
  assert.equal(wing.fromDesk("pan", -100), -1);
  assert.equal(wing.fromDesk("on", 0), false);
  assert.deepEqual(wing.toDesk("level", -150), { type: "f", value: -144 });
  assert.deepEqual(wing.toDesk("pan", 0.5), { type: "f", value: 50 });
  assert.equal(wing.valueOf({ args: ["-6.0", 0.6, -6] }), -6, "the value is the last of a ',sff' reply");
  assert.equal(driverFor({ desk: { type: "wing" } }), wing);
});

async function freeUdpPort() {
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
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

test("the WING driver loads names and bus modes, reads and writes sends and follows the console", { timeout: 20000 }, async () => {
  const mock = await startMockWing({ port: await freeUdpPort(), stereoBuses: [7, 8] });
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
  const driver = wing.create({ config: { desk: { type: "wing", ip: "127.0.0.1", port: mock.port } }, events, logger: quiet });
  const find = (kind, match = () => true) => log.find(entry => entry[0] === kind && match(entry));
  const all = (kind, match = () => true) => log.filter(entry => entry[0] === kind && match(entry));
  try {
    driver.start();
    const [, inventory] = await waitFor(() => find("ready"), "the WING's channels and buses");
    assert(mock.received.some(message => message.address === "/*S"), "the driver subscribes to changes");
    assert.equal(inventory.channels.length, 48);
    assert.deepEqual([inventory.channels[0].name, inventory.channels[40].name, inventory.channels[41].name], ["Kick", "Track", "AUX 2"]);
    assert.equal(inventory.mixes.length, 16);
    assert.deepEqual(inventory.mixes.filter(mix => mix.stereo).map(mix => mix.number), [7, 8]);
    await waitFor(() => find("scene", entry => entry[2] === "Sunday Service"), "the scene");

    log.length = 0;
    driver.requestSend(1, 7, "level"); driver.requestSend(41, 7, "pan"); driver.requestSend(2, 1, "on");
    await waitFor(() => all("send").length === 3, "three sends");
    assert.deepEqual(find("send", entry => entry[3] === "level").slice(1), [1, 7, "level", -10]);
    assert.deepEqual(find("send", entry => entry[3] === "pan").slice(1), [41, 7, "pan", 0]);
    assert.deepEqual(find("send", entry => entry[3] === "on").slice(1), [2, 1, "on", true]);

    driver.setSend(3, 2, "level", -150);
    driver.setSend(42, 8, "pan", -1);
    driver.setSend(4, 5, "on", false);
    driver.setName("mix", 3, "Guitar wedge left and right");
    await waitFor(() => mock.values.has("/bus/3/name"), "writes to reach the WING");
    assert.equal(mock.values.get("/ch/3/send/2/lvl"), -144);
    assert.equal(mock.values.get("/aux/2/send/8/pan"), -100);
    assert.equal(mock.values.get("/ch/4/send/5/on"), 0);
    assert.equal(mock.values.get("/bus/3/name"), "Guitar wedge lef");

    // Changes made on the console.
    log.length = 0;
    mock.change("/ch/9/send/4/lvl", 10);
    mock.change("/aux/3/name", "Click");
    await waitFor(() => find("name"), "the console's changes");
    assert.deepEqual(find("send").slice(1), [9, 4, "level", 10]);
    assert.deepEqual(find("name").slice(1), ["channel", 43, "Click"]);

    // A scene recall makes known sends out of date.
    mock.change("/$ctl/lib/$actidx", 2);
    await waitFor(() => find("sendsChanged"), "the scene recall");
    await waitFor(() => find("scene", entry => entry[2] === "Sunday Service"), "the scene name from its path");
    // 0 means no scene is loaded.
    mock.change("/$ctl/lib/$actidx", 0);
    await waitFor(() => find("scene", entry => entry[1] === null), "no scene");

    // Switching a bus to stereo reads the console again.
    log.length = 0;
    mock.change("/bus/1/busmono", 0);
    await waitFor(() => find("ready"), "the console to be read again");
    assert(find("reset"));
    assert.equal(find("ready")[1].mixes[0].stereo, true);
  } finally {
    await new Promise(resolve => driver.stop(resolve));
    mock.close();
  }
});
