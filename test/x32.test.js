"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const { once } = require("node:events");
const x32 = require("../lib/desk/drivers/x32.js");
const { driverFor, listDrivers } = require("../lib/desk/drivers/index.js");
const { startMockX32, DEFAULT_LEVEL } = require("../tools/mock-x32.js");

test("the X32 fader law converts levels both ways, to the console's 1024 steps", () => {
  assert.equal(x32.faderToDb(0), -150);
  assert.equal(x32.faderToDb(1), 10);
  assert.equal(x32.faderToDb(0.75), 0);
  assert.equal(x32.faderToDb(0.5), -10);
  assert.equal(x32.faderToDb(0.25), -30);
  assert.equal(x32.faderToDb(0.0625), -60);
  assert.equal(x32.faderToDb(DEFAULT_LEVEL), -12);
  for (const db of [10, 0, -6, -10, -12, -20.5, -30]) assert.equal(x32.faderToDb(x32.dbToFader(db)), db, `${db} dB`);
  assert.equal(x32.dbToFader(-150), 0);
  assert.equal(x32.dbToFader(-90), 0);
  for (const db of [-80, -45, -15, 5]) assert.equal(Math.round(x32.dbToFader(db) * 1023), x32.dbToFader(db) * 1023);
  assert.equal(x32.fromDesk("pan", 0), -1);
  assert.equal(x32.fromDesk("pan", 0.5), 0);
  assert.equal(x32.fromDesk("on", 1), true);
  assert.equal(x32.fromDesk("on", 0.5), null);
  assert.deepEqual(x32.toDesk("on", false), { type: "i", value: 0 });
  assert.deepEqual(x32.toDesk("pan", 1), { type: "f", value: 1 });
});

