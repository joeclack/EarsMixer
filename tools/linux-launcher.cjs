"use strict";

// Linux entry point for the packaged server and the Docker image. The systemd
// service and the image set OSC_WEBMIXER_HOME; running it by hand keeps
// settings in the user's own data folder.
// Set writable paths before loading modules that capture their data directory.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { productVersion } = require("../lib/product-info.js");

// install.sh runs this to check the download works on this computer.
if (process.argv.includes("--version")) {
    console.log(productVersion());
    process.exit(0);
}

const root = process.env.OSC_WEBMIXER_HOME ||
    path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "earsmixer");
fs.mkdirSync(root, { recursive: true });
process.env.OSC_WEBMIXER_CONFIG_DIR ||= path.join(root, "config");
process.env.OSC_WEBMIXER_DATA_DIR ||= path.join(root, "data");
process.chdir(root);
console.log("EarsMixer " + productVersion());
console.log("Settings: " + root);
// OSC_WEBMIXER_DEMO=1 or a "demo-mode" file in the settings folder turns on demo mode (see lib/demo-mode.js).
require("../lib/demo-mode.js").launch(root, () => require("../index.js")).catch(error => {
    console.error("Could not start demo mode: " + (error && error.message ? error.message : error));
    process.exit(1);
});
