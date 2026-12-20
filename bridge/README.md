# fastagent-mcp

Use **FastAgent** — an AI agent in your own Chrome, with your own model — from other agents (Claude Code, Cursor, Codex, Kilo Code, Claude Desktop, Windsurf…) over **MCP**.

The other agent hands FastAgent a whole browser task (`fastagent_run`); FastAgent does it in your real Chrome (your logins) with the model you set in FastAgent, and returns what it did and what it cost. The calling agent doesn't read pages itself, so it spends almost no tokens on the web.

```
agent ──MCP──▶ fastagent-mcp ──local pipe──▶ fastagent-mcp (started by Chrome) ──native messaging──▶ FastAgent
```

Nothing runs on a server: this is one file, no dependencies, Node 18+.

## Set up

1. Install the FastAgent extension and open its panel → ⚙ Settings → **MCP**. Copy the extension id shown there.
2. Register the bridge with Chrome / Edge (once):

   ```sh
   npx -y fastagent-mcp install <extension-id>
   ```

   It copies the bridge to a folder of your own (`%LOCALAPPDATA%\FastAgent` or `~/.fastagent`), registers it for Chrome, Edge and Chromium, and **prints the config for each agent** with your paths filled in.
3. In FastAgent → Settings → **MCP**, turn on *Let other agents use FastAgent* (Chrome asks for one permission). Keep the panel open.
4. Add the printed config to your agent. For Claude Code:

   ```sh
   claude mcp add --scope user fastagent -- node "<folder>/fastagent-bridge.mjs" --mcp
   ```

   Cursor: open the `cursor://` link it prints (or press **Add to Cursor** in FastAgent → Settings → MCP). Claude Code also has a plugin: `/plugin install fastagent --marketplace Hocvu3/browser_agent`.

The first time an agent connects, FastAgent shows a card in its chat: **Allow**, **Always allow**, or **Decline**.

## Tools

| Tool | Does | Uses FastAgent's model |
|---|---|---|
| `fastagent_run {task, url?, use_current_tab?}` | A whole task, in a FastAgent window of its own; returns the result, model calls and tokens | yes (few calls) |
| `fastagent_quiz {note?}` | Answers the question(s) on the user's screen | yes (one call) |
| `page_state {use_current_tab?}` | The page as compact text with element refs | no |
| `read_text {max_chars?, use_current_tab?}` | The page's readable text | no |
| `act {actions, use_current_tab?}` | Click / type / select / scroll… by ref; returns what changed | no |

FastAgent always asks the user before a step that submits, sends, pays or deletes.

## Commands

```sh
npx fastagent-mcp install <id> [more ids]   # register with Chrome / Edge / Chromium
npx fastagent-mcp uninstall                 # remove it
node <folder>/fastagent-bridge.mjs --mcp    # the MCP server (stdio) your agent starts
node <folder>/fastagent-bridge.mjs --http   # the same over HTTP on 127.0.0.1, for agents that only take a URL
```

## Safety

- Off until the user turns it on in FastAgent; every agent that connects needs the user's OK.
- Only programs running as the same OS user can reach the bridge (a random token in a private folder, HMAC handshake; the HTTP mode needs a bearer token and refuses other origins).
- Another agent's words never count as the user's: submit / send / pay / delete always ask, and no password is typed.

MIT.
