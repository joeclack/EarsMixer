# Changelog

## Unreleased

## 2.2.0 — 2026-12-29

Product version: **2.2.0**. Node package version: **2.26.0**.

- **Linux.** Releases now include a download for 64-bit Linux, on Intel and AMD or ARM (such as a Raspberry Pi). Its install script sets EarsMixer up as a service that starts with the computer. Running it again with a newer download updates the server and keeps your settings.
- **Docker.** There's an image for Linux computers at `ghcr.io/joeclack/earsmixer`, with a `compose.yaml` to start from. It needs host networking so the app can find the server.

## 2.1.1 — 2026-12-16

Product version: **2.1.1**. Node package version: **2.25.1**.

- **Windows: the server starts as the PC boots**, before anyone signs in. It used to wait about two minutes after boot, so it often seemed to start only once you had signed in. Updating an existing install changes this too.

## 2.1.0 — 2026-12-05

Product version: **2.1.0**. Node package version: **2.25.0**.

- **First-time setup.** On a new install, the admin dashboard opens a short setup instead: connect the desk, set an admin password, choose whether musicians need a PIN, then get the QR code to share. Each step saves as you go, any step can be left for later, and setup can be skipped. Existing installs and demo mode don't see it.
- **The admin dashboard is quieter and denser.** Panels are flat with fine dividers instead of shadows, status is one line of text across the top, and colour is kept for the mixes and for warnings. The sidebar shows the server version and collapses to icons, and the choice is remembered. On phones the sections sit in a bar at the bottom of the screen.
- **Overview is built to be glanced at from the side of the desk.** Each mix is one row in its own colour, showing who's on it, anyone who dropped off in the last 10 minutes, and its latest change. A mix that changed in the last few seconds is highlighted. Beside it, **Changes** lists what musicians are doing across all mixes, newest first. The QR code and PIN sit in a smaller panel below, and setup warnings such as a missing admin password no longer sit at the top. Select a mix to open it in Live mix.
- If the desk isn't answering, Overview says so in a banner at the top, and **Live mix** and **Templates** leave the sidebar until it answers. A page that's already open stays put.
- **Send levels are shown in dB**, the same as the musicians see them, in Live mix and in change history. Live mix shows them on segmented meters with a tick at 0 dB.
- **Confirmations are shown in the page** instead of the browser's own pop-up, in the dashboard and for **All off** in the browser mixer. A browser can block its pop-ups, which made those actions impossible to complete. Destructive actions start on Cancel.
- Apps from before 2.0 still ask musicians to update, and now also show the browser mixer's address for anyone who can't update yet.
- Mix colours show again in the dashboard. They had stopped appearing after the switch from AUX to mix names.

## 2.0.0

Product version: **2.0.0**. Node package version: **2.24.1**.

EarsMixer now works with more desks than DiGiCo. Each desk is a driver, chosen in **Desk settings**. This release needs the EarsMixer 2.0 app: older apps can't connect, and the 2.0 app can't connect to older servers. Both say to update.

