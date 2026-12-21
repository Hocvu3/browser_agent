# ⚡ FastAgent

**English** | [Tiếng Việt](README.vi.md)

[![Release](https://img.shields.io/github/v/release/Hocvu3/browser_agent)](https://github.com/Hocvu3/browser_agent/releases/latest) [![npm](https://img.shields.io/npm/v/fastagent-mcp?label=fastagent-mcp)](https://www.npmjs.com/package/fastagent-mcp) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A browser agent for Chrome / Edge that runs on **your own model** (BYOK). FastAgent works right in the tab you have open, on the sites you are already signed in to, and makes **as few model calls as it can**.

- **Agent mode:** clicks (double, triple, right, middle, with Ctrl / Shift), types, selects, drags (onto an element or a spot), uploads files (into a field, through an upload button or onto a drop zone), scrolls and zooms, opens and switches tabs, reads and summarizes pages, looks things up across sites, fills forms. The page's own alert / confirm / prompt never stall it. It always asks you before it submits, sends, pays or deletes.
- **Quiz mode:** answers every question on the screen in **one model call**, and never presses Next or Submit.
- **Any model:** OpenRouter, OpenAI, Anthropic, Gemini, Groq, DeepSeek, Ollama, LM Studio, 9router, and any OpenAI-compatible endpoint. Your keys stay in your browser; no server in between.
- **Usable by other agents (MCP):** Claude Code, Cursor, Claude Desktop… hand browser work to FastAgent, which does it with your model.
- Attach images, PDF, Word, Excel, PowerPoint; a prompt queue; a panel per tab; English / Vietnamese UI; theme that follows the site.

## Install

**Ready to use:** download `fastagent-<version>-chrome.zip` from [Releases](https://github.com/Hocvu3/browser_agent/releases/latest), unzip it into a folder you'll keep, open `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick that folder. Step-by-step guide with screenshots: **[docs/INSTALL.md](docs/INSTALL.md)** (Vietnamese).

**From source** (Node.js 18+):

```bash
npm install
npm run build        # then Load unpacked the .output/chrome-mv3 folder
```

Then: press ⚡ (or **Alt+Shift+F**) to open the panel → ⚙ **Settings** → **Providers**: add a key → **Models**: add a model → back to the chat, type what you need done.

## Use it from Claude Code, Cursor, Claude Desktop

```bash
npx -y fastagent-mcp install <extension-id>     # once per computer; the id is in Settings → MCP
```

Then turn on **Let other agents use FastAgent** in Settings → MCP, and add it to your agent:

| Agent | How |
|---|---|
| Claude Code | `/plugin install fastagent --marketplace Hocvu3/browser_agent` |
| Cursor | The **Add to Cursor** button in Settings → MCP |
| Claude Desktop | Open `fastagent-<version>.mcpb` from [Releases](https://github.com/Hocvu3/browser_agent/releases/latest) |
| Others | Copy the JSON in Settings → MCP |

Tools: `fastagent_run` (hand over a whole task), `fastagent_quiz`, `page_state`, `read_text`, `act`. Details: [docs/MCP.md](docs/MCP.md) (Vietnamese) and the [fastagent-mcp README](bridge/README.md) (English).

## Why so few calls

| Technique | Effect |
|---|---|
| The page state goes along as compact text; after each step, only **what changed** | The first call can already act; fewer tokens |
| One call returns **a batch of actions**, each run as soon as it has streamed | Fewer round trips |
| History is append-only with checkpoints; one cache key per chat | High prompt-cache hit rate |
| Real input (CDP) turns on by itself when a page ignores simulated events | Works on sites that block bots |

## Docs

All in Vietnamese for now.

- [docs/INSTALL.md](docs/INSTALL.md): installing on another computer, with screenshots.
- [docs/GUIDE.md](docs/GUIDE.md): using Agent, Quiz, attachments; troubleshooting.
- [docs/MCP.md](docs/MCP.md): MCP for Claude Code, Cursor, Claude Desktop, Codex, Kilo; HTTP.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): architecture, extending, tests and evals.
- [docs/PUBLISHING.md](docs/PUBLISHING.md): releasing to the Chrome Web Store, npm, GitHub Releases.
- [PLAN.md](PLAN.md): plan and design decisions. [PRIVACY.md](PRIVACY.md): privacy policy.

## Development

| Command | Does |
|---|---|
| `npm run dev` | Dev build with HMR |
| `npm run build` / `npm run zip` | Build / zip |
| `npm run compile` · `npm test` | Type-check · unit tests (Vitest) |
| `npm run test:e2e` | E2E on mock sites with a mock LLM (`LLM=9router ROUTER_KEY=…` for a real model) |
| `npm run fixtures` | Serve the mock sites at http://localhost:5173 |
| `npm run bridge:sync` · `npm run mcpb` | Sync the bridge into the plugin · pack the Claude Desktop extension |

## License and credits

[MIT](LICENSE). Provider logos from [@lobehub/icons](https://github.com/lobehub/lobe-icons) (MIT); logos and brand names belong to their owners and are used only to identify providers. PDF reading by [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0), Office files by [fflate](https://github.com/101arrowz/fflate) (MIT).
