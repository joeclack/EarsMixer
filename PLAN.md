# EarsMixer server plan

EarsMixer lets musicians adjust their own AUX mixes on supported desks while engineers manage the desk connection and shared settings.

## Existing capabilities

- [x] Bridge DiGiCo SD Series and Quantum consoles to the browser mixer and mobile app.
- [x] Provide an admin dashboard, discovery, QR connection and shared templates.
- [x] Provide Windows and macOS installers and a mock desk for development.
- [x] Provide a Linux package (systemd service) and a Docker image, for x64 and arm64.
- [ ] **Linux on real hardware.** Install the package and run the Docker image on a physical Linux computer with a desk. Check that phones on Wi-Fi find the server, and the service after a power cycle.

## Release checks

Use this checklist for the release under review. Record the versions, hardware or mock, and clients exercised.

- [ ] Connect a supported desk and verify channel discovery, AUX routing, level and pan. Confirm that changes target the intended send.
- [ ] Check musician PIN and admin session boundaries, reconnect and behaviour when the desk goes offline.
- [ ] Verify browser and mobile compatibility, discovery, QR and manual connection, and shared templates where affected.
- [ ] Check fresh installs and upgrades on affected operating systems. Confirm settings and data survive and release metadata matches the artifacts.

**Ready when** the affected release checks have evidence, including any cases that require a real desk or installer.

## 2.0: desk-agnostic server

EarsMixer 2.0 makes the server independent of any one desk, so new consoles can be added as drivers without touching the core, the web mixer or the app. DiGiCo becomes the first driver and Behringer X32 (and Midas M32, which uses the same protocol) the second.

Work happens on the `v2` branch, landed as a series of PRs into it, and merges into `main` when the section is ready. The product version becomes **2.0.0**. The app moves to **2.0.0** on its own `v2` branch, and 2.0 servers and apps only work with each other.

### Design

