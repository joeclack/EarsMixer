"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const sq = require("../lib/desk/drivers/sq.js");
const { driverFor, listDrivers } = require("../lib/desk/drivers/index.js");
const { startMockSq } = require("../tools/mock-sq.js");

const hex = buffer => [...buffer].map(byte => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");
const msbLsb = number => [number >> 7, number & 0x7F].map(byte => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");

test("SQ parameter numbers match the protocol's tables and examples", () => {
  // Level, pan and assign examples from the SQ MIDI Protocol, Issue 5.
  assert.equal(msbLsb(sq.parameterNumber(1, 1, "level")), "40 44");
  assert.equal(msbLsb(sq.parameterNumber(40, 5, "level")), "44 1C");
  assert.equal(msbLsb(sq.parameterNumber(48, 12, "level")), "45 03");
  assert.equal(msbLsb(sq.parameterNumber(50, 3, "level")), "46 22", "channel 50 is FX return 2");
  assert.equal(msbLsb(sq.parameterNumber(24, 5, "pan")), "52 5C");
  assert.equal(msbLsb(sq.parameterNumber(37, 8, "pan")), "53 7B");
  assert.equal(msbLsb(sq.parameterNumber(49, 7, "on")), "66 1A", "FX1Rtn to Aux 7 assign");
  assert.equal(sq.parameterNumber(1, 13, "level"), null);
  assert.equal(sq.parameterNumber(57, 1, "level"), null);
  assert.deepEqual(sq.sendOf(sq.parameterNumber(36, 9, "pan")), { channel: 36, aux: 9, parameter: "pan", kind: "input" });
  assert.deepEqual(sq.sendOf(sq.parameterNumber(56, 12, "on")), { channel: 56, aux: 12, parameter: "on", kind: "fx" });
  assert.equal(sq.sendOf(0x40 << 7), null, "input to LR isn't a musician's send");
  // Whole messages, as in the protocol's examples.
  assert.equal(hex(sq.nrpnSet(0, sq.parameterNumber(40, 5, "level"), sq.dbToValue(-20))), "B0 63 44 B0 62 1C B0 06 64 B0 26 16");
  assert.equal(hex(sq.nrpnSet(3, sq.parameterNumber(40, 5, "level"), sq.dbToValue(-12))), "B3 63 44 B3 62 1C B3 06 6B B3 26 4B");
  assert.equal(hex(sq.nrpnSet(0, sq.parameterNumber(24, 5, "pan"), sq.panToValue(0))), "B0 63 52 B0 62 5C B0 06 3F B0 26 7F");
  assert.equal(hex(sq.nrpnGet(0, sq.parameterNumber(30, 5, "pan"))), "B0 63 53 B0 62 24 B0 60 7F");
});

test("SQ levels and pans convert to and from the linear taper", () => {
  // From the protocol's "Example Linear Taper Level Values", as VC and VF bytes.
  const v = (coarse, fine) => coarse << 7 | fine;
  for (const [db, value] of [[10, v(0x7F, 0x7F)], [0, v(0x76, 0x5C)], [-10, v(0x6D, 0x39)], [-20, v(0x64, 0x16)], [-40, v(0x51, 0x4F)], [-60, v(0x3F, 0x09)], [-89, v(0x24, 0x16)]]) {
    assert(Math.abs(sq.dbToValue(db) - value) <= 1, `${db} dB`);
    assert.equal(sq.valueToDb(value), db, `${db} dB back`);
  }
  assert.equal(sq.dbToValue(-150), 0);
  assert.equal(sq.valueToDb(0), -150);
  assert.equal(sq.valueToPan(0), -1);
  assert.equal(sq.valueToPan(v(0x3F, 0x7F)), 0);
  assert.equal(sq.valueToPan(v(0x7F, 0x7F)), 1);
  assert.equal(sq.panToValue(-1), 0);
  assert.equal(sq.panToValue(1), v(0x7F, 0x7F));
  const meta = listDrivers().find(entry => entry.id === "sq");
  assert(meta.selectable && meta.fields.midiChannel);
  assert.equal(meta.capabilities.names, false);
  assert.equal(driverFor({ desk: { type: "sq" } }), sq);
});

test("the MIDI reader handles running status, split packets, other channels and SysEx", () => {
  const values = [], scenes = [];
  const read = sq.createMidiReader(2, { onNrpn: (number, value) => values.push([number, value]), onScene: scene => scenes.push(scene) });
  // Running status: one B2, then controller/value pairs; split mid-message.
  read(Buffer.from([0xF0, 0x00, 0x00, 0x1A, 0xF7, 0xB2, 0x63, 0x44, 0x62]));
  read(Buffer.from([0x1C, 0x06, 0x64, 0xFE, 0x26, 0x16]));
  read(Buffer.from([0xB0, 0x63, 0x40, 0xB0, 0x62, 0x44, 0xB0, 0x06, 0x00, 0xB0, 0x26, 0x01])); // channel 1, ignored
  read(Buffer.from([0xB2, 0x00, 0x01, 0xC2, 0x1B]));
  assert.deepEqual(values, [[0x44 << 7 | 0x1C, 0x64 << 7 | 0x16]]);
  assert.deepEqual(scenes, [156], "bank 2, program 1B is scene 156");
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

test("the SQ driver connects over TCP, reads and writes sends and follows the desk", { timeout: 20000 }, async () => {
  const mock = await startMockSq({ port: await freePort(), channel: 3 });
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
  const driver = sq.create({ config: { desk: { type: "sq", ip: "127.0.0.1", port: mock.port, midiChannel: 3 } }, events, logger: quiet });
  const find = (kind, match = () => true) => log.find(entry => entry[0] === kind && match(entry));
  try {
    driver.start();
    const [, inventory] = await waitFor(() => find("ready"), "the SQ to answer");
    assert.equal(inventory.channels.length, 56);
    assert.deepEqual([inventory.channels[0].name, inventory.channels[48].name], ["Ip 1", "FX 1 Rtn"]);
    assert.equal(inventory.mixes.length, 12);
    assert.equal(inventory.mixes.every(mix => !mix.stereo), true);

    log.length = 0;
    driver.requestSend(5, 2, "level"); driver.requestSend(5, 2, "pan"); driver.requestSend(50, 12, "on");
    await waitFor(() => log.filter(entry => entry[0] === "send").length === 3, "three send values");
    assert.deepEqual(find("send", entry => entry[3] === "level").slice(1), [5, 2, "level", -12]);
    assert.deepEqual(find("send", entry => entry[3] === "pan").slice(1), [5, 2, "pan", 0]);
    assert.deepEqual(find("send", entry => entry[3] === "on").slice(1), [50, 12, "on", true]);

    driver.setSend(1, 1, "level", -6.5);
    driver.setSend(2, 3, "pan", -1);
    driver.setSend(49, 4, "on", false);
    await waitFor(() => mock.values.has(sq.parameterNumber(49, 4, "on")), "writes to reach the SQ");
    assert.equal(sq.valueToDb(mock.values.get(sq.parameterNumber(1, 1, "level"))), -6.5);
    assert.equal(mock.values.get(sq.parameterNumber(2, 3, "pan")), 0);
    assert.equal(mock.values.get(sq.parameterNumber(49, 4, "on")), 0);

    // Changes made on the desk.
    log.length = 0;
    mock.change(sq.parameterNumber(7, 6, "level"), sq.dbToValue(3));
    mock.change(sq.parameterNumber(7, 6, "on"), 0);
    await waitFor(() => log.filter(entry => entry[0] === "send").length === 2, "the desk's changes");
    assert.deepEqual(log.map(entry => entry.slice(1)), [[7, 6, "level", 3], [7, 6, "on", false]]);

    // A scene recall makes known sends out of date.
    mock.recallScene(12);
    await waitFor(() => find("scene"), "the scene recall");
    assert(find("sendsChanged"));
    assert.deepEqual(find("scene"), ["scene", 12, "Scene 12"]);

    // Losing the desk resets and reconnects.
    log.length = 0;
    mock.close();
    await waitFor(() => find("reset"), "the lost connection");
  } finally {
    await new Promise(resolve => driver.stop(resolve));
    mock.close();
  }
});
