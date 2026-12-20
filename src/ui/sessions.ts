// Chat sessions kept in chrome.storage.local, for the history list (clock icon).

import type { Msg } from "../core/llm/types";
import type { AttachmentChip } from "../shared/attachments";

export type StoredItem =
  | { kind: "user"; text: string; files?: AttachmentChip[] }
  | { kind: "assistant" | "question" | "error" | "metrics"; text: string }
  | { kind: "step"; text: string; ok?: boolean; icon?: string; /** A window to show (an agent's own window): a "Show" button. */ windowId?: number }
  | { kind: "quiz"; result: "ok" | "empty" | "bad"; text: string }
  | { kind: "confirm"; text: string; answered?: boolean }
  | { kind: "choice"; question: string; options: string[]; multi?: boolean; answer?: string[] | null; answered?: boolean };

export interface Session {
  id: string;
  title: string;
  url?: string;
  createdAt: number;
  updatedAt: number;
  items: StoredItem[];
  /** Model-facing history so a reopened chat continues with context. */
  history: Msg[];
}

const KEY = "fa_sessions";
const MAX = 100;

export const newSessionId = () => `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function all(): Promise<Session[]> {
  const r = await chrome.storage.local.get(KEY);
  return (r[KEY] as Session[] | undefined) || [];
}

export const sessions = {
  async list(): Promise<Session[]> {
    return (await all()).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async get(id: string): Promise<Session | undefined> {
    return (await all()).find((s) => s.id === id);
  },
  async save(s: Session): Promise<void> {
    // Images (screenshots, attached pictures) are large: the saved history keeps only a note.
    const history = s.history.map((m) => (m.images ? { ...m, images: undefined, content: `${m.content}\n[image removed]` } : m));
    const list = (await all()).filter((x) => x.id !== s.id);
    list.push({ ...s, history });
    list.sort((a, b) => b.updatedAt - a.updatedAt);
    await chrome.storage.local.set({ [KEY]: list.slice(0, MAX) });
  },
  async remove(id: string): Promise<void> {
    await chrome.storage.local.set({ [KEY]: (await all()).filter((x) => x.id !== id) });
  },
  async clear(): Promise<void> {
    await chrome.storage.local.remove(KEY);
  },
};
