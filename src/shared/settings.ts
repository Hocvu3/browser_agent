// User settings, stored in chrome.storage.local (keys never leave the browser
// except to the provider they belong to).

import type { ProviderConfig } from "../core/llm/types";
import { browserLang } from "./i18n";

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
  /** Offer the screenshot tool to the general agent. */
  vision: boolean;
  /** Quiet window used to decide that the page has settled after an action. */
  settleMs: number;
  /** Quiz mode: send short notes of the earlier screens, for questions that refer back. */
  quizMemory: boolean;
  /** Other agents (Claude Code, Cursor…) may use FastAgent through the local bridge (MCP). */
  externalAgents: boolean;
  /** Agents (by the name they give) the user allowed for good: no card when they connect. */
  trustedAgents: string[];
  /** Where other agents work: a FastAgent window of their own, or the user's own tab (to watch it). */
  agentWorkspace: "window" | "tab";
  /** Quiz mode: the how-to card was dismissed. */
  quizGuideSeen: boolean;
  /** Last chosen mode in the chat. */
  mode: "agent" | "quiz";
  temperature: number;
  /** auto = follow the colours of the site in the active tab. */
  theme: ThemeMode;
  language: "vi" | "en";
}

/** A fresh install starts empty: the user adds their own providers and models. */
export const DEFAULT_SETTINGS: Settings = {
  providers: [],
  models: [],
  activeModelId: "",
  cdpMode: "fallback",
  vision: true,
  settleMs: 200,
  quizMemory: true,
  externalAgents: false,
  trustedAgents: [],
  agentWorkspace: "window",
  quizGuideSeen: false,
  mode: "agent",
  temperature: 0.2,
  theme: "auto",
  language: browserLang(),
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
  // Preset names were shortened ("Ollama (local)" → "Ollama"): rename providers still called the old way.
  const RENAMED: Record<string, string> = { "OpenAI-compatible (9router, custom)": "OpenAI-compatible", "Ollama (local)": "Ollama", "LM Studio (local)": "LM Studio", "Google Gemini": "Gemini" };
  if (Array.isArray(s.providers)) s.providers = (s.providers as ProviderConfig[]).map((p) => (RENAMED[p.name] ? { ...p, name: RENAMED[p.name] } : p));
  dropSample(s);
  return s as Partial<Settings>;
}

/**
 * Older versions shipped a sample provider ("9router", no key) and two sample models. Remove them
 * while still untouched: a provider with an API key, or a renamed / edited model, is the user's own.
 */
function dropSample(s: Record<string, unknown>): void {
  if (!Array.isArray(s.providers)) return;
  const providers = s.providers as ProviderConfig[];
  const sample = providers.find((p) => p.id === "p_9router" && !p.apiKey && p.baseUrl === "http://localhost:20128/v1");
  if (!sample) return;
  s.providers = providers.filter((p) => p !== sample);
  const SAMPLE_MODELS: Record<string, [string, string]> = { m_turbo: ["9Router Turbo", "9Router_Turbo"], m_normal: ["9Router Normal", "9Router_Normal"] };
  if (Array.isArray(s.models)) {
    s.models = (s.models as ModelEntry[]).filter((m) => {
      const want = SAMPLE_MODELS[m.id];
      return !(want && m.providerId === sample.id && m.label === want[0] && m.model === want[1]);
    });
  }
}

export function normalizeSettings(raw: unknown): Settings {
  const s = migrate({ ...((raw as Record<string, unknown>) || {}) });
  const out: Settings = { ...DEFAULT_SETTINGS, ...s };
  if (out.language !== "vi" && out.language !== "en") out.language = browserLang();
  if (!out.models.some((m) => m.id === out.activeModelId)) out.activeModelId = out.models[0]?.id || "";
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
