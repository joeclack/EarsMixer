"use strict";

// Builds the Linux download (dist/EarsMixer-<version>-linux-<arch>.tar.gz):
// the server with its runtime included, the systemd service and install.sh.
//
//   npm run installer:linux              for this computer's processor
//   npm run installer:linux -- arm64     x64 or arm64
//
// Build each one on a matching processor: pkg compiles the server with the
// runtime it packages, so the other processor's needs emulation.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { productVersion } = require("../lib/product-info.js");

const root = path.resolve(__dirname, "..");
const ARCHITECTURES = ["x64", "arm64"];

function run(command, args) {
    const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${path.basename(command)} failed (exit ${result.status}).`);
}

function main(arch = process.arch) {
    if (process.platform !== "linux") throw new Error("Build the Linux download on Linux.");
    if (!ARCHITECTURES.includes(arch)) throw new Error(`Unknown processor "${arch}". Use ${ARCHITECTURES.join(" or ")}.`);
    const name = `EarsMixer-${productVersion()}-linux-${arch}`;
    const out = path.join(root, "dist", "linux");
    const folder = path.join(out, name);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });

    // Keep downloaded packaging runtimes with the ignored build outputs.
    process.env.PKG_CACHE_PATH ||= path.join(root, "dist", "pkg-cache");
    run("npm", ["run", "build"]);
    run(process.execPath, [require.resolve("@yao-pkg/pkg/lib-es5/bin.js"),
        "tools/linux-launcher.cjs", "--config", "package.json", "--targets", `node22-linux-${arch}`,
        "--output", path.join(folder, "earsmixer")]);

    for (const [file, mode] of [["install.sh", 0o755], ["earsmixer.service", 0o644]]) {
        fs.copyFileSync(path.join(root, "linux", file), path.join(folder, file));
        fs.chmodSync(path.join(folder, file), mode);
    }
    fs.copyFileSync(path.join(root, "LICENSE"), path.join(folder, "LICENSE"));

    const archive = path.join(root, "dist", `${name}.tar.gz`);
    run("tar", ["-C", out, "--owner=0", "--group=0", "-czf", archive, name]);
    console.log(`Linux download: ${archive}`);
}

try { main(process.argv[2]); }
catch (error) { console.error(error.message); process.exitCode = 1; }
