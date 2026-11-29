"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { MixModel, validSendValue, clampLevel, clampPan } = require("../lib/desk/model.js");
const digico = require("../lib/desk/drivers/digico.js");
const { driverFor, listDrivers } = require("../lib/desk/drivers/index.js");
const protocol = require("../lib/server/client-protocol.js");

test("the mix model keeps the desk's channels and mixes in desk order", () => {
  const model = new MixModel();
  assert.equal(model.loaded, false);
  model.setInventory({ channels: [{ number: 2, name: "Vocal" }, { number: 1, name: "Kick" }, { number: 0, name: "Bad" }],
    mixes: [{ number: 1, name: "Drums", stereo: true }, { number: 2, name: "Bass" }] });
  assert.equal(model.loaded, true);
  assert.deepEqual(model.channelList(), [{ number: 1, name: "Kick" }, { number: 2, name: "Vocal" }]);
  assert.deepEqual(model.mixList(), [{ number: 1, name: "Drums", stereo: true }, { number: 2, name: "Bass", stereo: false }]);
  assert.equal(model.setName("channel", 1, "Kick In"), true);
  assert.equal(model.setName("channel", 1, "Kick In"), false);
  assert.equal(model.setName("mix", 9, "Missing"), false);
  assert.equal(model.channelName(1), "Kick In");
  model.reset();
  assert.equal(model.loaded, false);
  assert.deepEqual(model.channelList(), []);
});

test("send values are validated, compared and cleared in model units", () => {
  const model = new MixModel();
  assert.equal(model.setSend(1, 2, "level", -6), true);
  assert.equal(model.setSend(1, 2, "level", -6), false, "an unchanged value is not a change");
  assert.equal(model.setSend(1, 2, "pan", -0.5), true);
  assert.equal(model.setSend(1, 2, "on", false), true);
  assert.deepEqual(["level", "pan", "on"].map(parameter => model.getSend(1, 2, parameter)), [-6, -0.5, false]);
  for (const [parameter, value] of [["level", 11], ["level", -151], ["level", NaN], ["pan", 1.5], ["pan", "0"], ["on", 1], ["mute", true]]) {
    assert.equal(model.setSend(1, 2, parameter, value), false, `${parameter} ${value}`);
    assert.equal(validSendValue(parameter, value), false);
  }
  assert.equal(model.setSend(0, 2, "level", 0), false);
  model.clearSends();
  assert.equal(model.hasSend(1, 2, "level"), false);
  assert.equal(model.setScene(3, "Verse"), true);
  assert.equal(model.setScene(3, "Verse"), false);
  assert.deepEqual(model.scene, { number: 3, name: "Verse" });
  assert.equal(clampLevel(-Infinity), -150);
  assert.equal(clampLevel(12), 10);
  assert.equal(clampLevel(undefined), null);
  assert.equal(clampPan(-3), -1);
});

test("the DiGiCo driver converts pans and mutes and is the default desk", () => {
  assert.equal(digico.fromDesk("level", -12), -12);
  assert.equal(digico.fromDesk("level", -200), -150);
  assert.equal(digico.fromDesk("pan", 0), -1);
  assert.equal(digico.fromDesk("pan", 0.5), 0);
  assert.equal(digico.fromDesk("pan", 1), 1);
  assert.equal(digico.fromDesk("on", 1), true);
  assert.equal(digico.fromDesk("on", 0), false);
  assert.equal(digico.fromDesk("on", 0.5), null);
  assert.equal(digico.fromDesk("pan", "left"), null);
  for (const pan of [0, 0.25, 0.5, 1]) assert.equal(digico.toDesk("pan", digico.fromDesk("pan", pan)), pan);
  assert.equal(digico.toDesk("on", false), 0);
  assert.equal(digico.sendAddress(3, 4, "level"), "/Input_Channels/3/Aux_Send/4/send_level");
  // Settings from before 2.0 have no desk type.
  assert.equal(driverFor({ desk: { ip: "10.0.0.1", port: 9000 } }), digico);
  assert.equal(driverFor({ desk: { type: "digico" } }), digico);
  assert.throws(() => driverFor({ desk: { type: "unknown" } }), /Unknown desk type/);
  assert(listDrivers().some(meta => meta.id === "digico" && meta.capabilities.pan));
});

test("client messages keep the DiGiCo addresses and units whatever the desk", () => {
  assert.deepEqual(protocol.readSendMessage({ address: "/Input_Channels/3/Aux_Send/2/send_level", args: [-6] }),
    { channel: 3, mix: 2, parameter: "level", query: false, value: -6 });
  assert.deepEqual(protocol.readSendMessage({ address: "/Input_Channels/3/Aux_Send/2/send_pan", args: [0.75] }).value, 0.5);
  assert.deepEqual(protocol.readSendMessage({ address: "/Input_Channels/3/Aux_Send/2/send_on", args: [0] }).value, false);
  assert.deepEqual(protocol.readSendMessage({ address: "/Input_Channels/3/Aux_Send/2/send_on/?", args: [] }),
    { channel: 3, mix: 2, parameter: "on", query: true });
  for (const message of [
    { address: "/Input_Channels/3/Aux_Send/2/send_level", args: [11] },
    { address: "/Input_Channels/3/Aux_Send/2/send_level", args: [] },
    { address: "/Input_Channels/3/Aux_Send/2/send_pan", args: [-0.1] },
    { address: "/Input_Channels/3/Aux_Send/2/send_on", args: [2] },
    { address: "/Input_Channels/3/Aux_Send/2/send_on/?", args: [1] },
    { address: "/Console/Session/!", args: [] },
    { address: 5, args: [] },
    null,
  ]) assert.equal(protocol.readSendMessage(message), null, JSON.stringify(message));
  assert.deepEqual(protocol.sendMessage(3, 2, "pan", 0), { address: "/Input_Channels/3/Aux_Send/2/send_pan", args: [0.5] });
  assert.deepEqual(protocol.sendMessage(3, 2, "on", true), { address: "/Input_Channels/3/Aux_Send/2/send_on", args: [1] });
  assert.deepEqual(protocol.nameMessage("mix", 4, "Drums"), { address: "/Aux_Outputs/4/Buss_Trim/name", args: ["Drums"] });
  assert.deepEqual(protocol.nameMessage("channel", 1, "Kick"), { address: "/Input_Channels/1/Channel_Input/name", args: ["Kick"] });
  assert.deepEqual(protocol.sceneMessage("Verse"), { address: "/SnapshotName", args: ["Verse"] });
  assert.deepEqual(protocol.reloadMessage(), { address: "/MixReload", args: [] });
});
