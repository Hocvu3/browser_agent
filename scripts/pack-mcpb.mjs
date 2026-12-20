// Builds the Claude Desktop extension: .output/fastagent-<version>.mcpb, a zip of
// integrations/claude-desktop (manifest.json, icon.png) plus the bridge as server/fastagent-bridge.mjs.
// npm run mcpb, then open the file in Claude Desktop (or drag it onto Settings → Extensions).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "integrations", "claude-desktop");
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
const version = JSON.parse(fs.readFileSync(path.join(root, "bridge", "package.json"), "utf8")).version;
if (manifest.version !== version) {
  console.error(`manifest.json is ${manifest.version}, the bridge is ${version}: run npm run bridge:sync first.`);
  process.exit(1);
}

const file = (p) => new Uint8Array(fs.readFileSync(p));
const zip = zipSync(
  {
    "manifest.json": file(path.join(dir, "manifest.json")),
    "icon.png": [file(path.join(dir, "icon.png")), { level: 0 }],
    "server/fastagent-bridge.mjs": file(path.join(root, "bridge", "fastagent-bridge.mjs")),
  },
  { level: 9 },
);
const out = path.join(root, ".output", `fastagent-${version}.mcpb`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, zip);
console.log(`${path.relative(root, out)} (${(zip.length / 1024).toFixed(1)} kB)`);
