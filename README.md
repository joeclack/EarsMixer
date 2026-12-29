# EarsMixer

A local server connecting your mixing desk to the [EarsMixer mobile app](https://github.com/joeclack/EarsMixerApp) and a browser mixer. Musicians control their own monitor mix: send levels, pan and mutes. Administrators manage the desk connection, channels and shared layouts.

## Supported desks

Choose the desk in the admin's **Desk settings › Connection** and enter its IP address. EarsMixer talks to each desk through a driver in `lib/desk/drivers/`.

| Desk | Connection | On the desk | Tested on hardware |
| --- | --- | --- | --- |
| DiGiCo SD Series and Quantum | OSC, UDP 9000 to the desk, 8000 back | Setup › External Control › **DiGiCo iPad**, with matching ports. S-Series isn't supported. | Yes |
| Behringer X32 / Midas M32 | OSC, UDP 10023 | Nothing: remote control is always on | Not yet (Beta) |
| Behringer X Air / Midas MR (XR12, XR16, XR18, X18, MR12, MR18) | OSC, UDP 10024 | Nothing. Send mute, send pan and snapshots aren't available yet | Not yet (Beta) |
| Behringer WING, WING Compact, WING Rack | OSC, UDP 2223 | Nothing. The WING sends changes to one OSC app at a time | Not yet (Beta) |
| Allen & Heath SQ-5, SQ-6, SQ-7 | MIDI over TCP 51325 | Set the MIDI channel in EarsMixer to match (Utility › General › MIDI) and keep NRPN Fader Law on Linear Taper. Name channels and mixes in EarsMixer: the SQ doesn't share names over MIDI | Not yet (Beta) |
| Yamaha TF, DM3, CL, QL | Remote control protocol, TCP 49280 | Nothing | Not yet (Beta) |

Drivers marked "Not yet" were built from each maker's protocol documents (or well-used open-source libraries where there are none) and tested against mock desks. The desk picker labels them **Beta**. [PLAN.md](PLAN.md) lists what to check on each real desk.

There are also drivers for the Allen & Heath Qu (`qu.js`) and Soundcraft Ui (`soundcraft.js`). They're hidden from the desk picker until they've been tested on a real desk, because they're the most likely to need changes.

## Components

- Desk drivers, a desk-neutral mix model and the musician WebSocket API.
- Browser mixer and admin dashboard.
- Bonjour/mDNS server discovery and connection QR codes.
- Windows service, tray manager and installer.
- macOS menu bar app.
- Linux service and Docker image.

## Repository layout

- `index.js`, `lib/` — server, console integration and APIs.
- `web/` — browser mixer and admin dashboard.
- `config/` — configuration.
- `installer/` — Windows service/tray support and Inno Setup files.
- `macos/` — macOS menu bar app.
- `linux/` — systemd service and install script. `Dockerfile` and `compose.yaml` are for Docker.
- `tools/` — demo console, development and packaging scripts.
- `test/`, `.github/workflows/` — checks and release automation.

## Windows deployment

1. Download the `EarsMixer-<version>-windows-x64-setup.exe` from [Releases](https://github.com/joeclack/EarsMixer/releases/latest) and install as administrator. The runtime is included.
2. Open the admin dashboard from the EarsMixer tray icon.
3. Follow the first-time setup: connect the desk, set an admin password and choose whether musicians need a PIN. Then choose the channels and AUXes musicians see in **Desk settings**.
4. Connect musicians through the mobile app or the mixer URL/QR code.

Settings and saved data are kept in `%ProgramData%\EarsMixer` (**Settings folder** in the Start menu). Only administrators and the service can change that folder.

The server, desk and musician devices need network access to one another. Choose the desk and enter its address in **Desk settings**; see [Supported desks](#supported-desks) for anything to set on the desk itself.

The installed web server defaults to port **80**, with administration at `/admin`. Windows settings and data live in `%PROGRAMDATA%\EarsMixer`. Run a newer installer to update an existing installation.

To try EarsMixer without a desk, right-click the tray icon and choose **Demo mode (no desk needed)**. After the Windows admin prompt, the service restarts against a built-in demo desk with 20 channels and 8 AUX mixes, and phones connect to it exactly as they would to the real server. Choose it again to go back to your desk.

## macOS deployment

Requires macOS 13 or later, on Apple silicon or Intel.

1. Download `EarsMixer-<version>-macos.dmg` from [Releases](https://github.com/joeclack/EarsMixer/releases/latest) and open it. In the window that appears, drag EarsMixer onto the Applications folder, then eject the disk. If EarsMixer is opened from the disk image or Downloads instead, it offers to move itself to Applications.
2. Open EarsMixer from Applications. Release builds are signed and notarised by Apple, so macOS opens them without a warning.
3. Allow incoming connections and local network access when macOS asks.
4. EarsMixer runs from the menu bar. Click its icon for a panel with the server switch, desk and device status, the mixer QR code and links to the admin dashboard and mixer. **Open at Login**, logs and updates are under the gear button.
5. Open the admin dashboard from the panel and follow the first-time setup.

From 1.16.1, EarsMixer updates itself in one click. When a new version is out, the panel shows **Install Update…**, which downloads, verifies and installs it, then reopens EarsMixer. Installing restarts the server, so do it between services, not during one. Older versions, including 1.16.0, need 1.16.1 downloaded once by hand.

Turn on **Demo Mode** in the panel to try EarsMixer without a desk: the server restarts against a built-in demo desk with 20 channels and 8 AUX mixes, and phones connect as usual. Demo mode is off again when the app next opens.

The server runs while the app is open; quitting the app stops it. Settings, data and logs live in `~/Library/Application Support/EarsMixer`. To update by hand instead, quit EarsMixer and replace it in Applications with the newer version.

## Linux deployment

For 64-bit Linux with systemd, on Intel and AMD (`x64`) or ARM (`arm64`, such as a Raspberry Pi with a 64-bit system). The runtime is included.

1. Download `EarsMixer-<version>-linux-<x64 or arm64>.tar.gz` from [Releases](https://github.com/joeclack/EarsMixer/releases/latest), then unpack and install it. For 2.2.0 on Intel or AMD:

   ```sh
   tar xzf EarsMixer-2.2.0-linux-x64.tar.gz
   cd EarsMixer-2.2.0-linux-x64
   sudo ./install.sh
   ```

2. Open the admin dashboard address it prints, from any computer on the network, and follow the first-time setup.

EarsMixer runs as the `earsmixer` service under its own user and starts with the computer. Settings and data live in `/var/lib/earsmixer`, and `journalctl -u earsmixer` shows the log. To update, install a newer download the same way. `sudo ./install.sh --uninstall` removes the server and keeps its settings.

- **Firewall:** if the computer has one, allow TCP 80 for musicians and the dashboard and UDP 5353 so the app can find the server. A DiGiCo desk also needs UDP 8000 (the receive port in Desk settings).
- **Another web port:** if something else uses port 80, run `sudo systemctl edit earsmixer`, add the lines below, then run `sudo systemctl restart earsmixer`.

  ```ini
  [Service]
  Environment=OSC_WEBMIXER_WEB_PORT=8080
  ```

- **Demo mode:** run `sudo touch /var/lib/earsmixer/demo-mode` and restart the service. Delete the file and restart to go back to your desk. To try it without installing, run `OSC_WEBMIXER_DEMO=1 OSC_WEBMIXER_WEB_PORT=8080 ./earsmixer` from the unpacked folder.

## Docker

The image is for Linux computers, on `amd64` and `arm64`. With [compose.yaml](compose.yaml) from this repository in the current folder:

```sh
docker compose up -d
```

Or without Compose:

```sh
docker run -d --name earsmixer --network host --restart unless-stopped -v earsmixer:/data ghcr.io/joeclack/earsmixer
```

Then open `http://<the computer's address>:8080/admin` and follow the first-time setup. The [Linux firewall ports](#linux-deployment) apply, with TCP 8080 in place of 80.

- **Host networking is needed** for the app to find the server and for the QR code to show the right address. On Docker Desktop for Windows and macOS it doesn't reach the local network properly, so use the installers there.
- **Web port:** set `OSC_WEBMIXER_WEB_PORT`. The server doesn't run as root, so choose 1024 or higher. The web port in Desk settings has no effect in Docker.
- **Settings and data** are in the `/data` volume. If you use a folder instead of a volume, make it writable by user ID 1000.
- **To update:** `docker compose pull && docker compose up -d`.
- **Demo mode:** set `OSC_WEBMIXER_DEMO=1`.

## Run from source

Use Node.js **22.13+**:

```sh
npm ci
npm run dev
```

The network demo runs at `http://localhost:8082` with 20 mock channels and eight AUXes, against a mock DiGiCo desk on loopback UDP ([tools/mock-digico-desk.js](tools/mock-digico-desk.js)), so it exercises the DiGiCo driver. It uses isolated settings in `config/demo/` and does not connect to a console. The packaged demo mode uses the demo desk driver ([lib/desk/drivers/demo.js](lib/desk/drivers/demo.js)) instead, which needs no network.

To try the X32 driver without a console, run `npm run mock-x32` (a pretend X32 on UDP port 10023), then in the admin's Desk settings choose **Behringer X32 / Midas M32** with this computer's address. For an X Air, run `npm run mock-x32 -- --xair XR18` (port 10024) and choose **Behringer X Air / Midas MR**. For an Allen & Heath SQ, run `npm run mock-sq` (TCP port 51325, MIDI channel 1) and choose **Allen & Heath SQ**. For a Yamaha, run `npm run mock-yamaha` (a TF5 on TCP port 49280, or `-- --model DM3`) and choose **Yamaha TF / DM3 / CL / QL**. For a WING, run `npm run mock-wing` (UDP 2223). `npm run mock-qu` (TCP 51325) and `npm run mock-soundcraft` (WebSocket on port 8080) are for the hidden drivers: to try one, set `desk.type` to `qu` or `soundcraft` in the saved config.

For a console-connected source deployment, configure the server and run `npm start`. Keep it running under your service/process manager. Clients use the server computer's reachable IP or configured DNS name.

## Packaging and releases

- `npm run build` regenerates the browser assets.
- `npm run installer:windows` builds the Windows installer into `dist/`; requires Inno Setup 6.7+ and the Windows .NET Framework C# compiler.
- `npm run installer:macos` builds the macOS dmg into `dist/`; run it on a Mac with the Xcode command line tools and Python 3.9 or later. The disk image window (background with a drag-to-Applications arrow, icon positions) is made with [dmgbuild](https://github.com/dmgbuild/dmgbuild), installed with pinned hashes from [macos/dmg-requirements.txt](macos/dmg-requirements.txt) into `dist/dmgbuild-venv`. The background is drawn by [macos/dmg-background.swift](macos/dmg-background.swift) and the layout is in [macos/dmg-settings.py](macos/dmg-settings.py).
- `npm run installer:linux` builds the Linux package into `dist/` for the processor it runs on. Run it on Linux.
- `docker build -t earsmixer .` builds the Docker image. Releases push it to `ghcr.io/joeclack/earsmixer` for both processors, tagged with the version and `latest`.
- GitHub Actions builds release installers from `main`; feature branches remain unpublished until merged. Product metadata and the release tag version come from [installer/version.inc.iss](installer/version.inc.iss).
- Product version (Windows, macOS, Linux and Docker): **2.2.0**. Node package version: **2.26.0**, maintained in its separate upstream series.

### Cloudflare R2 installer uploads

The release job can also upload the Windows installer and notarised macOS disk image to a Cloudflare R2 Standard bucket. In Cloudflare, create the bucket and an R2 API token with **Object Read & Write** access scoped to that bucket. Copy the S3 endpoint, access key ID and secret access key from Cloudflare. [R2 setup](https://developers.cloudflare.com/r2/get-started/s3/)

Add these under **Settings → Secrets and variables → Actions** in the server repository. Set `R2_BUCKET` last to enable uploads once the other values are in place.

| GitHub Actions setting | Value |
| --- | --- |
| Variable `R2_S3_ENDPOINT` | The bucket's Cloudflare S3 API endpoint, such as `https://<account-id>.r2.cloudflarestorage.com` |
| Secret `R2_ACCESS_KEY_ID` | The R2 access key ID |
| Secret `R2_SECRET_ACCESS_KEY` | The R2 secret access key |
| Variable `R2_BUCKET` | The bucket name |

After configuration, run **build-and-package** on `main` or let the next push to `main` publish the installers. The job stores each build under `releases/v<version>/<run-id>-<attempt>/` and uploads the signed `appcast.xml` and `latest.json` after both installers are available. The website uses `latest.json` to select the current installers. Connect `downloads.earsmixer.app` as the public custom domain for the bucket. [R2 custom domains](https://developers.cloudflare.com/r2/buckets/public-buckets/)

### Signing the macOS app

Release builds of the macOS app are signed with a Developer ID certificate, run with the hardened runtime and are notarised by Apple, so the dmg opens without Gatekeeper warnings. GitHub Actions does this on `main` and manual runs when these repository secrets are set. Without them, and on pull requests, the app is signed ad hoc and macOS warns when it's opened.

| Secret | Value |
| --- | --- |
| `MACOS_CERTIFICATE_P12` | The Developer ID Application certificate and private key, exported from Keychain Access as a `.p12`, base64 encoded (`base64 -i certificate.p12 \| pbcopy`) |
| `MACOS_CERTIFICATE_PASSWORD` | The password set when exporting the `.p12` |
| `APPLE_API_KEY_P8` | The contents of an App Store Connect API key (`AuthKey_….p8`) with the Developer role, used by `notarytool` |
| `APPLE_API_KEY_ID` | That key's ID |
| `APPLE_API_ISSUER_ID` | The issuer ID shown above the keys in App Store Connect |

To create them:

1. In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/certificates/list), add a **Developer ID Application** certificate (Account Holder only). Use Keychain Access → Certificate Assistant → Request a Certificate From a Certificate Authority for the CSR, then double-click the downloaded certificate to install it.
2. In Keychain Access → login → My Certificates, export **Developer ID Application: …** with its private key as a `.p12` with a strong password.
3. In App Store Connect → Users and Access → Integrations → App Store Connect API, generate a team key with the **Developer** role and download the `.p8`.
4. Add the five secrets under the repository's Settings → Secrets and variables → Actions, then delete the exported `.p12` and the `.p8` from your Mac or store them in a password manager.

To sign locally, install the certificate in your login keychain and run `npm run installer:macos` with `MACOS_SIGN_IDENTITY` set to the certificate's name (`security find-identity -v -p codesigning`). Add `APPLE_API_KEY_PATH`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER_ID` to notarise too. `MACOS_SIGN_IDENTITY=-` signs ad hoc with the hardened runtime to test the [server entitlements](macos/server.entitlements). Building the Intel server binary on Apple silicon needs Rosetta.

### One-click updates (macOS)

The macOS app uses [Sparkle](https://sparkle-project.org) 2.10.1. The build downloads it into `dist/sparkle-cache`, checks it against a pinned SHA-256, and embeds it without its XPC services, which only sandboxed apps need. Starting with 1.22.1, `SUFeedURL` points to `https://downloads.earsmixer.app/appcast.xml`. Sparkle verifies the feed and `.dmg` using the EdDSA key matching [macos/sparkle-public-key.txt](macos/sparkle-public-key.txt). The release job signs the stapled `.dmg` and appcast, publishes them to R2, and then adds the same appcast to the GitHub release.

Copies older than 1.22.1 check GitHub. Install the current macOS version from the website once to switch feeds.

To create the signing key, once, on a Mac with the Sparkle download in `dist/sparkle-cache` (run `npm run installer:macos` or let a build fetch it first):

1. Generate the key pair. The private key is saved in your login keychain, and the public key is printed:

   ```bash
   dist/sparkle-cache/2.10.1/bin/generate_keys
   ```

2. Put the printed public key on its own line in `macos/sparkle-public-key.txt` and commit it.
3. Export the private key, add its contents as the `SPARKLE_PRIVATE_KEY` repository secret, then delete the file:

   ```bash
   dist/sparkle-cache/2.10.1/bin/generate_keys -x sparkle-private-key.txt
   ```

Keep the key in your keychain or a password manager. If it's lost, existing installs can't verify new updates and need one version downloaded by hand.

See [CHANGELOG.md](CHANGELOG.md) for release history. Based on [OSCWebMixer2 by Marc Castles](https://github.com/castles/OSCWebMixer2), maintained by Joe Clack under the [MIT licence](LICENSE).

## Development checks

Run `npm test` from this repository. To see first-time setup, start the server with an empty config folder (`OSC_WEBMIXER_CONFIG_DIR`); `npm run dev` saves settings first, so it skips setup. For browser or admin changes, run `npm run build` and exercise the affected flow against the mock desk with `npm run dev`.

See [contributor guidance](AGENTS.md), the [design system](DESIGN_SYSTEM.md), the [release plan](PLAN.md) and the [security policy](SECURITY.md). The [public website](https://github.com/joeclack/EarsMixer-Site) lives in a separate repository.