- **External devices are removed.** The server no longer forwards level changes to other OSC devices or accepts OSC from them. Only the desk may send OSC. Saved external devices are dropped the next time desk settings are saved.
- The server now runs the desk through a driver, so other desks can be added. DiGiCo is the first and works as before.
- The connection information (`/api/connection`) includes the protocol version, so the 2.0 app can tell musicians when a server needs updating.
- **Apps from before 2.0 can't connect.** The app and browser mixer use a new connection protocol that works with any desk. Older apps show "Update the EarsMixer app" instead of the mixer.
- Demo mode runs the demo desk inside the server instead of over local network ports.
- **Behringer X32 and Midas M32 support.** Choose the console in Desk settings and enter its IP address. Musicians get the 32 inputs, 8 aux inputs and 8 FX returns, and the 16 mix buses as their mixes. Linked buses are one stereo mix.
- **Behringer WING support.** Choose the WING in Desk settings and enter its address. The WING sends live changes to one OSC app at a time.
- **Desks not yet tested on hardware are marked Beta** in the desk picker: X32/M32, X Air/MR, WING, SQ and Yamaha. Drivers for the Allen & Heath Qu and Soundcraft Ui are included but hidden until they've been tested.
- **Yamaha TF, DM3 and CL/QL support.** Choose Yamaha in Desk settings and enter the console's address. EarsMixer reads the model and sizes the mixer to match, with channel and mix names from the console.
- **Allen & Heath SQ support** (SQ-5, SQ-6, SQ-7). Enter the SQ's address and MIDI channel in Desk settings. Musicians get inputs 1–48 and FX returns 1–8, with Aux 1–12 as their mixes. The SQ doesn't share names over MIDI, so name channels and mixes in Desk settings and EarsMixer keeps them.
- **Behringer X Air and Midas MR support** (XR12, XR16, XR18, X18, MR12, MR18). Musicians get the inputs, the aux return and the FX returns, and the buses as their mixes. Per-send mute and pan aren't available on these mixers yet.
- **Desk settings** has a desk picker. It shows only the connection settings that desk needs, with where to turn on remote control, and calls the mixes what the desk calls them. Existing settings are a DiGiCo desk.
- **Presets are removed** from the desk settings. Use templates for saved layouts. An existing `presets.json` is left where it is but ignored.

## 1.22.2 — 2026-11-28

Product version: **1.22.2**. Node package version: **2.24.1**.

- Desk settings now save on large desks. Desks with more than about 150 channels were refused with "too many parameters", so their settings couldn't be changed.
- A desk settings save is checked in full before anything changes. Before, a malformed save could change the desk address in the running server without saving it or reconnecting.
- The desk address must be an IP address or a hostname.
- The admin pages, settings and live view only answer requests addressed to this computer's IP address, its name, a local network name (such as `.local` or `.lan`) or the mixer link set in the admin page. This stops a website from reaching the admin by pointing its own domain at the server (DNS rebinding), which mattered most when no admin password is set. If you open the admin page through another DNS name, set it as the mixer link first.
- **Clients › Mobile access** warns when a PIN is required but there is no admin password, because anyone on the network can then open the dashboard and read the PIN.
- Plugins are removed. The server no longer loads or runs JavaScript from the `plugins` folder, so OSC messages are no longer passed to custom code. An existing `plugins` folder is left where it is but ignored. The plugin download from releases and the `package-plugins` script are gone, and the Windows Start menu and tray now say **Settings folder**.
- Windows: only administrators and the service can change `%ProgramData%\EarsMixer`, which holds the desk settings, admin password and connection PIN. Before, any user on the computer could add files there. Installing or updating sets the folder's permissions again and hands files already in it to Administrators.
- Settings files (`global.json`, `state.json` and `presets.json`) keep the previous copy as `.bak` each time they are saved. A file that can't be read is kept as `.damaged-<time>` and the backup is used, so a damaged file no longer stops the server starting or gets overwritten. With no backup, the server starts with default settings.
- Dependencies: Express 4.22.3, which fixes the reported issues in its body parser, routing and proxy address handling. The OSC library now uses the server's own `ws` 8.21.3 instead of an older copy. `npm audit` reports no vulnerabilities.
- Removed the unused HTTP Basic authentication module (`ADMIN_PASSWORD`). The admin password set in **System** is the only admin sign-in.
- Any musician device admitted to the mixer can change any AUX mix the admin shows. This is intended and is now documented in `SECURITY.md`.

## 1.22.1 — 2026-11-25

Product version: **1.22.1**. Node package version: **2.24.0**.

- macOS now checks for updates on earsmixer.app. Install this version once from the website to switch your copy to the new update feed.

## 1.22.0 — 2026-11-23

Product version: **1.22.0**. Node package version: **2.24.0**.

- Linked channels. In **Desk settings › Linked channels**, the admin can link two channels, such as a guitar's left and right, and give them one name, such as Guitar 1. Musicians using EarsMixer app 1.0.0 or later get one fader for both.
- Linking sets both channels to the level halfway between them in every mix, for example -1 dB and +1 dB meet at 0 dB. Levels the server hasn't loaded yet are asked for from the desk first.
- After that, a musician's level or mute change on either channel is copied to the other, from the app, the browser mixer or older apps. Pan stays per channel, so a stereo pair keeps its left and right. Changes made on the desk itself aren't copied.
- The mix sent to phones lists links whose channels are both shown. Links are saved with the current settings and in presets; loading a preset brings its links to the same level.

