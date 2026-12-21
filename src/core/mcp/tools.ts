// The tools other agents see over MCP. The bridge asks the extension for this list (tools/list),
// so a new or changed tool needs no new bridge install.

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const CURRENT_TAB = {
  type: "boolean",
  description: "Work on the user's own tab (the one with the FastAgent panel) instead of your own FastAgent window. Only when the user asks about the page they are on.",
};

export const MCP_TOOLS: McpTool[] = [
  {
    name: "fastagent_run",
    description:
      "Hand a whole browser task to FastAgent, which does it in the user's own Chrome (their logins) with the user's own model, and returns what it did and what it cost. Cheapest way to get web work done: you don't read pages yourself. It works in a FastAgent window of its own (starting from the page the user is on, or `url`), so the user's tabs stay untouched. Say the task fully (site, data, whether to submit). FastAgent always asks the user before it submits, sends, pays or deletes.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: 'What to do, e.g. "Fill the contact form with name A, email b@c.d, and stop before sending".' },
        url: { type: "string", description: "Optional: open this http(s) URL first." },
        use_current_tab: CURRENT_TAB,
      },
      required: ["task"],
    },
  },
  {
    name: "fastagent_quiz",
    description: "Answer the quiz / test / form question(s) on the user's current screen in one model call (FastAgent never presses Next or Submit). Returns the answers it chose.",
    inputSchema: { type: "object", properties: { note: { type: "string", description: 'Optional instruction, e.g. "only tell me the answers, don\'t fill".' } } },
  },
  {
    name: "page_state",
    description: "The page in your FastAgent window as compact text: interactive elements with refs ([12] button \"Next\"), headings and text. Use the refs with act. No model call.",
    inputSchema: { type: "object", properties: { use_current_tab: CURRENT_TAB } },
  },
  {
    name: "read_text",
    description: "The readable text of the page in your FastAgent window (articles, results, tables), to read or extract from. No model call.",
    inputSchema: { type: "object", properties: { max_chars: { type: "integer", description: "Default 15000, at most 40000." }, use_current_tab: CURRENT_TAB } },
  },
  {
    name: "act",
    description:
      'Run browser actions in order in your FastAgent window and get back what changed on the page. Actions: {"do":"click","ref":12} | {"do":"type","ref":5,"text":"…","submit":false} | {"do":"select","ref":7,"value":"…"} | {"do":"check","ref":3,"on":true} | {"do":"press","keys":"Escape"} | {"do":"scroll","direction":"down"} | {"do":"hover","ref":4} | {"do":"dblclick","ref":4} | {"do":"triple_click","ref":4} | {"do":"right_click","ref":4} | {"do":"middle_click","ref":4} | {"do":"click","ref":4,"modifiers":["ctrl"]} | {"do":"drag","ref":3,"to_ref":7} | {"do":"zoom","ref":6,"direction":"in"} | {"do":"dialog","accept":false} | {"do":"navigate","url":"https://…"} | {"do":"back"} | {"do":"wait","ms":500}. Refs come from page_state (or the last act). Page dialogs (alert / confirm / prompt) are answered without blocking the page (alert OK; confirm and prompt Cancel unless "dialog" with accept true comes first). FastAgent asks the user before clicks that submit, send, pay or delete. No model call.',
    inputSchema: {
      type: "object",
      properties: { actions: { type: "array", items: { type: "object" }, minItems: 1 }, use_current_tab: CURRENT_TAB },
      required: ["actions"],
    },
  },
];
