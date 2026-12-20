import { defineConfig } from "wxt";
import preact from "@preact/preset-vite";
import { resolve } from "node:path";

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: "src",
  outDir: ".output",
  manifest: {
    name: "FastAgent",
    short_name: "FastAgent",
    description: "AI browser agent with your own model. Fast, with few requests.",
    minimum_chrome_version: "116",
    permissions: ["sidePanel", "storage", "unlimitedStorage", "scripting", "tabs", "activeTab", "webNavigation", "debugger"],
    host_permissions: ["<all_urls>"],
    // Asked for only when the user turns on Settings → Agents (other agents over MCP).
    optional_permissions: ["nativeMessaging"],
    action: { default_title: "FastAgent (Alt+Shift+F)" },
    commands: {
      _execute_action: { suggested_key: { default: "Alt+Shift+F" }, description: "Open FastAgent" },
    },
  },
  // `npm run dev` opens Chrome with the extension loaded (needs the web-ext dev dependency).
  // The profile is kept in .wxt/chrome-data so settings (API keys, models) survive restarts.
  webExt: {
    chromiumProfile: resolve(".wxt/chrome-data"),
    keepProfileChanges: true,
  },
  vite: () => ({ plugins: [preact()] }),
});