## 1.21.0 — 2026-11-22

Product version: **1.21.0**. Node package version: **2.23.0**.

- Templates are one channel layout for any mix: one channel order, one list of hidden channels and one set of groups, applied to whichever mix a musician is on. In **Templates**, the AUX menu is gone and there's a single **Add group** button.
- Older templates that kept hidden channels and groups per mix become one layout, taken from the mix they were built on: their old starting AUX, or else the lowest mix with a layout. Their groups for that mix join the all-mix groups.

## 1.20.0 — 2026-11-22

Product version: **1.20.0**. Node package version: **2.22.0**.

- When a phone opens a mix, the server tells it who else is on that mix and who last changed it, if that was within the last two hours. The app uses this to warn musicians that someone else is using the mix. The server keeps only the last change per mix, in memory. Phones never see each other's device IDs, just a nickname, how long ago and whether the change was their own.
- Other connections from the same device no longer count as someone else on the mix.

## 1.19.0 — 2026-11-22

Product version: **1.19.0**. Node package version: **2.21.0**.

- Phones can choose **No AUX**. The server takes the phone off its mix, so others on that mix stop seeing it and the admin dashboard shows it with no mix. Its activity log says "Chose No AUX". Older phones are unaffected.
- Templates no longer choose a starting AUX mix. Applying one changes the layout but keeps the musician's own mix. In **Templates**, the AUX menu now only chooses which mix's layout you're editing, and templates saved with a starting AUX lose it.

## 1.18.0 — 2026-11-21

Product version: **1.18.0**. Node package version: **2.20.0**.

- Channel colours. In **Desk settings → Channels**, give a channel a colour from a fixed palette: nine colours, each in light, main and dark versions, plus white and black. Phones and the browser mixer show it as a strip by the channel and in its fader fill. The server keeps only palette colours.
- The browser mixer is brought in line with the mobile app. Channels sit in one flat panel instead of separate cards. Levels show in dB only, with a 0 dB mark on each fader. Each device can hide channels from **Edit layout**. Phones and tablets held sideways show upright fader strips. Pan, All off, Edit layout and Nickname are buttons in the header on tablets, desktops and sideways phones; upright phones keep the floating fly-out.
- The admin **Clients** page shows whether each device is the browser mixer, the iPhone or Android app, or the app in a browser. Older clients show as Unknown. A device's new nickname now appears without it having to reconnect.

## 1.17.0 — 2026-11-21

Product version: **1.17.0**. Node package version: **2.19.0**.

- The macOS disk image opens as an installer window: a background with an arrow and "Drag EarsMixer onto the Applications folder", with EarsMixer on the left and the Applications folder on the right.
- If EarsMixer is opened from the disk image, a temporary location or Downloads, it offers to move itself to Applications before starting the server. It quits any other running copy, replaces an older copy (sending it to the Trash), reopens from Applications and ejects the disk image. Updates can't be installed while it runs from the disk image.

## 1.16.1 — 2026-11-21

Product version: **1.16.1**. Node package version: **2.18.1**.

- Fix one-click updates on macOS. In 1.16.0 the updater refused to start, because signed update feeds also need the download's signature checked before it is unpacked (`SUVerifyUpdateBeforeExtraction`), so **Check for Updates…** showed "The updater failed to start". 1.16.0 can't update itself, so download 1.16.1 once by hand; later versions install in one click.

## 1.16.0 — 2026-11-21

Product version: **1.16.0**. Node package version: **2.18.0**.

- One-click updates on macOS with Sparkle. When a new version is out, the menu bar panel says so; **Install Update…** shows the release notes, downloads the signed and notarised update, verifies it, installs it and reopens EarsMixer. Updates never install in the background, because installing restarts the server and phones reconnect. **Check for Updates…** is still under the gear button. Apps older than 1.16.0 still need this version downloaded once by hand.