test("X32 channels are the inputs, aux inputs and FX returns", () => {
  assert.equal(x32.CHANNELS, 48);
  assert.equal(x32.sourcePrefix(1), "/ch/01");
  assert.equal(x32.sourcePrefix(32), "/ch/32");
  assert.equal(x32.sourcePrefix(33), "/auxin/01");
  assert.equal(x32.sourcePrefix(48), "/fxrtn/08");
  assert.equal(x32.sourcePrefix(49), null);
  assert.equal(x32.sourceChannel("fxrtn", 2), 42);
  assert.equal(x32.sendAddress(33, 7, "pan"), "/auxin/01/mix/07/pan");
  assert.equal(driverFor({ desk: { type: "x32" } }), x32);
  assert(listDrivers().some(meta => meta.id === "x32" && meta.selectable && !meta.fields.receivePort));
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

test("the X32 driver loads the console, reads and writes sends, and follows changes made on it", { timeout: 20000 }, async () => {
  const mock = await startMockX32({ port: await freeUdpPort(), links: [4] });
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
  const driver = x32.create({ config: { desk: { type: "x32", ip: "127.0.0.1", port: mock.port }, osc: { port: await freeUdpPort() } }, events, logger: quiet });
  const find = (kind, match = () => true) => log.find(entry => entry[0] === kind && match(entry));
  try {
    driver.start();
    const [, inventory] = await waitFor(() => find("ready"), "the console's channels and buses");
    assert(mock.received.some(message => message.address === "/xremote"), "the driver asks for changes");
    assert.equal(inventory.channels.length, 48);
    assert.deepEqual(inventory.channels.slice(0, 2).map(channel => channel.name), ["Kick", "Snare Top"]);
    assert.equal(inventory.channels[32].name, "Track", "aux input 1 is channel 33");
    assert.equal(inventory.channels[33].name, "Aux In 2", "unnamed channels get the console's name");
    // Buses 7-8 are linked: one stereo mix, numbered 7.
    assert.equal(inventory.mixes.length, 15);
    assert.deepEqual(inventory.mixes.find(mix => mix.number === 7), { number: 7, name: "Vox 2 IEM", stereo: true });
    assert.equal(inventory.mixes.some(mix => mix.number === 8), false);
    assert.equal(inventory.mixes.find(mix => mix.number === 1).stereo, false);
    await waitFor(() => find("scene"), "the current scene");
    assert.deepEqual(find("scene"), ["scene", 1, "Sunday Service"]);

    // Reading sends.
    driver.requestSend(1, 1, "level"); driver.requestSend(1, 7, "pan"); driver.requestSend(33, 1, "on");
    await waitFor(() => find("send", entry => entry[3] === "on"), "send values");
    assert.deepEqual(find("send", entry => entry[3] === "level").slice(1), [1, 1, "level", -12]);
    assert.deepEqual(find("send", entry => entry[3] === "pan").slice(1), [1, 7, "pan", 0]);
    assert.deepEqual(find("send", entry => entry[3] === "on").slice(1), [33, 1, "on", true]);

    // Writing sends, with the console's types.
    driver.setSend(2, 7, "pan", -1);
    driver.setSend(33, 1, "on", false);
    driver.setSend(41, 3, "level", 0);
    await waitFor(() => mock.values.has("/fxrtn/01/mix/03/level"), "writes to reach the console");
    assert.equal(mock.values.get("/ch/02/mix/07/pan"), 0);
    assert.equal(mock.values.get("/auxin/01/mix/01/on"), 0);
    assert.equal(x32.faderToDb(mock.values.get("/fxrtn/01/mix/03/level")), 0);

    // A level the console can't hold exactly reads back as set.
    driver.setSend(5, 2, "level", -45.3);
    await waitFor(() => mock.values.has("/ch/05/mix/02/level"), "the level to reach the console");
    mock.change("/ch/05/mix/02/level", mock.values.get("/ch/05/mix/02/level"));
    assert.deepEqual((await waitFor(() => find("send", entry => entry[1] === 5), "the echoed level")).slice(1), [5, 2, "level", -45.3]);

    // Changes made on the console.
    mock.change("/ch/03/mix/02/level", 1);
    mock.change("/ch/01/mix/08/level", 0.5); // The even bus of a linked pair follows bus 7.
    mock.change("/ch/04/config/name", "Floor");
    await waitFor(() => find("name"), "a renamed channel");
    assert.deepEqual(find("send", entry => entry[1] === 3).slice(1), [3, 2, "level", 10]);
    assert.equal(find("send", entry => entry[2] === 8), undefined);
    assert.deepEqual(find("name").slice(1), ["channel", 4, "Floor"]);

    // Recalling a scene makes known sends out of date.
    mock.change("/-show/prepos/current", 2);
    await waitFor(() => find("scene", entry => entry[1] === 2), "the new scene's name");
    assert(find("sendsChanged"));
    assert.deepEqual(find("scene", entry => entry[1] === 2), ["scene", 2, "Band 1"]);

    // With Show control set to Cues, the current item is a cue, not a scene.
    mock.change("/-prefs/show_control", 0);
    await waitFor(() => find("scene", entry => entry[2] === "Cue 2"), "the cue to be named");
    mock.change("/-show/prepos/current", 3);
    await waitFor(() => find("scene", entry => entry[1] === 3), "the next cue");
    assert.deepEqual(find("scene", entry => entry[1] === 3), ["scene", 3, "Cue 3"]);
    mock.change("/-prefs/show_control", 1);

    // Linking buses changes the mixes, so everything is read again.
    log.length = 0;
    mock.change("/config/buslink/1-2", 1);
    await waitFor(() => find("ready"), "the console to be read again");
    assert(find("reset"));
    assert.equal(find("ready")[1].mixes.find(mix => mix.number === 1).stereo, true);
    assert.equal(find("ready")[1].mixes.length, 14);

    // Renaming from the dashboard, cut to the console's 12 characters.
    driver.setName("mix", 3, "Guitar wedge left");
    driver.setName("channel", 34, "Playback");
    await waitFor(() => mock.values.has("/auxin/02/config/name"), "renames to reach the console");
    assert.equal(mock.values.get("/bus/03/config/name"), "Guitar wedge");
  } finally {
    await new Promise(resolve => driver.stop(resolve));
    mock.close();
  }
});
