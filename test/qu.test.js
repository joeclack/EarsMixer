"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const qu = require("../lib/desk/drivers/qu.js");
const { driverFor } = require("../lib/desk/drivers/index.js");
const { startMockQu } = require("../tools/mock-qu.js");

const hex = buffer => [...buffer].map(byte => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");

test("Qu values and messages follow the protocol's tables", () => {
  // The "Fader / Send Level" table.
  for (const [db, va] of [[10, 0x7F], [0, 0x62], [-10, 0x3F], [-30, 0x1F], [-45, 0x0C]]) {
    assert.equal(qu.dbToValue(db), va, `${db} dB`);
    assert.equal(qu.valueToDb(va), db, `${db} dB back`);
  }
  assert.equal(qu.valueToDb(0), -150);
  assert.equal(qu.dbToValue(-150), 0);
  assert.equal(qu.valueToDb(0x58) > -5 && qu.valueToDb(0x58) < 0, true, "between rows is in between");
  assert.equal(qu.valueToPan(0x00), -1);
  assert.equal(qu.valueToPan(0x25), 0);
  assert.equal(qu.valueToPan(0x4A), 1);
  assert.equal(qu.panToValue(0), 0x25);
  // Input 1 to Mix 3 at 0 dB, MIDI channel 1: B0 63 20 B0 62 20 B0 06 62 B0 26 02.
  assert.equal(hex(qu.nrpn(0, 0x20, qu.PARAMETER_IDS.level, qu.dbToValue(0), 2)), "B0 63 20 B0 62 20 B0 06 62 B0 26 02");
  assert.equal(hex(qu.sysex(0x7F, 0x10, 0x00)), "F0 00 00 1A 50 11 01 00 7F 10 00 F7");
  const layout = qu.channelLayout(16);
  assert.equal(layout.length, 23);
  assert.deepEqual([layout[0].ch, layout[16].ch, layout[19].ch], [0x20, 0x40, 0x08]);
  assert.equal(driverFor({ desk: { type: "qu" } }), qu);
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

test("the Qu driver loads the system state, names and sends, and follows the desk", { timeout: 20000 }, async () => {
  const mock = await startMockQu({ port: await freePort(), model: 2, channel: 4 });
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
  const driver = qu.create({ config: { desk: { type: "qu", ip: "127.0.0.1", port: mock.port } }, events, logger: quiet });
  const find = (kind, match = () => true) => log.find(entry => entry[0] === kind && match(entry));
  const all = (kind, match = () => true) => log.filter(entry => entry[0] === kind && match(entry));
  try {
    driver.start();
    const [, inventory] = await waitFor(() => find("ready"), "the Qu's state");
    // A Qu-24: 24 inputs, 3 stereo channels and 4 FX returns.
    assert.equal(inventory.channels.length, 31);
    assert.deepEqual(inventory.mixes.map(mix => mix.stereo), [false, false, false, false, true, true, true]);
    await waitFor(() => all("name").length === 38, "every name");
    assert.deepEqual(find("name", entry => entry[1] === "channel" && entry[2] === 2).slice(1), ["channel", 2, "Snare"]);
    assert.deepEqual(find("name", entry => entry[1] === "channel" && entry[2] === 25).slice(1), ["channel", 25, "ST1"], "an unnamed channel gets its default");
    assert.deepEqual(find("name", entry => entry[1] === "mix" && entry[2] === 1).slice(1), ["mix", 1, "Drums"]);

    // Requests are answered from the state the Qu pushed.
    log.length = 0;
    driver.requestSend(1, 1, "level"); driver.requestSend(31, 7, "pan"); driver.requestSend(25, 2, "on");
    await waitFor(() => all("send").length === 3, "three sends");
    assert.deepEqual(find("send", entry => entry[3] === "level").slice(1), [1, 1, "level", -10]);
    assert.deepEqual(find("send", entry => entry[3] === "pan").slice(1), [31, 7, "pan", 0]);
    assert.deepEqual(find("send", entry => entry[3] === "on").slice(1), [25, 2, "on", true]);

    driver.setSend(1, 2, "level", 0);
    driver.setSend(2, 5, "pan", -1);
    driver.setSend(28, 3, "on", false);
    driver.setSend(3, 1, "pan", 1); // Mix 1 is mono: no pan
    driver.setName("mix", 2, "Wedges 2");
    await waitFor(() => mock.names.get(0x61) === "Wedges", "writes to reach the Qu");
    assert.equal(mock.values.get(`${0x20} ${0x20} 1`), 0x62);
    assert.equal(mock.values.get(`${0x21} ${0x16} 4`), 0);
    assert.equal(mock.values.get(`${0x08} ${0x55} 2`), 0);
    assert(!mock.received.some(message => message.ch === 0x22 && message.id === 0x16), "no pan on a mono mix");

    // Changes made on the desk.
    log.length = 0;
    mock.change(0x23, 0x20, 5, 0x7F);
    await waitFor(() => find("send"), "the desk's change");
    assert.deepEqual(find("send").slice(1), [4, 6, "level", 10]);

    // A scene recall asks for the state again, then reports sends as changed.
    mock.recallScene(9);
    await waitFor(() => find("sendsChanged"), "the refreshed state");
    assert.deepEqual(find("scene"), ["scene", 9, "Scene 9"]);

    log.length = 0;
    mock.close();
    await waitFor(() => find("reset"), "the lost connection");
  } finally {
    await new Promise(resolve => driver.stop(resolve));
    mock.close();
  }
});
