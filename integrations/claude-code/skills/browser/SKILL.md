---
name: browser
description: Use the user's own Chrome through FastAgent (the fastagent MCP tools) for web tasks that need their logins, the page they have open, or a real browser, such as filling a form, checking a site they're signed in to, or reading what's on their screen.
---

# Working in the browser with FastAgent

The `fastagent` tools act in the user's own Chrome, through the FastAgent extension. By default you work in a FastAgent window of your own, so the user's tabs stay untouched. Pass `use_current_tab: true` only when the user means the page they have open.

## Pick the tool

- **`fastagent_run`**: for a whole task ("find the price of X on Y", "fill this form and stop before sending"). FastAgent runs it with the user's own model and returns a summary. This is the cheapest way: you don't read pages yourself. State the task fully: the site, the data, and whether to submit.
- **`page_state`** then **`act`**: when you need control step by step. `page_state` lists elements with refs (`[12] button "Next"`), and `act` runs actions on those refs, returning what changed. Neither uses a model call.
- **`read_text`**: the readable text of the page, to extract from (articles, results, tables).
- **`fastagent_quiz`**: answer the quiz or form on the user's current screen. It never presses Next or Submit.

## Rules

- Calls run one at a time. Wait for each to finish.
- The first call asks the user to allow you in FastAgent. If a call is declined, say so; don't retry in a loop.
- FastAgent asks the user before anything that submits, sends, pays or deletes. Don't try to get around that.
- Don't put passwords or card numbers in a task. The user is already signed in in their Chrome.
- If a tool says the bridge is "not installed" or FastAgent is "not connected", follow its message or use the `setup` skill.
