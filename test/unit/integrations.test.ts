// The Claude Code plugin ships its own copy of the bridge: it must match bridge/ (npm run bridge:sync).
// The Claude Desktop extension (.mcpb) packs bridge/ itself; only its version must match.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");
// CRLF → LF: a Windows checkout may have either.
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const json = (rel: string) => JSON.parse(read(rel));
const version = json("bridge/package.json").version;

describe("integrations", () => {
  it("the bridge's VERSION matches its package.json", () => {
    expect(read("bridge/fastagent-bridge.mjs")).toContain(`const VERSION = "${version}"`);
  });

  it("Claude Code plugin: same bridge, same version, MCP server points at it", () => {
    expect(read("integrations/claude-code/server/fastagent-bridge.mjs")).toBe(read("bridge/fastagent-bridge.mjs"));
    expect(json("integrations/claude-code/.claude-plugin/plugin.json")).toMatchObject({ name: "fastagent", version });
    const server = json("integrations/claude-code/.mcp.json").mcpServers.fastagent;
    expect(server).toEqual({ command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/server/fastagent-bridge.mjs", "--mcp"] });
    for (const s of ["setup", "browser"]) expect(read(`integrations/claude-code/skills/${s}/SKILL.md`)).toMatch(/^---\nname: \S+\ndescription: .{20,}\n---/);
  });

  it("Claude Desktop extension: same version, runs the bridge it packs", () => {
    const m = json("integrations/claude-desktop/manifest.json");
    expect(m).toMatchObject({ manifest_version: "0.3", name: "fastagent", version, icon: "icon.png" });
    expect(m.server).toEqual({
      type: "node",
      entry_point: "server/fastagent-bridge.mjs",
      mcp_config: { command: "node", args: ["${__dirname}/server/fastagent-bridge.mjs", "--mcp"] },
    });
    expect(fs.existsSync(path.join(root, "integrations/claude-desktop/icon.png"))).toBe(true);
    expect(read("scripts/pack-mcpb.mjs")).toContain('"server/fastagent-bridge.mjs"');
  });

  it("marketplace lists the plugin from its folder", () => {
    const m = json(".claude-plugin/marketplace.json");
    expect(m.plugins).toEqual([expect.objectContaining({ name: "fastagent", source: "./integrations/claude-code" })]);
    expect(fs.existsSync(path.join(root, "integrations/claude-code/.claude-plugin/plugin.json"))).toBe(true);
  });
});
