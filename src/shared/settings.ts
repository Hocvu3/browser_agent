// User settings, stored in chrome.storage.local (keys never leave the browser
// except to the provider they belong to).

import type { ProviderConfig } from "../core/llm/types";

/** A model the user saved and can pick in the side panel (like "Opus" / "Sonnet"). */
export interface ModelEntry {
  id: string;
  /** Name shown in the picker. */
  label: string;
  providerId: string;
  model: string;
  /** Reasoning effort to request ("default" = don't send anything). */
  reasoning?: "default" | "off" | "low" | "high";
}

export type ThemeMode = "auto" | "dark" | "light";

export interface Settings {
  providers: ProviderConfig[];
  models: ModelEntry[];
  /** The model every request uses. Picked by the user; never switched automatically. */
  activeModelId: string;
  /** CDP (chrome.debugger) driver: fallback when synthetic events fail, always, or never. */
  cdpMode: "fallback" | "always" | "off";
  /** Click the final submit button without asking. */
  /** Ask before clicks that look like pay / buy / delete / send. */
  /** Offer the screenshot tool to the general agent. */
  vision: boolean;
  /** Quiet window used to decide that the page has settled after an action. */
  settleMs: number;
  temperature: number;
  /** auto = follow the colours of the site in the active tab. */
  theme: ThemeMode;
  language: "vi" | "en";
}

export const DEFAULT_SETTINGS: Settings = {
  providers: [
    {
      id: "p_9router",
      name: "9router",
      preset: "custom",
      protocol: "openai",
      baseUrl: "http://localhost:20128/v1",
      apiKey: "",
    },
  ],
  models: [
    { id: "m_turbo", label: "9Router Turbo", providerId: "p_9router", model: "9Router_Turbo", reasoning: "default" },
    { id: "m_normal", label: "9Router Normal", providerId: "p_9router", model: "9Router_Normal", reasoning: "default" },
  ],
  activeModelId: "m_turbo",
  cdpMode: "fallback",
  vision: true,
  settleMs: 200,
  temperature: 0.2,
  theme: "auto",
  language: "vi",
};

const KEY = "fa_settings";

/** Settings saved by v0.1 had fast/smart roles: turn them into model entries. */
function migrate(s: Record<string, unknown>): Partial<Settings> {
  const roles = s.roles as Record<string, { providerId: string; model: string }> | undefined;
  if (roles && !Array.isArray(s.models)) {
    const models: ModelEntry[] = [];
    for (const [k, t] of Object.entries(roles)) {
      if (t?.model && !models.some((m) => m.providerId === t.providerId && m.model === t.model)) {
        models.push({ id: `m_${k}`, label: t.model, providerId: t.providerId, model: t.model, reasoning: "default" });
      }
    }
    if (models.length) {
      s.models = models;
      s.activeModelId = models[0].id;
    }
  }
  delete s.roles;
  delete s.answerWithSmart;
  delete s.recheckLowConfidence;
  delete s.maxSteps; // no step limit any more
  // Submit / pay / delete / send now follow the user's request (safety/intent.ts).
  delete s.autoSubmit;
  delete s.confirmSensitive;
  // The "9router" preset was folded into the generic OpenAI-compatible one.
  if (Array.isArray(s.providers)) s.providers = (s.providers as ProviderConfig[]).map((p) => (p.preset === "9router" ? { ...p, preset: "custom" } : p));
  return s as Partial<Settings>;
}

export function normalizeSettings(raw: unknown): Settings {
  const s = migrate({ ...((raw as Record<string, unknown>) || {}) });
  const out: Settings = { ...DEFAULT_SETTINGS, ...s };
  if (!out.models.length) out.models = DEFAULT_SETTINGS.models;
  if (!out.models.some((m) => m.id === out.activeModelId)) out.activeModelId = out.models[0].id;
  return out;
}

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get(KEY);
  return normalizeSettings(got[KEY]);
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: s });
}

export function activeModel(s: Settings): ModelEntry | undefined {
  return s.models.find((m) => m.id === s.activeModelId) || s.models[0];
}

export function onSettingsChanged(cb: (s: Settings) => void): () => void {
  const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[KEY]) void loadSettings().then(cb);
  };
  chrome.storage.onChanged.addListener(fn);
  return () => chrome.storage.onChanged.removeListener(fn);
}
