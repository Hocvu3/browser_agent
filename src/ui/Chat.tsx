import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AgentEvent } from "../core/agent/context";
import { AgentOrchestrator, type Mode } from "../core/agent/orchestrator";
import type { Settings } from "../shared/settings";
import { ChoiceCard, type ChoiceItem } from "./ChoiceCard";
import { Dropdown } from "./Dropdown";
import { IconFile, IconListChecks, IconPaperclip, IconPlus, IconPointer, IconSend, IconSettings, IconStop, IconWand, IconX, IconZap } from "./icons";
import { chip, FILES_ONLY_INSTRUCTION, formatSize, MAX_FILES, type Attachment, type AttachmentChip } from "../shared/attachments";
import { AttachError, readAttachment } from "./attach";
import { sessions, type Session } from "./sessions";
import { tr } from "../shared/i18n";
import { ProviderLogo } from "./logos";

type Item =
  | { kind: "user"; text: string; files?: AttachmentChip[] }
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
  const [atts, setAtts] = useState<Pending[]>([]);
  const [drag, setDrag] = useState(false);
  const attsRef = useRef<Pending[]>([]);
  attsRef.current = atts;
  const fileRef = useRef<HTMLInputElement>(null);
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
  }, [items, status]);
  useEffect(() => {
    const onMsg = (m: { __fa_event?: string }) => {
      if (m?.__fa_event === "stop") orch.current?.stop();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, []);

  const ready = atts.filter((p) => p.att).map((p) => p.att!);
  const reading = atts.some((p) => !p.att && !p.error);
  const canSend = !busy && !reading && (!!input.trim() || ready.length > 0);

  async function send() {
    const text = input.trim();
    if (!canSend) return;
    const files = ready;
    setInput("");
    setAtts([]);
    push({ kind: "user", text, files: files.length ? files.map(chip) : undefined });
    setBusy(true);
    streaming.current = false;
    try {
      const tabId = await targetTabId();
      pageUrl.current = (await chrome.tabs.get(tabId).catch(() => undefined))?.url || pageUrl.current;
      await orch.current!.run(text || FILES_ONLY_INSTRUCTION, mode, tabId, files);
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
      </div>
      {status && busy && !items.some((it) => (it.kind === "confirm" || it.kind === "choice") && !it.answered) && <div class="status">{status}</div>}
      <div class="composer">
        <div class="box">
          {!!atts.length && (
            <FileChips
              files={atts.map((p) => (p.att ? { ...chip(p.att), id: p.id } : { id: p.id, name: p.name, size: p.size, kind: "text" as const, error: p.error, reading: !p.error }))}
              onRemove={(id) => setAtts((xs) => xs.filter((x) => x.id !== id))}
            />
          )}
          <textarea
            placeholder={tr("Bạn muốn làm gì trên trang này?", "What should I do on this page?")}
            title={tr("Enter để gửi, Shift+Enter xuống dòng", "Enter to send, Shift+Enter for a new line")}
            value={input}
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
            {busy ? (
              <button class="danger icon round" onClick={() => orch.current!.stop()} title={tr("Dừng", "Stop")}><IconStop /></button>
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
