import { useEffect, useRef, useState } from "preact/hooks";
import type { AgentEvent } from "../core/agent/context";
import { AgentOrchestrator, type Mode } from "../core/agent/orchestrator";
import type { Settings } from "../shared/settings";
import { ChoiceCard, type ChoiceItem } from "./ChoiceCard";
import { Dropdown } from "./Dropdown";
import { IconListChecks, IconPlus, IconPointer, IconSend, IconSettings, IconStop, IconWand, IconZap } from "./icons";
import { sessions, type Session } from "./sessions";
import { tr } from "../shared/i18n";

type Item =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "step"; text: string; ok?: boolean; icon?: string; image?: string }
  | { kind: "question"; text: string }
  | { kind: "error"; text: string }
  | { kind: "metrics"; text: string }
  | { kind: "confirm"; text: string; resolve: (ok: boolean) => void; answered?: boolean }
  | ({ kind: "choice"; resolve: (answer: string[] | null) => void } & ChoiceItem);

const ICON: Record<string, string> = { act: "▸", read: "◉", llm: "✦", quiz: "✓", warn: "!" };

async function targetTabId(): Promise<number> {
  const q = new URLSearchParams(location.search).get("tabId");
  if (q) return Number(q);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab.");
  return tab.id;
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

interface ChatProps {
  settings: Settings;
  session: Session;
  onPickModel: (id: string) => void;
  onBusy: (busy: boolean) => void;
  onManageModels: () => void;
}

const modes = () => [
  { value: "auto" as const, label: tr("Tự động", "Auto"), hint: tr("Quiz/form đi đường tắt, còn lại là agent", "Quizzes/forms take the fast path, the rest the agent"), icon: <IconWand size={15} /> },
  { value: "agent" as const, label: "Agent", hint: tr("Mọi tác vụ: click, tra cứu, nhiều tab", "Any task: click, look up, several tabs"), icon: <IconPointer size={15} /> },
  { value: "quiz" as const, label: "Quiz / Form", hint: tr("Nhanh nhất: 1 lượt gọi model mỗi trang", "Fastest: 1 model call per page"), icon: <IconListChecks size={15} /> },
];

export function Chat({ settings, session, onPickModel, onBusy, onManageModels }: ChatProps) {
  const [items, setItems] = useState<Item[]>(() => revive(session.items));
  const [status, setStatus] = useState("");
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<Mode>("auto");
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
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

  function onEvent(e: AgentEvent) {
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
        // Not shown in the chat; kept on the document for tests and debugging.
        document.documentElement.dataset.metrics = `${e.llmCalls} lượt gọi LLM · ${(e.ms / 1000).toFixed(1)}s · TTFT TB ${e.ttftAvg}ms · ${e.tokensIn}→${e.tokensOut} tokens`;
        break;
    }
  }

  useEffect(() => orch.current!.updateSettings(settings), [settings]);
  useEffect(() => onBusy(busy), [busy]);
  useEffect(() => {
    if (busy || !items.length) return;
    const first = items.find((it) => it.kind === "user")?.text || "Chat";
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
  }, [items, status]);
  useEffect(() => {
    const onMsg = (m: { __fa_event?: string }) => {
      if (m?.__fa_event === "stop") orch.current?.stop();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, []);

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    push({ kind: "user", text });
    setBusy(true);
    streaming.current = false;
    try {
      const tabId = await targetTabId();
      pageUrl.current = (await chrome.tabs.get(tabId).catch(() => undefined))?.url || pageUrl.current;
      await orch.current!.run(text, mode, tabId);
    } catch (e) {
      push({ kind: "error", text: String((e as Error).message) });
    } finally {
      // Questions still open when the task ends (Stop) can no longer be answered.
      setItems((xs) => xs.map((it) => ((it.kind === "confirm" || it.kind === "choice") && !it.answered ? { ...it, answered: true } : it)));
      setBusy(false);
      setStatus("");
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

  function answer(i: number, ok: boolean) {
    setItems((xs) =>
      xs.map((it, k) => {
        if (k === i && it.kind === "confirm" && !it.answered) {
          it.resolve(ok);
          return { ...it, answered: true, text: `${it.text} → ${ok ? tr("Đồng ý", "Allowed") : tr("Từ chối", "Declined")}` };
        }
        return it;
      }),
    );
  }

  return (
    <>
      <div class="log" ref={logRef}>
        {!items.length && (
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
                {it.image && <img class="shot" src={it.image} alt={tr("Ảnh chụp màn hình", "Screenshot")} title={tr("Bấm để phóng to", "Click to zoom")} onClick={(e) => (e.target as HTMLElement).classList.toggle("big")} />}
              </div>
            );
          if (it.kind === "metrics") return null;
          if (it.kind === "choice") return <ChoiceCard key={i} item={it} onAnswer={(a) => answerChoice(i, a)} />;
          if (it.kind === "confirm")
            return (
              <div key={i} class="confirm">
                {it.text}
                {!it.answered && (
                  <div class="row">
                    <button class="primary" onClick={() => answer(i, true)}>{tr("Đồng ý", "Allow")}</button>
                    <button onClick={() => answer(i, false)}>{tr("Từ chối", "Decline")}</button>
                  </div>
                )}
              </div>
            );
          return <div key={i} class={`msg ${it.kind}`}>{it.text}</div>;
        })}
      </div>
      {status && busy && <div class="status">{status}</div>}
      <div class="composer">
        <div class="box">
          <textarea
            placeholder={tr("Bạn muốn làm gì trên trang này?", "What should I do on this page?")}
            title={tr("Enter để gửi, Shift+Enter xuống dòng", "Enter to send, Shift+Enter for a new line")}
            value={input}
            onInput={(e) => setInput((e.target as HTMLTextAreaElement).value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div class="row">
            <Dropdown name="mode" title={tr("Chế độ", "Mode")} value={mode} options={modes()} onChange={setMode} />
            <span class="grow" />
            {settings.models.length ? (
              <Dropdown
                name="model"
                title="Model"
                align="right"
                value={settings.activeModelId}
                options={settings.models.map((m) => ({ value: m.id, label: m.label, hint: m.model }))}
                onChange={onPickModel}
                footer={{ label: <><IconSettings size={14} /> {tr("Quản lý model", "Manage models")}</>, onClick: onManageModels }}
              />
            ) : (
              <button class="dd-btn add-model" data-dd="model" onClick={onManageModels} title={tr("Chưa có model: mở Cài đặt để thêm", "No model yet: open Settings to add one")}>
                <IconPlus size={14} /> {tr("Thêm model", "Add a model")}
              </button>
            )}
            {busy ? (
              <button class="danger icon round" onClick={() => orch.current!.stop()} title={tr("Dừng", "Stop")}><IconStop /></button>
            ) : (
              <button class="primary icon round" onClick={send} disabled={!input.trim()} title={tr("Gửi", "Send")}><IconSend /></button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