## 1.15.0 — 2026-11-21

Product version: **1.15.0**. Node package version: **2.17.0**.

- Demo mode in the macOS menu bar app and the Windows tray: try EarsMixer without a desk. The server restarts against a built-in demo desk (20 channels, 8 AUX mixes) and phones connect to it as usual, by QR code, link or discovery, where it appears as "EarsMixer Demo". The demo keeps its own settings and data, so the real desk address, connection PIN, admin password and layouts are untouched. On macOS it's a switch in the panel and is off again at next launch; on Windows it's a tray menu item and lasts until turned off.
- The demo desk used by `npm run dev` is now `lib/demo-desk.js`, shared with demo mode. `tools/mock-desk.js` keeps its flags and output.

## 1.14.4 — 2026-11-20

Product version: **1.14.4**. Node package version: **2.16.4**.

- Remove signal meters. The server no longer asks the desk for input meters or decodes its meter replies, mix configs no longer advertise meters, `meters` messages from phones are ignored, and the admin overview's Signal meters panel is gone. `OSC_WEBMIXER_DESK_METERS` no longer does anything.

## 1.14.3 — 2026-11-20

Product version: **1.14.3**. Node package version: **2.16.3**.

- The macOS app can be signed with a Developer ID certificate and notarised by Apple, so it opens without the "Apple could not verify" warning. Release builds on `main` do this when the signing secrets are set. The server binaries run with the hardened runtime.

## 1.14.2 — 2026-11-16

Product version: **1.14.2**. Node package version: **2.16.2**.

- Simplify the browser mixer header so connection status sits beside the AUX selector.
- Remove simulated signal meters from the demo server. Connected DiGiCo desks still supply live meter readings.

## 1.14.1 — 2026-11-15

Product version: **1.14.1**. Node package version: **2.16.1**.

- Fix the macOS build. The dmg ran out of space while being created, so no release was published after 1.11.0. This release includes everything in 1.12.0 to 1.14.0.

## 1.14.0 — 2026-11-14

Product version: **1.14.0**. Node package version: **2.16.0**.

- Name the server. Desk settings › Connection has a Server name field (up to 63 characters, the most a network name allows). EarsMixer advertises it on the local network instead of `EarsMixer - <computer> (<port>)`, so the app lists the server by that name, and `/api/connection` returns it as `name`. A changed name is announced at once. Leave it blank to keep the computer name.
- Remove the page title and description from the top of every admin page. The sidebar already shows which page is open; screen readers still hear the page name.
- Align side-by-side admin cards. A card next to another card, such as About on the System page, no longer sits lower than its neighbour.
- Fit the admin dashboard to phones. Below 860px wide the pages and the status bar each become one row you can swipe sideways, the empty space under the navigation is gone, cards use the full width instead of running off the screen, long links wrap, and fields no longer make iOS zoom in.
- Keep the admin navigation in view while a page scrolls, on phones and computers. The version number moved out of the navigation; it is on the System page.

## 1.13.0 — 2026-11-14

Product version: **1.13.0**. Node package version: **2.15.0**.

- Read real input meters from the desk. While a phone shows meters, EarsMixer asks the desk about 8 times a second for each visible channel's `/Input_Channels/<n>/Channel_Input/post_meter/left`, the address in DiGiCo's own iPad command list for the SD8, SD9, SD11 and SD12 (V2242). It only queries; it never writes. DiGiCo's untagged meter replies are decoded, kept out of the cache and never relayed to other devices. Set `OSC_WEBMIXER_DESK_METERS=0` to turn this off.
- The desk's meter units are not documented, so EarsMixer works out the scale from the values it receives (dB or linear) and shows no meter while it cannot tell. The admin Overview has a Signal meters panel with the number of readings, the raw range and the scale, to check on a real desk.
- Close musician requests on the admin page: an × on each request, and Clear for the whole list. Typed messages show as the message itself.

## 1.12.0 — 2026-11-13

Product version: **1.12.0**. Node package version: **2.14.0**.

