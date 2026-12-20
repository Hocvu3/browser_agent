---
name: setup
description: Set up the FastAgent browser bridge on this computer (once), or fix it when a fastagent tool says the bridge is not installed or FastAgent is not connected.
---

# Set up FastAgent

FastAgent is a Chrome extension. Its tools reach Chrome through a small bridge that Chrome starts. The bridge is registered once per computer.

1. **Extension id.** Ask the user to open the FastAgent panel in Chrome (toolbar button or Alt+Shift+F), then go to Settings → Agents and copy the extension id (32 letters a–p). If FastAgent isn't installed, point them to https://github.com/Hocvu3/browser_agent.

2. **Register the bridge.** The bridge ships with this plugin at `server/fastagent-bridge.mjs`, two folders up from this skill's base directory. Run it with Node 18+ on the PATH:

   ```sh
   node "<plugin root>/server/fastagent-bridge.mjs" install <extension-id>
   ```

   It copies itself into a private folder (`%LOCALAPPDATA%\FastAgent` or `~/.fastagent`) and registers that copy with Chrome, Edge and Chromium. Plugin updates don't move it. Ignore the config snippets it prints: this plugin already adds the MCP server.

3. **Turn it on in Chrome.** In FastAgent → Settings → Agents, turn on "Let other agents use FastAgent". If it asks for the "native messaging" permission, accept; the panel reloads by itself.

4. **Check.** Call the `page_state` tool. The first time, FastAgent shows a card asking the user to allow "Claude Code". They can choose "Always allow". After that, the tool returns the page as text.

If something fails:

- "not installed": step 2 wasn't run, or `uninstall` was run.
- "not connected": the panel is closed or the switch in step 3 is off.
- "doesn't match the one FastAgent started": run step 2 again (the bridge was updated).
- Chrome says the host isn't found: run step 2 again, then fully restart Chrome.