- **Mix model.** The server holds desk-neutral state: channels (number, name, colour), mixes (number, name, stereo or mono), sends per channel and mix (level, pan, on) and the current scene (number, name). Units are fixed whatever the desk: level in dB (`-Infinity` to the desk's maximum), pan from `-1` to `1`, on as a boolean. The cache, templates, channel links, presence, desk layout and admin views use only this model.
- **Drivers.** Each desk is a folder in `lib/drivers/<id>/` that exports metadata (`id`, `label`, default ports, settings fields, capabilities such as `pan`, `mute`, `stereoMixes`, `scenes`) and implements `connect`, `disconnect`, `requestSend` and `setSend`. A driver reports `inventory`, `send`, `name`, `scene`, `connected` and `disconnected` events. It owns its transport, keepalives, address mapping and value conversion. Drivers ship in this repository only, so the interface is internal and unversioned.
- **Client protocol.** The WebSocket API carries JSON messages in mix model units (`{ get }`, `{ set }`, `{ send }`, `{ channelName }`, `{ mixName }`, `{ scene }`, `{ mixReload }`) instead of DiGiCo OSC addresses, and the config says what the desk can do. Clients connect with `?protocol=2`; older apps see a mix named "Update the EarsMixer app" and nothing else. Code, messages and the admin's JSON say "mix" throughout. Saved data keeps its old names so nothing needs migrating: `state.json` (`auxes`), template configs (`selectedAux`, `favouritesByAux` and so on), the desk settings form and its `/aux` route, and the browser's saved mix.
- **Naming.** Code and the API say "mix" instead of "AUX". The UI uses the term the desk uses, which the driver supplies (`mixLabel`).
- **Settings.** `desk.type` selects the driver and `desk.<settings>` holds its fields. The admin desk page shows a desk picker and the selected driver's fields.

### Steps

- [x] **Core and DiGiCo driver.** Add the mix model and driver interface. Move the DiGiCo OSC code from `lib/server/desk.js` into `lib/drivers/digico/` and run the core on the mix model. Behaviour with a DiGiCo desk stays the same, and the existing tests pass or are moved to the model. Until the next step, `lib/server/client-protocol.js` converts between the model and the DiGiCo-style client messages.
- [x] **Neutral client protocol.** Replace OSC addresses in the WebSocket API, `lib/server/clients.js`, `links.js` and `web/mixer.js` with typed messages, add the protocol version check and send capabilities so clients hide pan and mute when a desk lacks them. Companion PR in EarsMixerApp `v2`.
- [x] **Demo driver.** Demo mode uses the `demo` driver (`lib/desk/drivers/demo.js`), which needs no network. The UDP mock DiGiCo desk moves to `tools/mock-digico-desk.js` for `npm run dev`, `npm run mock-desk` and the DiGiCo integration test. Both share the demo band in `lib/desk/demo-data.js`. Demo mode on the Windows and macOS installers still needs checking.
- [x] **External devices and presets.** Both are removed: only the desk sends and receives OSC, and templates replace presets.
- [x] **Settings and migration.** `desk.type` selects the driver, and settings without one are DiGiCo. The admin's Desk settings page has a desk picker that shows only the connection fields the chosen desk uses, with its setup hint, and names the mixes the way the desk does. `/api/admin/desks` lists the desks the picker offers. A desk type the server doesn't know leaves it disconnected with a logged error instead of stopping it. Existing `global.json` and `state.json` load unchanged, with channel and mix numbers as before.
- [x] **X32 driver.** `lib/desk/drivers/x32.js`, for the Behringer X32 and Midas M32, with a mock console in `tools/mock-x32.js` (`npm run mock-x32`) and tests in `test/x32.test.js`.
  - OSC over UDP to port 10023, with `/xremote` renewed every 8 seconds.
  - Channels 1–32 are the inputs, 33–40 the aux inputs and 41–48 the FX returns. Mixes are the 16 buses, and a linked pair (`/config/buslink`) is one stereo mix numbered by its odd bus.
  - Sends map to `…/mix/MM/level|on|pan`, names to `…/config/name`, and the scene to `/-show/prepos/current`. Levels use the X32 fader law on its 1024 steps.
  - Mix numbers can skip, so the desk settings form now sends each mix row's number (`auxNumber`).
- [x] **X Air driver.** `lib/desk/drivers/xair.js` for the Behringer XR12, XR16, XR18 and X18 and the Midas MR12 and MR18, sharing the X32's OSC code in `lib/desk/drivers/behringer-osc.js`.
  - UDP port 10024. The model comes from `/xinfo` and sets the inputs (12 or 16) and buses (2, 4 or 6).
  - Channels are the inputs, then the aux return (`/rtn/aux`) and the four FX returns (`/rtn/1`–`/rtn/4`). Buses are `/bus/N`.
  - Addresses are from the open-source xair-api library; the official X AIR protocol PDF couldn't be fetched.
  - Mute, send pan and snapshots are off until checked on a mixer: they aren't in the sources used. `npm run mock-x32 -- --xair XR18` runs a mock.
- [ ] **X Air on a real mixer.** Check loading and the model, names, levels, linked buses, renames and changes made in the X AIR app reaching phones. Find whether sends have an on/off and a pan address (`/ch/01/mix/01/on`, `/ch/01/mix/01/pan`) and how snapshots are reported, and turn those on.
- [x] **Allen & Heath SQ driver.** `lib/desk/drivers/sq.js` for the SQ-5, SQ-6 and SQ-7, from Allen & Heath's *SQ MIDI Protocol* (Issue 5).
  - Plain MIDI over TCP port 51325 on the SQ's MIDI channel, with a new MIDI channel setting in Desk settings. Sends are NRPN messages, read with the protocol's "get" (`Bn 60 7F`), and the desk's own changes are followed.
  - Channels are inputs 1–48 and FX returns 1–8 (49–56). Mixes are Aux 1–12. A send's on/off is its assignment to the aux.
  - Levels assume the default Linear Taper fader law, fitted to the protocol's level table to within one step. Scene recalls (bank and program change) reload sends.
  - The SQ can't send names or say which auxes are stereo over MIDI. EarsMixer keeps names typed in Desk settings for desks like this (`capabilities.names: false`), and treats every aux as mono.
  - `npm run mock-sq` runs a mock SQ.
- [ ] **SQ on a real desk.** Check that gets are answered, that changes on the desk reach phones, the level law against the desk's meters, scene recall, and how stereo auxes are numbered and panned. The level formula matches the protocol's *Example Linear Taper Level Values* table exactly, but the worked examples in section 3.4 of Issue 5 read about 77 steps lower (−20 dB as `63 49` rather than `64 16`), so read a few levels back from the desk to see which it uses.
- [x] **Allen & Heath Qu driver.** `lib/desk/drivers/qu.js` for the Qu-16, Qu-24, Qu-32, Qu-Pac and Qu-SB, from Allen & Heath's *Qu Mixer MIDI Protocol* (firmware 1.9+).
  - MIDI over TCP 51325. The Qu has no single-parameter get. A "Get System State" SysEx returns the model and MIDI channel, every parameter as NRPN, then an End Sync, and the driver answers requests from that state.
  - NRPNs carry the channel in the MSB, the parameter in the LSB (`20` send level, `16` pan, `55` assign) and the mix in the data LSB. Levels follow the protocol's 7-bit table.
  - Channels are inputs, ST1–3 and FX returns 1–4. Mixes are 1–4 (mono) and 5-6, 7-8, 9-10 (stereo).
  - Names are read and written with SysEx (cut to 6 characters). A scene recall asks for the state again. Silence beyond the Qu's Active Sense means the connection is lost.
  - `npm run mock-qu` runs a mock.
- [ ] **Qu on a real desk.** The driver is hidden from the desk picker (`selectable: false`) until this is done. Check the Qu-Pac and Qu-SB channel counts (taken as 32), the name length, the level table between its rows, and that the one-connection limit is reported clearly.
- [ ] **Other Allen & Heath desks.** Avantis, dLive, GLD and CQ have their own MIDI protocol documents. They could share the SQ or Qu driver's TCP and MIDI code.
- [x] **Behringer WING driver.** `lib/desk/drivers/wing.js` for the WING, WING Compact and WING Rack, from *WING Remote Protocols* (v3.0.5).
  - OSC on UDP 2223, with queries answered as `,sff` or `,sfi` (value last). `/*S` subscribes to changes and is renewed every 8 seconds.
  - Channels are `/ch/1`–`/ch/40` and `/aux/1`–`/aux/8`. Mixes are buses 1–16, stereo unless `/bus/N/busmono` is on.
  - Sends are `…/send/B/lvl` (dB), `/on` and `/pan` (-100 to 100). Names are written back. `/$ctl/lib/$actidx` scene changes reload sends.
  - `npm run mock-wing` runs a mock.
- [ ] **WING on a real console.** Check query replies, that `/*S` events arrive and what happens when another app takes the subscription, scene reporting, and pan on stereo buses. Sends have a pan link (`/ch/1/send/1/plink`): check whether setting send pan works while it's on. The driver reads `$actidx` 0 as no scene and names scenes from the `$active` path.
- [x] **Soundcraft Ui driver.** `lib/desk/drivers/soundcraft.js` for the Ui12, Ui16 and Ui24R, following the open-source soundcraft-ui-connection library.
  - The mixer web app's WebSocket: `3:::`-prefixed `SETD`/`SETS` lines, the whole state on connecting, then changes, with `ALIVE` every second.
  - Channels are inputs, line in L/R, player L/R and FX returns 1–4. Mixes are the AUX buses, with a linked pair (`a.N.stereoIndex`) as one stereo mix whose changes go to both.
  - Sends are `<type>.<n>.aux.<bus>.value|mute|pan`, using the mixer's own fader law from the library. The current snapshot name is shown.
  - `npm run mock-soundcraft` runs a mock.
- [ ] **Soundcraft Ui on a real mixer.** The driver is hidden from the desk picker (`selectable: false`) until this is done. Check the connection path and port, how long the initial state takes, linked AUX pairs, and snapshot loads.
- [x] **Yamaha driver.** `lib/desk/drivers/yamaha.js` for the TF series, DM3 and CL/QL, using Yamaha's remote control protocol (RCP) over TCP port 49280.
  - Yamaha doesn't publish RCP for these consoles. Commands, value ranges and sizes come from the Bitfocus Companion Yamaha RCP module's parameter lists and github.com/BrenekH/yamaha-rcp-docs.
  - `devinfo productname` picks the layout: TF has 40 inputs, 4 stereo-input sides, 4 FX-return sides and 20 mixes; DM3 has 16, 2, 4 and 6; CL/QL has 72 inputs, 16 stereo-input sides and 24 mixes.
  - Sends are `MIXER:Current/<InCh|StInCh|FxRtnCh>/ToMix/<Level|On|Pan>` (dB × 100, -32768 for -inf; pan -63 to 63). Changes from the console arrive as `NOTIFY set`. Names are read after loading and written back. Scene recalls (`sscurrent_ex`) reload sends.
  - Every mix is treated as mono until stereo mixes can be detected. `npm run mock-yamaha` runs a mock.
- [ ] **Yamaha on a real console.** Check against a TF or DM3: the model name, reply and NOTIFY formats, levels, pan on a stereo mix and how stereo mixes can be detected, names, scene recall and the `ssinfo_ex` reply, and whether the console closes an idle connection. Sizes now follow the model (CL5 72, CL3 64, CL1 48, QL5 64, QL1 32 inputs; QL has 16 mixes) and names are cut to 8 characters on CL/QL, from Companion's parameter lists. Stereo mixes could be found from `MIXER:Current/Mix/PanLink` or `Mix/BusType`.
- [ ] **Yamaha DM7 and Rivage.** Larger layouts (DM7: 120 inputs, 48 mixes; Rivage: 288 and 72) over the same protocol.
- [ ] **X32 on a real console.** Check against the church X32: loading, names, linked buses, levels at several points on the fader, mutes, pan on a linked pair, scene recall, renames, and changes made on the console reaching phones. Scene names follow Preferences › Show control: in Cues or Snippets mode the driver reports "Cue n" or "Snippet n" instead of a scene name.
- [x] **Docs and wording.** The README lists the supported desks with their setup, the package, service and macOS descriptions no longer say DiGiCo only, and the changelog has a 2.0.0 section. `/api/connection` reports the protocol version, and the 2.0 app refuses older servers with a message to update them.
- [x] **Version.** The product version is 2.0.0 (`installer/version.inc.iss`). The Node package version stays in its own series (2.24.1). The app is 2.0.0.
- [x] **Driver review against documentation.** Each beta driver was rechecked against its maker's or the community's protocol reference: the X32 against Patrick-Gilles Maillot's X32 emulator tables, the X Air against the xair-api library, the WING against *WING Remote Protocols* v3.0.5, the SQ against *SQ MIDI Protocol* Issue 5, and Yamaha against Bitfocus Companion's TF, DM3 and CL/QL parameter lists. Fixes: Yamaha sizes per model, scene names and keepalive; X32 scene names in cue mode and send pan only on odd buses; WING scene 0 and scene names.
- [ ] **Release.** Merge `v2` into `main` once the real-desk checks above that matter for launch are done (at least DiGiCo, as today's users have it). Publish the website's 2.0 pages and the 2.0 app at the same time, since 2.0 servers and apps only work with each other.

**Ready when** a DiGiCo desk and an X32 each pass the release checks with the 2.0 app and browser mixer, existing 1.x settings and templates upgrade on Windows and macOS, and an older app is refused with an update message.