- Musicians can mute a channel in their own mix. The app turns the desk's send on or off (`/Input_Channels/<n>/Aux_Send/<aux>/send_on`, 1 or 0), so the level is kept and the engineer sees the mute on the desk. The server loads each send's state after its level, relays changes to everyone on that AUX, and logs mutes on the Clients page. The mock desk supports it too.
- Musicians can send the engineer a request: More me, Less me, More click, Talk to me or Problem, with an optional short message (up to 140 characters). Requests appear at the top of every admin page, with a count in the tab title, until the engineer taps Got it; the musician's app then shows it was seen. Requests are limited to one every 1.5 seconds and eight a minute per device.

## 1.11.0 — 2026-11-13

Product version: **1.11.0**. Node package version: **2.13.0**.

- Add a signal meter stream for the mobile app. Clients send `{ "meters": true }` to subscribe and receive `{ "meters": { "kind", "levels": [[channel, dB or null], …] } }` about 15 times a second for their visible channels. The config message's new `meters` field says whether meters exist (`"simulated"` or `null`). The stream runs only while a client is subscribed and skips clients that fall behind.
- The demo (`npm run dev`) streams simulated signals: kick and snare on a 120 bpm grid, drifting sustained sources, vocals that rest, and an occasional clip. They are always marked simulated. Set `OSC_WEBMIXER_DEMO_METERS=0` to turn them off.
- Real DiGiCo meters are not requested yet. The console's input-meter addresses must first be confirmed from a real desk, so on a desk `meters` is `null` and the app hides its meters.

## 1.10.4 — 2026-11-13

Product version: **1.10.4**. Node package version: **2.12.4**.

- Fix phones running an old version of the browser mixer after the server was updated. The mixer's page, scripts and styles were requested under the same address in every release, so Safari kept using its saved copies and never loaded fixes. The server now tells browsers to check for a newer copy on every load; an unchanged file is not downloaded again.

## 1.10.3 — 2026-11-13

Product version: **1.10.3**. Node package version: **2.12.3**.

- Fix browser mixer faders looking disabled and ignoring touches in Safari after the mix loaded or after switching AUX, even though the status said Connected. Safari did not restyle a fader's drag handle when the fader became enabled, so it stayed greyed out until the page was redrawn (for example by switching apps). The handle now carries the disabled state itself.
- The recheck added in 1.10.2 now runs only when the page is shown again, not on every tap or focus, and asks only for the levels still missing, so it can no longer disable faders that have already loaded.

## 1.10.2 — 2026-11-13

Product version: **1.10.2**. Node package version: **2.12.2**.

- Fix browser mixer faders staying disabled in Safari until you switched apps and back. Safari freezes a page's timers and WebSocket messages while it is opening or in the background. The mixer now rechecks when the page is shown, focused or touched: it reconnects a closed connection and fetches any levels that have not arrived. A connection that looks open but never answers is replaced, and level queries pause while the page is hidden instead of running out their retries.

## 1.10.1 — 2026-11-13

Product version: **1.10.1**. Node package version: **2.12.1**.

- Fix the macOS panel leaving an empty area above it when the server is off. The panel now resizes to fit its contents.

## 1.10.0 — 2026-11-13

Product version: **1.10.0**. Node package version: **2.12.0**.

- Replace the macOS menu with a panel. It shows the server switch, whether the desk is answering, the number of connected devices and the mixer QR code and link, with buttons for the admin dashboard and mixer. Restart, logs, the settings folder, Open at Login, update checks and Quit are under the gear button.
- Add `/api/local/status` for the menu bar app. It reports the desk connection and device count, and answers only programs on the same computer.

## 1.9.0 — 2026-11-13

Product version: **1.9.0**. Node package version: **2.11.0**.

- Add a macOS version: a menu bar app that runs the server, with the mixer QR code, admin and mixer links, start, stop and restart, logs, settings folder, Open at Login and update notices. Releases include `EarsMixer-<version>-macos.dmg` for Apple silicon and Intel.

## 1.8.0 — 2026-11-12

Windows product version: **1.8.0**. Node package version: **2.10.0**.

