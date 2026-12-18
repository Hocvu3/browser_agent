import { useEffect, useRef, useState } from "preact/hooks";
import type { AgentEvent } from "../core/agent/context";
import { AgentOrchestrator, type Mode } from "../core/agent/orchestrator";
import type { Settings } from "../shared/settings";

type Item =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "step"; text: string; ok?: boolean; icon?: string }
  | { kind: "question"; text: string }
  | { kind: "error"; text: string }
  | { kind: "metrics"; text: string }
  | { kind: "confirm"; text: string; resolve: (ok: boolean) => void; answered?: boolean };

const ICON: Record<string, string> = { act: "▸", read: "◉", llm: "✦", quiz: "✓", warn: "!" };

async function targetTabId(): Promise<number> {
  const q = new URLSearchParams(location.search).get("tabId");
  if (q) return Number(q);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab.");
  return tab.id;
}

export function Chat({ settings }: { settings: Settings }) {
  const [items, setItems] = useState<Item[]>([]);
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
    );
  }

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
          return [...base, { kind: "step", text: e.text, ok: e.ok, icon: e.icon }];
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
        push({ kind: "metrics", text: `${e.llmCalls} lượt gọi LLM · ${(e.ms / 1000).toFixed(1)}s · TTFT TB ${e.ttftAvg}ms · ${e.tokensIn}→${e.tokensOut} tokens` });
        break;
    }
  }

  useEffect(() => orch.current!.updateSettings(settings), [settings]);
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
      await orch.current!.run(text, mode, await targetTabId());
    } catch (e) {
      push({ kind: "error", text: String((e as Error).message) });
    } finally {
      setBusy(false);
      setStatus("");
    }
  }

  function answer(i: number, ok: boolean) {
    setItems((xs) =>
      xs.map((it, k) => {
        if (k === i && it.kind === "confirm" && !it.answered) {
          it.resolve(ok);
          return { ...it, answered: true, text: `${it.text} → ${ok ? "Đồng ý" : "Từ chối"}` };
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
            <p>
              <b>FastAgent</b> đọc trang bạn đang mở và làm việc thay bạn: click, điền form, tra cứu, so sánh nhiều tab, tóm tắt, trả lời quiz…
            </p>
            <p>Ví dụ: “tóm tắt trang này”, “tìm vé rẻ nhất Hà Nội → Đà Nẵng ngày 20/12”, “làm bài quiz này”, “điền form với tên Nguyễn Văn A, email a@b.com”.</p>
          </div>
        )}
        {items.map((it, i) => {
          if (it.kind === "step") return <div key={i} class={`step ${it.ok === false ? "bad" : ""}`}><span class="i">{ICON[it.icon || "act"]}</span>{it.text}</div>;
          if (it.kind === "metrics") return <div key={i} class="metrics">⏱ {it.text}</div>;
          if (it.kind === "confirm")
            return (
              <div key={i} class="confirm">
                {it.text}
                {!it.answered && (
                  <div class="row">
                    <button class="primary" onClick={() => answer(i, true)}>Đồng ý</button>
                    <button onClick={() => answer(i, false)}>Từ chối</button>
                  </div>
                )}
              </div>
            );
          return <div key={i} class={`msg ${it.kind}`}>{it.text}</div>;
        })}
      </div>
      {status && busy && <div class="status">{status}</div>}
      <div class="composer">
        <textarea
          placeholder="Bạn muốn làm gì trên trang này? (Enter để gửi, Shift+Enter xuống dòng)"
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
          <select value={mode} onChange={(e) => setMode((e.target as HTMLSelectElement).value as Mode)} title="Chế độ">
            <option value="auto">Tự động</option>
            <option value="agent">Agent (mọi tác vụ)</option>
            <option value="quiz">Quiz / Form (nhanh nhất)</option>
          </select>
          <button onClick={() => { orch.current!.newChat(); setItems([]); }} disabled={busy} title="Chat mới">Mới</button>
          {busy ? <button class="danger" onClick={() => orch.current!.stop()}>Dừng</button> : <button class="primary" onClick={send} disabled={!input.trim()}>Gửi</button>}
        </div>
      </div>
    </>
  );
}
