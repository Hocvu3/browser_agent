import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AgentEvent } from "../core/agent/context";
import { AgentOrchestrator, type Mode } from "../core/agent/orchestrator";
import type { Settings } from "../shared/settings";
import { ChoiceCard, type ChoiceItem } from "./ChoiceCard";
import { Dropdown } from "./Dropdown";
import { IconCheck, IconClock, IconFile, IconListChecks, IconPaperclip, IconPencil, IconPlay, IconPlus, IconPointer, IconSend, IconSettings, IconStop, IconX, IconZap } from "./icons";
import { nextAfter, queued, queuedLabel, type Queued } from "./queue";
import { chip, FILES_ONLY_INSTRUCTION, formatSize, MAX_FILES, type Attachment, type AttachmentChip } from "../shared/attachments";
import { AttachError, readAttachment } from "./attach";
import { sessions, type Session } from "./sessions";
import { tr } from "../shared/i18n";
import { ProviderLogo } from "./logos";
import { hostLink, type AgentClient, type CallContext } from "../core/mcp/host-link";

type Item =
  | { kind: "user"; text: string; files?: AttachmentChip[] }
  | { kind: "assistant"; text: string }
  | { kind: "step"; text: string; ok?: boolean; icon?: string; image?: string; /** A window to show (an agent's own window): a "Show" button. */ windowId?: number }
  | { kind: "question"; text: string }
  | { kind: "error"; text: string }
  | { kind: "metrics"; text: string }
  /** The outcome of one press of Solve. */
  | { kind: "quiz"; result: "ok" | "empty" | "bad"; text: string }
  | { kind: "confirm"; text: string; resolve: (ok: boolean) => void; answered?: boolean; /** A third button, "Always allow": runs this, then allows. */ onAlways?: () => void }
  | ({ kind: "choice"; resolve: (answer: string[] | null) => void } & ChoiceItem);

const ICON: Record<string, string> = { act: "▸", read: "◉", llm: "✦", quiz: "✓", warn: "!" };

async function targetTabId(): Promise<number> {
  const q = new URLSearchParams(location.search).get("tabId");
  if (q) return Number(q);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab.");
  return tab.id;
}

/** Open a URL in the tab and wait until the new page has loaded (at most 20 s). */
async function openAndWait(tabId: number, url: string): Promise<void> {
  await chrome.tabs.update(tabId, { url });
  await loaded(tabId);
}

