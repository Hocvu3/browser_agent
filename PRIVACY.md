# FastAgent Privacy Policy

_Last updated: 2026-12-18_

FastAgent is a browser extension that operates web pages for you using an AI model provider that **you** configure.

## What the extension stores

- **Settings and API keys** you enter are stored only in your browser (`chrome.storage.local`). They are never sent to the extension's developer. The optional "Chuyển cấu hình" export produces a string encrypted with your passphrase (AES-256-GCM, PBKDF2-SHA256); it is created and decrypted locally and never uploaded.
- **Learnt page layouts** (CSS selectors and flags such as "this site needs a Next button") are stored locally per website, so later visits need fewer model calls. You can view and delete them in the Sites tab.
- Chat history lives in the open side panel only and is discarded when the panel closes.

## What is sent, and to whom

Only when you run a task, the extension sends the following to **the AI provider you configured** (for example your own 9router server, OpenAI, Anthropic, OpenRouter, Groq, Google, DeepSeek, or a local model):

- your request,
- a compact text description of the page the task works on (visible text and controls), and, if you enabled it, a screenshot of the visible page,
- files you attach to a message yourself (images, and the text of PDF, Office and text files). These files are read inside the extension; they are sent only to that provider, with the message.

Requests go directly from your browser to that provider and are governed by the provider's own privacy policy. The developer of FastAgent runs no servers, collects no analytics or telemetry, and receives none of your data.

Password, card-number and one-time-code fields are never read: only whether they are filled. The agent types into them only a value you wrote yourself in the chat.

## Permissions

The extension needs access to the pages you ask it to work on (to read and operate them) and uses Chrome's debugger interface only during a task you started, to send real input events to that tab. See the store listing for the full list.

## Data sale and use

No data is sold, transferred to third parties (other than the AI provider you choose), or used for any purpose unrelated to performing your tasks.

## Contact

Open an issue at https://github.com/Hocvu3/browser_agent.
