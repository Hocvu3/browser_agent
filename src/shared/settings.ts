// User settings, stored in chrome.storage.local (keys never leave the browser
// except to the provider they belong to).

import type { ProviderConfig } from "../core/llm/types";

export type ModelRole = "fast" | "smart";

export interface RoleTarget {
  providerId: string;
  model: string;
}

export interface Settings {
  providers: ProviderConfig[];
  roles: Record<ModelRole, RoleTarget>;
  /** CDP (chrome.debugger) driver: fallback when synthetic events fail, always, or never. */
  cdpMode: "fallback" | "always" | "off";
  /** Answer quiz questions with the smart model instead of the fast one. */
  answerWithSmart: boolean;
  /** Re-ask the smart model for answers the fast model was unsure about. */
  recheckLowConfidence: boolean;
  /** Click the final submit button without asking. */
  autoSubmit: boolean;
  /** Ask before clicks that look like pay / buy / delete / send. */
  confirmSensitive: boolean;
  /** Offer the screenshot tool to the general agent. */
  vision: boolean;
  maxSteps: number;
  /** Quiet window used to decide that the page has settled after an action. */
  settleMs: number;
  temperature: number;
  language: "vi" | "en";
}

export const DEFAULT_SETTINGS: Settings = {
  providers: [
    {
      id: "p_9router",
      name: "9router",
      preset: "9router",
      protocol: "openai",
      baseUrl: "http://localhost:20128/v1",
      apiKey: "",
    },
  ],
  roles: {
    fast: { providerId: "p_9router", model: "9Router_Turbo" },
    smart: { providerId: "p_9router", model: "9Router_Normal" },
  },
  cdpMode: "fallback",
  answerWithSmart: false,
  recheckLowConfidence: true,
  autoSubmit: false,
  confirmSensitive: true,
  vision: true,
  maxSteps: 40,
  settleMs: 200,
  temperature: 0.2,
  language: "vi",
};

const KEY = "fa_settings";

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get(KEY);
  const s = got[KEY] as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(s || {}), roles: { ...DEFAULT_SETTINGS.roles, ...(s?.roles || {}) } };
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: s });
}

export function onSettingsChanged(cb: (s: Settings) => void): () => void {
  const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[KEY]) void loadSettings().then(cb);
  };
  chrome.storage.onChanged.addListener(fn);
  return () => chrome.storage.onChanged.removeListener(fn);
}