/** Wait until the tab's page has loaded (at most 20 s). */
async function loaded(tabId: number): Promise<void> {
  const t0 = Date.now();
  let seenLoading = false;
  while (Date.now() - t0 < 20_000) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return;
    if (tab.status === "loading") seenLoading = true;
    else if (seenLoading || Date.now() - t0 > 1500) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

function revive(items: Session["items"]): Item[] {
  // A saved confirm can no longer be answered: show it as already handled.
  return items
    .filter((it) => it.kind !== "metrics")
    .map((it) => (it.kind === "confirm" || it.kind === "choice" ? ({ ...it, answered: true, resolve: () => {} } as Item) : (it as Item)));
}

function toStored(items: Item[]): Session["items"] {
  // Screenshots are not kept in history (size).
  return items.map((it) => {
    if (it.kind === "confirm") return { kind: "confirm", text: it.text, answered: true };
    if (it.kind === "choice") return { kind: "choice", question: it.question, options: it.options, multi: it.multi, answer: it.answer, answered: true };
    if (it.kind === "step" && it.image) return { ...it, image: undefined };
    return it;
  });
}

/** A long message is cut to a few lines with a "Show more" toggle, as in Claude. */
function LongText({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (el && !open) setOver(el.scrollHeight > el.clientHeight + 2);
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [text, open]);
  return (
    <>
      <div ref={ref} class={`clamp ${open ? "open" : over ? "cut" : ""}`}>{text}</div>
      {(over || open) && (
        <button class="more" data-more onClick={() => setOpen(!open)}>
          {open ? tr("Thu gọn", "Show less") : tr("Xem thêm", "Show more")}
        </button>
      )}
    </>
  );
}

/** A file in the composer: being read, ready to send, or refused. */
interface Pending {
  id: string;
  name: string;
  size: number;
  att?: Attachment;
  error?: string;
}

/** Attachment chips: in the composer (removable) and in a sent message. */
function FileChips({ files, onRemove }: { files: (AttachmentChip & { id?: string; error?: string; reading?: boolean })[]; onRemove?: (id: string) => void }) {
  return (
    <div class="atts">
      {files.map((f, i) => {
        const x = onRemove && f.id && (
          <button class="x" title={tr("Bỏ file này", "Remove this file")} onClick={() => onRemove(f.id!)}>
            <IconX size={12} />
          </button>
        );
        if (f.thumb)
          return (
            <div key={f.id || i} class="att img" title={`${f.name} · ${f.meta || ""}`} data-att={f.name}>
              <img src={f.thumb} alt={f.name} />
              {x}
            </div>
          );
        return (
          <div key={f.id || i} class={`att file ${f.error ? "bad" : ""} ${f.reading ? "reading" : ""}`} title={f.error || f.name} data-att={f.name}>
            <span class="fi">{f.reading ? <span class="spin" /> : <IconFile size={16} />}</span>
            <span class="ft">
              <span class="fn">{f.name}</span>
              <span class="fm">{f.error ? f.error : f.reading ? tr("Đang đọc…", "Reading…") : [f.meta, formatSize(f.size)].filter(Boolean).join(" · ")}</span>
            </span>
            {x}
          </div>
        );
      })}
    </div>
  );
}

interface ChatProps {
  settings: Settings;
  session: Session;
  onPickModel: (id: string) => void;
  onPatchSettings: (p: Partial<Settings>) => void;
  onBusy: (busy: boolean) => void;
  onManageModels: () => void;
}

const modes = () => [
  { value: "agent" as const, label: "Agent", hint: tr("Mọi tác vụ: click, tra cứu, nhiều tab", "Any task: click, look up, several tabs"), icon: <IconPointer size={15} /> },
  { value: "quiz" as const, label: "Quiz", hint: tr("Bạn chuyển câu, agent giải từng câu", "You move on, the agent solves"), icon: <IconListChecks size={15} /> },
];

/** Quiz mode's live line: what the press of "Solve" under way is doing (the outcomes go in the chat). */
interface QuizLine {
  kind: "idle" | "busy" | "ok" | "empty" | "bad";
  text: string;
}

export function Chat({ settings, session, onPickModel, onPatchSettings, onBusy, onManageModels }: ChatProps) {
  const [items, setItems] = useState<Item[]>(() => revive(session.items));
  const [status, setStatus] = useState("");
  const [input, setInput] = useState("");
  const [mode, setModeState] = useState<Mode>(settings.mode === "quiz" ? "quiz" : "agent");
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const setMode = (m: Mode) => {
    setModeState(m);
    onPatchSettings({ mode: m });
  };
  const [quiz, setQuiz] = useState<QuizLine>({ kind: "idle", text: "" });
  const quizMode = mode === "quiz";
  const [busy, setBusy] = useState(false);
  const [atts, setAtts] = useState<Pending[]>([]);
  const [drag, setDrag] = useState(false);
  const attsRef = useRef<Pending[]>([]);
  attsRef.current = atts;
  const fileRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [queue, setQueue] = useState<Queued[]>([]);
  const queueRef = useRef<Queued[]>([]);
  const [paused, setPaused] = useState(false);
  /** The run under way was stopped by the user (the queue then waits). */
  const stopped = useRef(false);
  // The box is one line high and grows with the text (up to a few lines, then it scrolls). Empty,
  // it keeps its one line: measured while the panel slides open (nearly no width), the
  // placeholder would wrap into many lines and leave the box tall. Measured again whenever the
  // panel's width changes.
  const fit = () => {
    const el = taRef.current;
    if (!el) return;
    if (!el.value) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };
  useLayoutEffect(fit, [input, mode]);
  useEffect(() => {
    const el = taRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === w) return; // our own height change: nothing to do
      w = el.clientWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const streaming = useRef(false);

  const push = (it: Item) => setItems((xs) => [...xs, it]);

  const orch = useRef<AgentOrchestrator | null>(null);
  if (!orch.current) {
    orch.current = new AgentOrchestrator(
      settings,
      (e: AgentEvent) => onEvent(e),
      (text) => new Promise<boolean>((resolve) => push({ kind: "confirm", text, resolve })),
      (req) => new Promise<string[] | null>((resolve) => push({ kind: "choice", ...req, resolve })),
    );
    if (session.history.length) orch.current.restore(session.history);
  }
  const pageUrl = useRef(session.url);

  // The latest settings and saver, for handlers set once (an old copy would save old settings back).
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const patchRef = useRef(onPatchSettings);
  patchRef.current = onPatchSettings;

  /** While another agent's call runs: where its steps go (as MCP progress). */
  const external = useRef<((text: string) => void) | null>(null);

  function onEvent(e: AgentEvent) {
    if ((e.type === "status" || e.type === "step") && e.text) external.current?.(e.text);
    // Quiz mode: a live line while it works; each step and the outcome go in the chat, as in Agent mode.
    if (modeRef.current === "quiz") {
      if (e.type === "status") setQuiz({ kind: "busy", text: e.text });
      else if (e.type === "step") {
        setQuiz({ kind: "busy", text: e.text });
        push({ kind: "step", text: e.text, ok: e.ok, icon: e.icon, image: e.image });
      } else if (e.type === "done") {
        setQuiz({ kind: "idle", text: "" });
        push({ kind: "quiz", result: e.empty ? "empty" : "ok", text: e.summary });
      } else if (e.type === "error") {
        setQuiz({ kind: "idle", text: "" });
        push({ kind: "quiz", result: "bad", text: e.text });
      } else if (e.type === "metrics") onEventMetrics(e);
      return;
    }
    switch (e.type) {
      case "status":
        setStatus(e.text);
        break;
      case "assistant_delta":
        setItems((xs) => {
          const last = xs[xs.length - 1];
          if (streaming.current && last?.kind === "assistant") return [...xs.slice(0, -1), { ...last, text: last.text + e.text }];
          streaming.current = true;
          return [...xs, { kind: "assistant", text: e.text }];
        });
        break;
      case "assistant":
        streaming.current = false;
        setItems((xs) => {
          const last = xs[xs.length - 1];
          if (last?.kind === "assistant") return [...xs.slice(0, -1), { kind: "assistant", text: e.text || last.text }];
          return e.text ? [...xs, { kind: "assistant", text: e.text }] : xs;
        });
        break;
      case "step":
        streaming.current = false;
        setItems((xs) => {
          // drop an empty streamed bubble (model emitted only tool calls)
          const last = xs[xs.length - 1];
          const base = last?.kind === "assistant" && !last.text.trim() ? xs.slice(0, -1) : xs;
          return [...base, { kind: "step", text: e.text, ok: e.ok, icon: e.icon, image: e.image }];
        });
        break;
      case "question":
        push({ kind: "question", text: e.text });
        break;
      case "done":
        streaming.current = false;
        if (e.summary) push({ kind: "assistant", text: e.summary });
        break;
      case "error":
        push({ kind: "error", text: e.text });
        break;
      case "metrics":
        onEventMetrics(e);
        break;
    }
  }

  // Not shown in the panel; kept on the document for tests and debugging.
  function onEventMetrics(e: Extract<AgentEvent, { type: "metrics" }>) {
    document.documentElement.dataset.metrics = `${e.llmCalls} lượt gọi LLM · ${(e.ms / 1000).toFixed(1)}s · TTFT TB ${e.ttftAvg}ms · ${e.tokensIn}→${e.tokensOut} tokens`;
  }

  function addFiles(list: FileList | File[] | null | undefined) {
    const files = [...(list || [])];
    if (!files.length) return;
    const room = MAX_FILES - attsRef.current.filter((p) => !p.error).length;
    const added: Pending[] = files.map((f, i) => ({
      id: `f_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      name: f.name || "file",
      size: f.size,
      error: i >= room ? tr(`Tối đa ${MAX_FILES} file mỗi tin nhắn.`, `At most ${MAX_FILES} files per message.`) : undefined,
    }));
    attsRef.current = [...attsRef.current, ...added];
    setAtts(attsRef.current);
    added.forEach((p, i) => {
      if (p.error) return;
      readAttachment(files[i]).then(
        (att) => setAtts((xs) => xs.map((x) => (x.id === p.id ? { ...x, att } : x))),
        (e) => setAtts((xs) => xs.map((x) => (x.id === p.id ? { ...x, error: e instanceof AttachError ? e.message : tr(`${p.name}: không đọc được file.`, `${p.name}: couldn't read the file.`) } : x))),
      );
    });
  }

  // Drop files anywhere on the panel.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
      setDrag(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDrag(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDrag(false);
      addFiles(e.dataTransfer!.files);
    };
    document.addEventListener("dragenter", over);
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragenter", over);
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
    };
  }, []);

  useEffect(() => orch.current!.updateSettings(settings), [settings]);
  useEffect(() => onBusy(busy), [busy]);
  useEffect(() => {
    if (busy || !items.length) return;
    const u = items.find((it) => it.kind === "user");
    const first = (u?.kind === "user" && (u.text || u.files?.map((f) => f.name).join(", "))) || "Chat";
    void sessions.save({
      id: session.id,
      title: first.slice(0, 80),
      url: pageUrl.current,
      createdAt: session.createdAt,
      updatedAt: Date.now(),
      items: toStored(items),
      history: orch.current!.getHistory(),
    });
  }, [items, busy]);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [items, status, quiz]);
  useEffect(() => {
    const onMsg = (m: { __fa_event?: string }) => {
      if (m?.__fa_event === "stop") stop();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, []);

  const ready = atts.filter((p) => p.att).map((p) => p.att!);
  const reading = atts.some((p) => !p.att && !p.error);
  const canSend = !busy && !reading && (quizMode || !!input.trim() || ready.length > 0);
  // While the agent works, what you send waits in the queue and runs after it (Agent mode).
  const canQueue = busy && !quizMode && !reading && (!!input.trim() || ready.length > 0);

  /** A press of Solve is likely: connect to the model and ready the page before it comes. */
  function prepare() {
    if (busy) return;
    targetTabId().then((id) => orch.current?.prepare(id), () => {});
  }
  useEffect(() => {
    if (quizMode) prepare();
  }, [quizMode, settings.activeModelId]);

  /** Quiz: answer the questions on screen now. The note and the files stay for the next press. */
  async function solve() {
    if (!canSend) return;
    setBusy(true);
    // One entry per press in the chat: the note, or just "Solve".
    push({ kind: "user", text: input.trim() || tr("Giải câu này", "Solve") });
    setQuiz({ kind: "busy", text: tr("Đang đọc câu hỏi…", "Reading the questions…") });
    delete document.documentElement.dataset.metrics;
    try {
      const tabId = await targetTabId();
      await orch.current!.run(input.trim(), "quiz", tabId, ready);
    } catch (e) {
      setQuiz({ kind: "idle", text: "" });
      push({ kind: "quiz", result: "bad", text: String((e as Error).message) });
    } finally {
      setBusy(false);
    }
  }

  // Other agents (over MCP, through the bridge): asked about first, then each call shows in this chat.
  useEffect(() => {
    if (!settings.externalAgents) {
      void hostLink.setEnabled(false);
      return;
    }
    hostLink.setHandlers({ approve: approveAgent, call: externalCall });
    void hostLink.setEnabled(true);
    return () => hostLink.setHandlers(null);
  }, [settings.externalAgents]);

  /** Cards waiting for an answer, by agent name: an agent that opens several connections at once gets one card. */
  const asking = useRef(new Map<string, Promise<boolean>>());

  function approveAgent(c: AgentClient): Promise<boolean> {
    const pending = asking.current.get(c.name);
    if (pending) return pending;
    const p = askAgent(c).finally(() => asking.current.delete(c.name));
    asking.current.set(c.name, p);
    return p;
  }

  function askAgent(c: AgentClient): Promise<boolean> {
    const who = c.version ? `${c.name} ${c.version}` : c.name;
    // Allowed for good earlier: in, without a card (revoke in Settings → Agents).
    if (settingsRef.current.trustedAgents?.includes(c.name)) {
      push({ kind: "step", text: `🔌 ${tr(`${who} đã kết nối (tin cậy)`, `${who} connected (trusted)`)}`, icon: "read" });
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) =>
      push({
        kind: "confirm",
        text: tr(`🔌 ${who} (một chương trình trên máy này, qua MCP) muốn dùng FastAgent. Nó làm việc trong một cửa sổ FastAgent riêng; gửi, nộp, thanh toán vẫn hỏi bạn. Cho phép?`, `🔌 ${who} (a program on this computer, over MCP) wants to use FastAgent. It works in a FastAgent window of its own; submitting, sending and paying still ask you. Allow it?`),
        resolve,
        onAlways: () => patchRef.current({ trustedAgents: [...new Set([...(settingsRef.current.trustedAgents || []), c.name])] }),
      }),
    );
  }

  /** Each other agent works in a window of its own (by its name: kept across its reconnects). */
  const agentTabs = useRef(new Map<string, number>());

  /**
   * The tab a call works on: the user's own tab for a quiz or when asked (use_current_tab), else the
   * agent's window — opened (unfocused) on `url` or on the page the user is on.
   */
  async function tabForCall(tool: string, args: Record<string, unknown>, agent: string, url: string): Promise<number> {
    if (tool === "fastagent_quiz" || args.use_current_tab === true || settingsRef.current.agentWorkspace === "tab") return targetTabId();
    const known = agentTabs.current.get(agent);
    if (known != null && (await chrome.tabs.get(known).then(() => true, () => false))) return known;
    const mine = await chrome.tabs.get(await targetTabId()).catch(() => null);
    const start = url || (mine?.url && /^https?:/i.test(mine.url) ? mine.url : "https://www.google.com/");
    const win = await chrome.windows.create({ url: start, focused: false, type: "normal", width: 1280, height: 900 });
    const id = win?.tabs?.[0]?.id;
    if (id == null) throw new Error("Could not open a window for the agent.");
    agentTabs.current.set(agent, id);
    await loaded(id);
    return id;
  }

  async function externalCall(tool: string, args: Record<string, unknown>, c: CallContext): Promise<{ ok: boolean; text: string }> {
    // The orchestrator's own flag: this handler is set once, so the `busy` state it sees could be old.
    if (orch.current!.running) return { ok: false, text: tr("FastAgent đang chạy một task khác. Thử lại khi nó xong.", "FastAgent is busy with another task. Try again when it is done.") };
    let tabId = 0;
    setBusy(true);
    external.current = c.progress;
    try {
      const url = typeof args.url === "string" ? args.url : "";
      if (url && !/^https?:\/\//i.test(url)) return { ok: false, text: "url must be http(s)." };
      const fresh = !agentTabs.current.has(c.agent);
      tabId = await tabForCall(tool, args, c.agent, url);
      // Working in its own window, out of sight: say so, with a way to look.
      if (agentTabs.current.get(c.agent) === tabId && (fresh || tool === "fastagent_run")) {
        const win = await chrome.tabs.get(tabId).then((t) => t.windowId, () => undefined);
        push({ kind: "step", text: `🔌 ${tr(`${c.agent} làm trong cửa sổ FastAgent riêng (phía sau)`, `${c.agent} works in a FastAgent window of its own (behind this one)`)}`, icon: "read", windowId: win });
      }
      // A window opened just now already starts on the url; one reused goes there.
      if (url && !(fresh && agentTabs.current.get(c.agent) === tabId)) await openAndWait(tabId, url);
      if (tool === "fastagent_run" || tool === "fastagent_quiz") {
        const quiz = tool === "fastagent_quiz";
        const task = String((quiz ? args.note : args.task) ?? "").trim();
        if (!quiz && !task) return { ok: false, text: "task is empty." };
        push({ kind: "user", text: `🔌 ${c.agent}: ${task || tr("Giải câu này", "Solve")}` });
        const r = await orch.current!.run(task, quiz ? "quiz" : "agent", tabId, [], { external: c.agent, signal: c.signal });
        const cost = `(${r.llmCalls} ${tr("lượt gọi model", "model calls")}, ${r.tokensIn}→${r.tokensOut} tokens, ${(r.ms / 1000).toFixed(1)}s)`;
        const text = r.askedUser ? `FastAgent stopped to ask the user: ${r.summary}` : r.summary || (r.ok ? "Done." : "Failed.");
        return { ok: r.ok, text: `${text}\n${cost}` };
      }
      if (tool === "page_state" || tool === "act" || tool === "read_text") {
        const n = Array.isArray(args.actions) ? args.actions.length : 0;
        push({ kind: "step", text: tool === "act" ? `🔌 ${c.agent}: ${tr(`${n} thao tác`, `${n} action(s)`)}` : `🔌 ${c.agent}: ${tr("đọc trang", "read the page")}`, icon: "read" });
        return { ok: true, text: await orch.current!.direct(tool, args, tabId, c.agent, c.signal) };
      }
      return { ok: false, text: `Unknown tool ${tool}.` };
    } catch (e) {
      return { ok: false, text: String((e as Error).message || e) };
    } finally {
      external.current = null;
      // The call's questions can't be answered any more; a pending "allow this agent?" card can.
      setItems((xs) => xs.map((it) => ((it.kind === "choice" || (it.kind === "confirm" && !it.text.startsWith("🔌"))) && !it.answered ? { ...it, answered: true } : it)));
      setBusy(false);
      setStatus("");
      // What you queued meanwhile runs now.
      const next = queueRef.current[0];
      if (next) {
        setTimeout(() => {
          if (orch.current!.running || queueRef.current[0]?.id !== next.id) return;
          dropQueued(next.id);
          void runPrompt(next.text, next.files);
        }, 0);
      }
    }
  }

  async function send() {
    if (quizMode) return solve();
    if (busy) return enqueue();
    const text = input.trim();
    if (!canSend) return;
    const files = ready;
    setInput("");
    setAtts([]);
    await runPrompt(text, files);
  }

  /** Stop the run under way; the queue waits (it doesn't start the next prompt by itself). */
  function stop() {
    stopped.current = true;
    orch.current?.stop();
  }

  function enqueue() {
    if (!canQueue) return;
    const q = queued(input.trim(), ready);
    queueRef.current = [...queueRef.current, q];
    setQueue(queueRef.current);
    setInput("");
    setAtts([]);
  }

  function dropQueued(id: string) {
    queueRef.current = queueRef.current.filter((x) => x.id !== id);
    setQueue(queueRef.current);
    if (!queueRef.current.length) setPaused(false);
  }

  /** Back into the box to change it (its files too). */
  function editQueued(q: Queued) {
    dropQueued(q.id);
    setInput((cur) => (cur.trim() ? `${cur}\n${q.text}` : q.text));
    if (q.files.length) setAtts((xs) => [...xs, ...q.files.map((f) => ({ id: f.id, name: f.name, size: f.size, att: f }))]);
    taRef.current?.focus();
  }

  /** Run the queue again after a Stop or an error. */
  function resumeQueue() {
    const next = queueRef.current[0];
    setPaused(false);
    if (next && !busy) {
      dropQueued(next.id);
      void runPrompt(next.text, next.files);
    }
  }

  async function runPrompt(text: string, files: Attachment[]) {
    push({ kind: "user", text, files: files.length ? files.map(chip) : undefined });
    setBusy(true);
    setPaused(false);
    stopped.current = false;
    streaming.current = false;
    let ok = false;
    try {
      const tabId = await targetTabId();
      pageUrl.current = (await chrome.tabs.get(tabId).catch(() => undefined))?.url || pageUrl.current;
      // The mode now (a queued prompt may run from a handler made earlier).
      const r = await orch.current!.run(text || FILES_ONLY_INSTRUCTION, modeRef.current, tabId, files);
      ok = r.ok && !stopped.current;
    } catch (e) {
      push({ kind: "error", text: String((e as Error).message) });
    } finally {
      // Questions still open when the task ends (Stop) can no longer be answered.
      setItems((xs) => xs.map((it) => ((it.kind === "confirm" || it.kind === "choice") && !it.answered ? { ...it, answered: true } : it)));
      setBusy(false);
      setStatus("");
    }
    // The next prompt in the queue, if this one ended well; otherwise the queue waits for you.
    const { next, paused: hold } = nextAfter(queueRef.current, ok);
    setPaused(hold);
    if (next) {
      dropQueued(next.id);
      await runPrompt(next.text, next.files);
    }
  }

  function answerChoice(i: number, ans: string[] | null) {
    setItems((xs) =>
      xs.map((it, k) => {
        if (k === i && it.kind === "choice" && !it.answered) {
          it.resolve(ans);
          return { ...it, answered: true, answer: ans };
        }
        return it;
      }),
    );
  }

  function answer(i: number, ok: boolean, always = false) {
    setItems((xs) =>
      xs.map((it, k) => {
        if (k === i && it.kind === "confirm" && !it.answered) {
          if (always) it.onAlways?.();
          it.resolve(ok);
          return { ...it, answered: true, text: `${it.text} → ${always ? tr("Luôn cho phép", "Always allowed") : ok ? tr("Đồng ý", "Allowed") : tr("Từ chối", "Declined")}` };
        }
        return it;
      }),
    );
  }

  const guide = (
    <div class="guide" data-quiz-guide>
      <div class="guide-h">
        <IconListChecks size={16} />
        <b>{tr("Cách dùng chế độ Quiz", "How Quiz mode works")}</b>
        <button class="icon ghost" title={tr("Ẩn hướng dẫn", "Hide the how-to")} onClick={() => onPatchSettings({ quizGuideSeen: true })}><IconX size={14} /></button>
      </div>
      <ol>
        <li>{tr("Bạn tự mở bài và chuyển câu (Next, Kiểm tra, Nộp bài…).", "You open the quiz and move through it yourself (Next, Check, Submit…).")}</li>
        <li>{tr("Khi câu hỏi hiện ra, bấm Giải câu này: agent đọc câu hỏi, hỏi model rồi chọn hoặc điền đáp án ngay trên trang.", "When a question shows up, press Solve: the agent reads it, asks the model and picks or types the answer on the page.")}</li>
        <li>{tr("Agent không bao giờ bấm Next hay Nộp bài. Bạn chuyển sang câu tiếp rồi bấm lại.", "The agent never presses Next or Submit. Move on to the next question and press again.")}</li>
        <li>{tr("Ô ghi chú và 📎 (tuỳ chọn): thông tin của bạn hoặc tài liệu tham khảo, gửi kèm mỗi lần giải.", "The note and 📎 (optional): your details or reference material, sent with every solve.")}</li>
      </ol>
      <button class="primary" onClick={() => onPatchSettings({ quizGuideSeen: true })}>{tr("Đã hiểu", "Got it")}</button>
    </div>
  );

  return (
    <>
      <div class={`log ${quizMode ? "quiz-view" : ""}`} ref={logRef}>
        {quizMode && !settings.quizGuideSeen && guide}
        {quizMode && !items.length && !busy && (
          <div class="quiz-line is-idle" role="status">
            <span class="qi"><IconListChecks size={18} /></span>
            <span>{tr("Mở câu hỏi trên trang rồi bấm Giải câu này.", "Bring up a question on the page, then press Solve.")}</span>
          </div>
        )}
        {!quizMode && !items.length && (
          <div class="empty">
            <div class="empty-logo"><IconZap size={22} /></div>
            <b>FastAgent</b>
            <p>{tr("Nói việc cần làm, tôi thao tác trên trang thay bạn.", "Say what you need; I'll do it on the page for you.")}</p>
          </div>
        )}
        {items.map((it, i) => {
          if (it.kind === "step")
            return (
              <div key={i} class={`step ${it.ok === false ? "bad" : ""}`}>
                <span class="i">{ICON[it.icon || "act"]}</span>
                {it.text}
                {it.windowId != null && (
                  <button class="link show-win" onClick={() => void chrome.windows.update(it.windowId!, { focused: true }).catch(() => alert(tr("Cửa sổ đó đã đóng.", "That window is closed.")))}>
                    {tr("Xem", "Show")}
                  </button>
                )}
                {it.image && <img class="shot" src={it.image} alt={tr("Ảnh chụp màn hình", "Screenshot")} title={tr("Bấm để phóng to", "Click to zoom")} onClick={(e) => (e.target as HTMLElement).classList.toggle("big")} />}
              </div>
            );
          if (it.kind === "metrics") return null;
          if (it.kind === "quiz") {
            // The newest outcome is the one tests and the eye look for.
            const newest = !busy && items.slice(i + 1).every((x) => x.kind !== "quiz");
            return (
              <div key={i} class={`quiz-line is-${it.result}`} data-quiz-line={newest ? it.result : undefined} role={newest ? "status" : undefined}>
                <span class="qi">{it.result === "ok" ? <IconCheck size={18} /> : <IconX size={18} />}</span>
                <span>{it.text}</span>
              </div>
            );
          }
          if (it.kind === "choice") return <ChoiceCard key={i} item={it} onAnswer={(a) => answerChoice(i, a)} />;
          if (it.kind === "confirm")
            return (
              <div key={i} class="confirm">
                {it.text}
                {!it.answered && (
                  <div class="row">
                    <button class="primary" onClick={() => answer(i, true)}>{tr("Đồng ý", "Allow")}</button>
                    {it.onAlways && <button onClick={() => answer(i, true, true)}>{tr("Luôn cho phép", "Always allow")}</button>}
                    <button onClick={() => answer(i, false)}>{tr("Từ chối", "Decline")}</button>
                  </div>
                )}
              </div>
            );
          if (it.kind === "user" && it.files?.length)
            return (
              <div key={i} class="msg user with-files">
                <FileChips files={it.files} />
                {it.text && <LongText text={it.text} />}
              </div>
            );
          if (it.kind === "user")
            return (
              <div key={i} class="msg user">
                <LongText text={it.text} />
              </div>
            );
          return <div key={i} class={`msg ${it.kind}`}>{it.text}</div>;
        })}
        {quizMode && busy && (
          <div class="quiz-line is-busy" data-quiz-line="busy" role="status">
            <span class="qi"><IconListChecks size={18} /></span>
            <span>{quiz.text || tr("Đang đọc câu hỏi…", "Reading the questions…")}</span>
          </div>
        )}
      </div>
      {!quizMode && status && busy && !items.some((it) => (it.kind === "confirm" || it.kind === "choice") && !it.answered) && <div class="status">{status}</div>}
      <div class={`composer ${quizMode ? "quiz" : ""}`}>
        <div class="box">
          {!quizMode && !!queue.length && (
            <div class="queue" data-queue={queue.length}>
              {paused && (
                <div class="q-head">
                  <span>{tr(`Đã dừng · còn ${queue.length} lời nhắn chờ`, `Stopped · ${queue.length} waiting`)}</span>
                  <button class="add-btn" onClick={resumeQueue} disabled={busy}>
                    <IconPlay size={12} /> {tr("Chạy tiếp", "Resume")}
                  </button>
                </div>
              )}
              {queue.map((q, i) => (
                <div class="q-item" key={q.id}>
                  <span class="q-n">{i + 1}</span>
                  <span class="q-t" title={queuedLabel(q)}>{queuedLabel(q)}</span>
                  {!!q.files.length && <span class="q-f"><IconPaperclip size={12} />{q.files.length}</span>}
                  <button class="icon ghost" title={tr("Sửa", "Edit")} onClick={() => editQueued(q)}><IconPencil size={13} /></button>
                  <button class="icon ghost" title={tr("Bỏ khỏi hàng đợi", "Remove from the queue")} onClick={() => dropQueued(q.id)}><IconX size={13} /></button>
                </div>
              ))}
            </div>
          )}
          {!!atts.length && (
            <FileChips
              files={atts.map((p) => (p.att ? { ...chip(p.att), id: p.id } : { id: p.id, name: p.name, size: p.size, kind: "text" as const, error: p.error, reading: !p.error }))}
              onRemove={(id) => setAtts((xs) => xs.filter((x) => x.id !== id))}
            />
          )}
          <textarea
            ref={taRef}
            rows={1}
            placeholder={
              quizMode
                ? tr("Ghi chú cho model (tuỳ chọn)…", "Note for the model (optional)…")
                : busy
                  ? tr("Nhập để xếp hàng, chạy sau task này…", "Type to queue it, it runs after this task…")
                  : tr("Bạn muốn làm gì trên trang này?", "What should I do on this page?")
            }
            title={quizMode ? tr("Enter để giải câu đang hiện", "Enter to solve the questions on screen") : tr("Enter để gửi, Shift+Enter xuống dòng", "Enter to send, Shift+Enter for a new line")}
            value={input}
            onFocus={() => quizMode && prepare()}
            onInput={(e) => setInput((e.target as HTMLTextAreaElement).value)}
            onPaste={(e) => {
              // Pasted files / screenshots become attachments; pasted text stays text.
              const files = [...(e.clipboardData?.files || [])];
              if (files.length && !e.clipboardData?.getData("text/plain")) {
                e.preventDefault();
                addFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div class="row">
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              data-attach-input
              onChange={(e) => {
                const el = e.target as HTMLInputElement;
                addFiles(el.files);
                el.value = "";
              }}
            />
            <button class="icon ghost attach" data-attach title={tr("Đính kèm file hoặc ảnh (hoặc kéo thả, dán vào đây)", "Attach files or images (or drag and drop, paste)")} onClick={() => fileRef.current?.click()}>
              <IconPaperclip size={16} />
            </button>
            <Dropdown name="mode" title={tr("Chế độ", "Mode")} value={mode} options={modes()} onChange={setMode} />
            <span class="grow" />
            {settings.models.length ? (
              <Dropdown
                name="model"
                title="Model"
                align="right"
                value={settings.activeModelId}
                options={settings.models.map((m) => ({ value: m.id, label: m.label, hint: m.model, icon: <ProviderLogo preset={settings.providers.find((p) => p.id === m.providerId)?.preset || "custom"} size={15} /> }))}
                onChange={onPickModel}
                footer={{ label: <><IconSettings size={14} /> {tr("Quản lý model", "Manage models")}</>, onClick: onManageModels }}
              />
            ) : (
              <button class="dd-btn add-model" data-dd="model" onClick={onManageModels} title={tr("Chưa có model: mở Cài đặt để thêm", "No model yet: open Settings to add one")}>
                <IconPlus size={14} /> {tr("Thêm model", "Add a model")}
              </button>
            )}
            {quizMode ? (
              busy ? (
                <button class="danger solve" data-solve="stop" onClick={stop}><IconStop size={16} /> {tr("Dừng", "Stop")}</button>
              ) : (
                <button class="primary solve" data-solve="go" onClick={solve} onPointerEnter={prepare} disabled={!canSend} title={reading ? tr("Đang đọc file…", "Reading files…") : tr("Giải các câu hỏi đang hiện trên trang", "Solve the questions on screen")}>
                  <IconZap size={16} /> {tr("Giải câu này", "Solve")}
                </button>
              )
            ) : busy ? (
              <>
                {canQueue && (
                  <button class="icon ghost round" data-act="queue" onClick={enqueue} title={tr("Xếp hàng: chạy sau task này (Enter)", "Queue: runs after this task (Enter)")}><IconClock /></button>
                )}
                <button class="danger icon round" onClick={stop} title={tr("Dừng", "Stop")}><IconStop /></button>
              </>
            ) : (
              <button class="primary icon round" onClick={send} disabled={!canSend} title={reading ? tr("Đang đọc file…", "Reading files…") : tr("Gửi", "Send")}><IconSend /></button>
            )}
          </div>
        </div>
      </div>
      {drag && (
        <div class="drop" data-drop>
          <div class="drop-in">
            <IconPaperclip size={26} />
            <b>{tr("Thả file vào đây", "Drop files here")}</b>
            <span>{tr("Ảnh, PDF, Word, Excel, PowerPoint, file chữ / code", "Images, PDF, Word, Excel, PowerPoint, text / code files")}</span>
          </div>
        </div>
      )}
    </>
  );
}
