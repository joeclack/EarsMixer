"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const { once } = require("node:events");
const xair = require("../lib/desk/drivers/xair.js");
const { driverFor, listDrivers } = require("../lib/desk/drivers/index.js");
const { startMockX32 } = require("../tools/mock-x32.js");

test("X Air models set the number of inputs and buses", () => {
  assert.deepEqual(xair.modelSize("XR18"), { inputs: 16, buses: 6 });
  assert.deepEqual(xair.modelSize("XR16"), { inputs: 16, buses: 4 });
  assert.deepEqual(xair.modelSize("XR12"), { inputs: 12, buses: 2 });
  assert.deepEqual(xair.modelSize("MR18"), { inputs: 16, buses: 6 });
  assert.deepEqual(xair.modelSize("mr-12"), { inputs: 12, buses: 2 });
  assert.deepEqual(xair.modelSize("Something new"), { inputs: 16, buses: 6 }, "an unknown model is treated as an XR18");
  assert.equal(driverFor({ desk: { type: "xair" } }), xair);
  const meta = listDrivers().find(entry => entry.id === "xair");
  assert(meta.selectable);
  assert.equal(meta.defaultPorts.desk, 10024);
  // Not in the documentation used, so not offered until checked on a mixer.
  assert.equal(meta.capabilities.mute, false);
  assert.equal(meta.capabilities.pan, false);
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

async function connect(model, links) {
  const mock = await startMockX32({ port: await freeUdpPort(), xair: model, links });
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
  const driver = xair.create({ config: { desk: { type: "xair", ip: "127.0.0.1", port: mock.port }, osc: { port: 0 } }, events, logger: quiet });
  driver.start();
  const find = (kind, match = () => true) => log.find(entry => entry[0] === kind && match(entry));
  const [, inventory] = await waitFor(() => find("ready"), "the mixer's channels and buses");
  const stop = () => new Promise(resolve => driver.stop(resolve)).then(() => mock.close());
  return { mock, driver, log, find, inventory, stop };
}

test("the X Air driver reads an XR18's inputs, returns and buses and its sends", { timeout: 20000 }, async () => {
  const { mock, driver, log, find, inventory, stop } = await connect("XR18", [2]);
  try {
    assert(mock.received.some(message => message.address === "/xinfo"), "the driver asks for the model");
    assert(mock.received.some(message => message.address === "/xremote"), "the driver asks for changes");
    // 16 inputs, the aux return, then 4 FX returns.
    assert.equal(inventory.channels.length, 21);
    assert.equal(inventory.channels[0].name, "Kick");
    assert.equal(inventory.channels[16].name, "Track", "the aux return is channel 17");
    assert.equal(inventory.channels[17].name, "FX Return 1");
    // 6 buses with 3-4 linked: one mix 3, and no pan on X Air yet.
    assert.deepEqual(inventory.mixes.map(mix => mix.number), [1, 2, 3, 5, 6]);
    assert.equal(inventory.mixes.find(mix => mix.number === 3).stereo, false);
    assert.equal(inventory.mixes[0].name, "Drums IEM");
    assert.equal(find("scene"), undefined, "X Air snapshots aren't followed");

    driver.requestSend(1, 1, "level"); driver.requestSend(17, 2, "level");
    driver.requestSend(1, 1, "on"); driver.requestSend(1, 1, "pan");
    await waitFor(() => log.filter(entry => entry[0] === "send").length === 2, "two send levels");
    assert.deepEqual(find("send", entry => entry[1] === 17).slice(1), [17, 2, "level", -12]);
    assert(!mock.received.some(message => /\/(on|pan)$/.test(message.address)), "mute and pan aren't asked for");

    driver.setSend(17, 2, "level", 0);
    driver.setSend(19, 6, "level", -20);
    driver.setSend(1, 1, "on", false);
    driver.setName("mix", 3, "Keys stereo wedge");
    driver.setName("channel", 18, "Reverb");
    await waitFor(() => mock.values.has("/rtn/1/config/name"), "writes to reach the mixer");
    assert.equal(mock.values.has("/rtn/aux/mix/02/level"), true);
    assert.equal(mock.values.has("/rtn/2/mix/06/level"), true, "channel 19 is FX return 2");
    assert.equal(mock.values.has("/ch/01/mix/01/on"), false);
    assert.equal(mock.values.get("/bus/3/config/name"), "Keys stereo");

    mock.change("/ch/02/mix/05/level", 1);
    mock.change("/bus/5/config/name", "Bass");
    await waitFor(() => find("name"), "a renamed bus");
    assert.deepEqual(find("send", entry => entry[1] === 2).slice(1), [2, 5, "level", 10]);
    assert.deepEqual(find("name").slice(1), ["mix", 5, "Bass"]);
  } finally { await stop(); }
});

test("an XR12 has 12 inputs and 2 buses", { timeout: 20000 }, async () => {
  const { inventory, stop } = await connect("XR12", []);
  try {
    assert.equal(inventory.channels.length, 17);
    assert.deepEqual(inventory.mixes.map(mix => mix.number), [1, 2]);
  } finally { await stop(); }
});
