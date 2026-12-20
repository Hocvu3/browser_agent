// Copies bridge/fastagent-bridge.mjs into each integration that ships it, and writes the bridge's
// version into their manifests. Run after changing the bridge: npm run bridge:sync
// (test/unit/integrations.test.ts fails while a copy is stale).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "bridge", "fastagent-bridge.mjs");
const version = JSON.parse(fs.readFileSync(path.join(root, "bridge", "package.json"), "utf8")).version;

export const COPIES = ["integrations/claude-code/server/fastagent-bridge.mjs"];
// The Claude Desktop extension takes the bridge straight from bridge/ when packed (npm run mcpb).
export const MANIFESTS = ["integrations/claude-code/.claude-plugin/plugin.json", "integrations/claude-desktop/manifest.json"];

for (const rel of COPIES) {
  const dst = path.join(root, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log(`copied → ${rel}`);
}
for (const rel of MANIFESTS) {
  const p = path.join(root, rel);
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  if (j.version !== version) {
    j.version = version;
    fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
    console.log(`version ${version} → ${rel}`);
  }
}