- Rebuild the admin dashboard as a Preact app with a new dark layout. A status strip shows the desk, snapshot, devices, access and server address on every page. Live mix shows every AUX mix's sends in one matrix.
- Rebuild Desk settings and System in the new dashboard and remove the old one. Desk settings is split into Connection, AUX mixes, Channels, External devices and Presets, shows whether the desk is answering, and keeps unsaved changes in a bar with Discard and Save. System holds the admin password and version. The sign-in page matches the new look.
- In the template editor, show channel groups inside the channel list. Drag a group to move it with its channels, and reorder channels inside their group.
- Accept OSC only from the desk's address and configured external devices. A desk entered as a hostname is not restricted.
- Require the admin dashboard's live connection to come from the dashboard itself, and ignore floods of more than 300 messages a second from one client.
- Save settings, the current state and presets by writing a temporary file and renaming it, so an interrupted save cannot corrupt them.
- Validate external OSC devices when saving desk settings: each needs a name, an IP address or hostname and a valid port.
- Split the server's single index.js into modules under lib/server, with no change in behaviour.
- Add an optional connection PIN for the mobile app and browser mixer. On the admin Clients page, switch on Require a PIN to connect, share the 6-digit PIN shown there, change it, or sign out every device. A device enters the PIN once and stays signed in until the PIN changes or it is signed out. PIN attempts are rate limited, and access tokens are stored hashed.
- Recognise devices by an ID each client creates, rather than by IP address. The Clients page lists devices with their name, last address and when they were last seen, and can sign out or forget each one.
- Refuse WebSocket messages over 64 KB, and require the admin session for the dashboard's observer connection.
- Simplify the admin template editor: channels on the left and channel groups on the right, with Save at the top. Remove favourites, Saved by and Starting view; a channel is now either shown or hidden. Older templates that showed only favourites keep the same channels visible when edited.
- Let shared templates carry hidden channels and channel groups for the mobile app. In the admin template editor, hide channels per AUX and create groups for one AUX mix or for all AUX mixes; a channel can only be in one group a mix can see, and each group needs at least two channels. The server validates these with the same rules as the app, and templates saved before this keep working.

## 1.7.1 — 2026-11-09

Windows product version: **1.7.1**. Node package version: **2.9.1**.

- Allow browser clients such as Expo web to read connection information and shared templates across origins. Include read-only preflight support; admin APIs and credentialed requests are not enabled for CORS.

## 1.7.0 — 2026-11-08

Windows product version: **1.7.0**. Node package version: **2.9.0**.

- Remove favourites, compact mode and fullscreen controls from the web mixer, including per-channel stars and old favourite filtering.
- Replace Set all to 0 dB with Set all levels to off. After confirmation, set every enabled channel's send on the selected AUX to −∞ (−150 dB), cancel pending drags and leave pan unchanged.

## 1.6.0 — 2026-11-08

Windows product version: **1.6.0**. Node package version: **2.8.0**.

- Keep the browser mixer as a limited alternative with an optional device-local nickname that saves automatically and identifies the live connection.
- Remove template selection, template onboarding and profile wording from the browser mixer. Keep existing browser layouts and nicknames.
- Keep shared template APIs and admin template management for the mobile app.

## 1.5.0 — 2026-11-08

Windows product version: **1.5.0**. Node package version: **2.7.0**.

- Share other connected users and nicknames with clients on the same AUX, updating on join, leave, nickname and AUX changes. Exclude admin observers and all network addresses/activity logs.
- Detect abandoned WebSocket connections with ping/pong so stale presence is removed.

- Remove musician accounts, passwords, account APIs and admin account management.
- Save nicknames automatically on the device; keep mixer layouts in local browser storage.
- Stop opening the legacy musician database. Existing database files are preserved.

- Advertise the installed service and demo using Bonjour/mDNS for discovery by native mobile clients.
- Include the actual HTTP port, refresh advertisements on network changes, and withdraw them on shutdown.
- Exclude common virtual and link-local adapters from automatic mixer links and QR codes.

## 1.4.0 — 2026-11-07

Windows product version: **1.4.0**. Node package version: **2.6.0**.

- Local musician accounts use SQLite in the existing Windows service data folder, without a separate database service or cloud dependency.
- Save and restore display names, selected AUX, channel order, favourites and view preferences across browsers and the native mobile client. Fader levels and pan are never recalled.
- Layout changes save automatically, with explicit conflict resolution when another device changes the saved layout.
- Guest mixing stays available; signing out restores the device's guest settings. Musician sessions survive service restarts.
- Admin Config includes musician account listing and password recovery that preserves layouts and invalidates old sign-ins.

## 1.3.1 — 2026-11-02

Windows product version: **1.3.1**. Node package version: **2.6.0**.

- Unified sidebar and page headers with aligned dividers, consistent Lucide icons and tighter page spacing.
- Apply the saved sidebar state before displaying the layout to prevent an expanded sidebar flashing on reload.
- Desk settings channels use a single column with handle dragging and keyboard reordering.
- Added spacing between the sidebar brand and headphone icon.

## 1.3.0 — 2026-11-01

Windows product version: **1.3.0**. Node package version: **2.6.0**.

- Desk settings channels use a compact two-column layout with drag and keyboard reordering while preserving each channel's settings.
- Reusable text tabs show an animated active underline on a full-width baseline. Admin page content no longer sits inside cards.
- The admin sidebar collapses to icons and remembers the preference. Its footer displays the running release version beside the collapse control.
- Removed the disconnected clients section, sidebar subtitle and back-to-mixer link.

## 1.2.2 — 2026-11-01

Windows product version: **1.2.2**. Node package version: **2.6.0**.

- Fader levels and send pan now require dragging the handle when using a finger, mouse or pen. Tapping or swiping the track leaves the value unchanged and allows vertical scrolling.
- Grabbing the handle preserves the current value without jumping to the contact point. Active drags are cancelled when changing mixes or modes, reloading a snapshot, editing the layout or disconnecting.
- Keyboard and assistive-technology slider controls remain available.

## 1.2.1 — 2026-10-16

Windows product version: **1.2.1**. Node package version: **2.6.0**.

- Full Windows installation and upgrade tests are opt-in for manual workflow runs, so ordinary builds and releases do not wait on installation tests.
- Windows installer upgrade tests report progress and elapsed time for each installation stage, with a five-minute limit on the test step.

## 1.2.0 — 2026-10-16

Windows product version: **1.2.0**. Node package version: **2.6.0**.

- The Windows tray checks GitHub for updates at startup and every six hours, with a manual check, a notification, release notes and an optional installer download. Installation remains manual.
- The tray embeds the Windows product version from installer metadata, so update checks follow release tags independently of the Node package version.
- Windows updates reuse the previous installation folder and preserve settings and custom service configuration. Same-version repairs are supported, and the updated installer refuses to replace a newer installed version.
- Upgrade preparation uses the bundled helper to wait for the tray and service to stop, including when the service is already stopped or its previous wrapper files are missing.

## 1.1.0 — 2026-10-15

Windows product version: **1.1.0**. Node package version: **2.6.0**.

### New

- Mixer controls open from a floating menu, keeping more space available for channels. Fullscreen, compact mode, favourites, layout editing and profile controls are available from the menu.
- Layout editing has a dedicated Done button and visible instructions.
- Admin Live mix uses vertical channel strips and receives streamed level and pan updates as faders move.
- A saved custom URL in Admin Overview lets mixer links and dashboard/tray QR codes use a DNS name such as `ears.glow.uk`. Clearing it restores the server address.
- `npm run dev` accepts connections from other devices on the network and prints links using the computer's LAN IP.

### Improvements

- Improved profile dialog sizing on small screens and prevented automatic zoom when editing profile fields on iPhone.
- Live mix reconnects automatically, retains status polling for recovery, and preserves newer streamed values when an older status response arrives.
- Custom mixer URLs survive server and demo restarts. Status refreshes preserve unfinished URL edits.
- Refreshed demo names, setup documentation and phone/tablet screenshots.
- Windows builds publish installers to versioned GitHub releases, reusing an existing release when rebuilding the same version.
- Local npm installer builds stop before invoking Inno Setup when the Windows account has a saved commercial key, keeping unrelated licence settings separate.
