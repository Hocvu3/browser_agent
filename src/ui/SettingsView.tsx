import { useEffect, useRef, useState } from "preact/hooks";
import { LLMGateway } from "../core/llm/gateway";
import { getPreset, PRESETS } from "../core/llm/presets";
import { createAdapter } from "../core/llm/registry";
import type { ProviderConfig } from "../core/llm/types";
import type { ModelEntry, Settings } from "../shared/settings";
import { ComboInput, Dropdown, Segmented } from "./Dropdown";
import type { ComponentChildren } from "preact";
import { IconArrows, IconCpu, IconEye, IconEyeOff, IconCheck, IconGauge, IconGlobe, IconListChecks, IconPalette, IconPencil, IconPlus, IconRefresh, IconServer, IconSignalHigh, IconSignalLow, IconSliders, IconTrash, IconWrench, IconX, IconZap } from "./icons";
import { LLMError } from "../core/llm/types";
import { ProviderLogo } from "./logos";
import { ProfilesView } from "./ProfilesView";
import { TransferView } from "./TransferView";
import { setLang, tr } from "../shared/i18n";

const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const reasoning = () => [
  { value: "default", label: tr("Mặc định", "Default"), hint: tr("Để model / provider tự quyết", "Leave it to the model / provider"), icon: <IconSliders size={15} /> },
  { value: "off", label: tr("Tắt", "Off"), hint: tr("Không suy nghĩ: nhanh nhất", "No thinking: fastest"), icon: <IconZap size={15} /> },
  { value: "low", label: tr("Thấp", "Low"), hint: tr("Nghĩ ít, vẫn nhanh", "Thinks a little, still fast"), icon: <IconSignalLow size={15} /> },
  { value: "high", label: tr("Cao", "High"), hint: tr("Nghĩ kỹ, chậm hơn", "Thinks hard, slower"), icon: <IconSignalHigh size={15} /> },
];

/** Provider types with their logo, as in the composer's mode picker. */
const providerTypes = () =>
  PRESETS.map((x) => ({
    value: x.id,
    label: x.name,
    hint: x.baseUrl ? host(x.baseUrl) : undefined,
    icon: <ProviderLogo preset={x.id} />,
  }));

/** Result of a connection test / speed test, shown as a small badge next to the name. */
interface Status {
  kind: "busy" | "ok" | "bad" | "info";
  text: string;
  /** Full details, on hover. */
  detail?: string;
}

function failStatus(e: unknown): Status {
  const err = e as Partial<LLMError> & Error;
  const code = typeof err?.status === "number" && err.status > 0 ? err.status : 0;
  const text = code
    ? tr(`Lỗi ${code}`, `Fail ${code}`)
    : err?.kind === "timeout"
      ? "Timeout"
      : err instanceof TypeError || err?.kind === "network"
        ? tr("Lỗi mạng", "Network error")
        : tr("Lỗi", "Fail");
  return { kind: "bad", text, detail: err?.message || String(e) };
}

function Badge({ st }: { st: Status }) {
  return (
    <span class={`badge ${st.kind}`} title={st.detail || st.text} data-status={st.kind}>
      {st.kind === "busy" ? <span class="spin" /> : st.kind === "ok" ? <IconCheck size={12} /> : st.kind === "bad" ? <IconX size={12} /> : null}
      {st.text}
    </span>
  );
}

const isTextField = (t: EventTarget | null) => t instanceof HTMLInputElement && t.type !== "checkbox";

/** Just the host, e.g. api.openai.com or localhost:11434. */
function host(u: string): string {
  try {
    return new URL(u).host;
  } catch {
    return shortUrl(u);
  }
}

function shortUrl(u: string): string {
  return u.replace(/^https?:\/\//, "").replace(/\/v1\/?$/, "");
}

type Pane = "general" | "providers" | "models" | "quiz" | "advanced" | "sites" | "transfer";
const PANES: Pane[] = ["general", "providers", "models", "quiz", "advanced", "sites", "transfer"];
const PANE_KEY = "fa_settings_pane";

function lastPane(): Pane {
  try {
    const v = localStorage.getItem(PANE_KEY) as Pane | null;
    return v && PANES.includes(v) ? v : "general";
  } catch {
    return "general";
  }
}

/**
 * One setting: its name and what it does on the left, the control on the right. `toggle`: the whole
 * row flips the switch. `stack`: the control goes under the text (wide controls in a narrow panel).
 */
function Row({ label, hint, children, toggle, stack, setting }: { label: string; hint?: string; children: ComponentChildren; toggle?: boolean; stack?: boolean; setting?: string }) {
  const body = (
    <>
      <span class="r-t">
        <span class="r-l">{label}</span>
        {hint && <span class="r-h">{hint}</span>}
      </span>
      <span class="r-c">{children}</span>
    </>
  );
  return toggle ? (
    <label class={`row ${stack ? "stack" : ""}`} data-setting={setting}>{body}</label>
  ) : (
    <div class={`row ${stack ? "stack" : ""}`} data-setting={setting}>{body}</div>
  );
}

// Compare settings ignoring the active model (picked from the chat, not here).
const key = (x: Settings) => JSON.stringify({ ...x, activeModelId: "" });

/** Settings save themselves shortly after each change and confirm with "Đã lưu" / "Saved". */
export function SettingsView({ settings, onSave }: { settings: Settings; onSave: (s: Settings) => Promise<void> }) {
  const [s, setS] = useState<Settings>(settings);
  const [open, setOpen] = useState<string | null>(null);
  // The section shown: what is still missing first (a provider, then a model), else the last one seen.
  const [pane, setPaneState] = useState<Pane>(() => (!settings.providers.length ? "providers" : !settings.models.length ? "models" : lastPane()));
  const paneRef = useRef<HTMLDivElement>(null);
  const setPane = (x: Pane) => {
    setPaneState(x);
    setOpen(null);
    try {
      localStorage.setItem(PANE_KEY, x);
    } catch {
      /* private mode */
    }
    paneRef.current?.scrollTo({ top: 0 });
  };
  const [models, setModels] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState<Record<string, Status>>({});
  const [showKey, setShowKey] = useState<string | null>(null);
  // While a field of a row is being typed in, the row keeps showing the values from before; it
  // updates once the field loses focus (the name doesn't change letter by letter).
  const [shown, setShown] = useState<Record<string, ProviderConfig | ModelEntry>>({});
  const freeze = (item: ProviderConfig | ModelEntry) => ({
    onFocusCapture: (e: FocusEvent) => isTextField(e.target) && setShown((x) => ({ ...x, [item.id]: item })),
    onBlurCapture: (e: FocusEvent) =>
      isTextField(e.target) &&
      setShown((x) => {
        const n = { ...x };
        delete n[item.id];
        return n;
      }),
  });
  const [base, setBase] = useState(() => key(settings));
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(settings);
  latest.current = settings;
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (key(s) === base) return;
    setSaved(false);
    const t = setTimeout(async () => {
      const cur = latest.current.activeModelId;
      await onSave({ ...s, activeModelId: s.models.some((m) => m.id === cur) ? cur : s.models[0]?.id });
      setBase(key(s));
      setSaved(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setSaved(false), 1800);
    }, 500);
    return () => clearTimeout(t);
  }, [s]);

  /** An imported setup replaces everything, including the model picked in the chat. */
  async function applyImport(imported: Settings) {
    await onSave(imported);
    setBase(key(imported));
    setS(imported);
    setOpen(null);
    setSaved(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(false), 1800);
  }

  const upd = (patch: Partial<Settings>) => setS((x) => ({ ...x, ...patch }));
  // Editing a row makes its last test result stale: drop it.
  const updProv = (id: string, patch: Partial<ProviderConfig>) => {
    note(id, null);
    upd({ providers: s.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  };
  const updModel = (id: string, patch: Partial<ModelEntry>) => {
    note(id, null);
    upd({ models: s.models.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  };
  const note = (k: string, v: Status | null) =>
    setMsg((m) => {
      if (!v && !(k in m)) return m;
      const n = { ...m };
      if (v) n[k] = v;
      else delete n[k];
      return n;
    });
  const toggle = (id: string) => setOpen(open === id ? null : id);
  const provName = (id: string) => s.providers.find((p) => p.id === id)?.name || tr("chưa chọn provider", "no provider");

  function addModel() {
    const m: ModelEntry = { id: uid("m"), label: tr("Model mới", "New model"), providerId: s.providers[0]?.id || "", model: "", reasoning: "default" };
    upd({ models: [...s.models, m] });
    setPaneState("models");
    setOpen(m.id);
  }

  function addProvider(presetId: string) {
    const pr = getPreset(presetId);
    const p: ProviderConfig = { id: uid("p"), name: pr.name, preset: pr.id, protocol: pr.protocol, baseUrl: pr.baseUrl, apiKey: "", headers: pr.headers };
    upd({ providers: [...s.providers, p] });
    setPaneState("providers");
    setOpen(p.id);
  }

  function addSuggested(p: ProviderConfig) {
    const pr = getPreset(p.preset);
    const ids = [pr.suggest.fast, pr.suggest.smart].filter((x): x is string => !!x && !s.models.some((m) => m.providerId === p.id && m.model === x));
    upd({ models: [...s.models, ...ids.map((model) => ({ id: uid("m"), label: model, providerId: p.id, model, reasoning: "default" as const }))] });
    note(p.id, ids.length ? { kind: "info", text: `+${ids.length} model`, detail: ids.join(", ") } : { kind: "info", text: tr("Đã đủ", "Already added") });
  }

  /** `quiet`: only load the model list (for the Model id suggestions), no badge. */
  async function fetchModels(p: ProviderConfig, quiet = false) {
    if (!quiet) note(p.id, { kind: "busy", text: tr("Đang thử", "Testing") });
    try {
      const list = await createAdapter(p).listModels();
      setModels((m) => ({ ...m, [p.id]: list.map((x) => x.id) }));
      if (!quiet) note(p.id, { kind: "ok", text: "OK 200", detail: tr(`Kết nối được · ${list.length} model`, `Connected · ${list.length} models`) });
    } catch (e) {
      if (!quiet) note(p.id, failStatus(e));
    }
  }

  async function bench(m: ModelEntry) {
    note(m.id, { kind: "busy", text: tr("Đang thử", "Testing") });
    try {
      const r = await new LLMGateway(s).benchmark(m.id);
      note(m.id, { kind: "ok", text: `OK · ${r.ttft}ms`, detail: `TTFT ${r.ttft}ms · ${tr("tổng", "total")} ${r.ms}ms · ${r.tokPerSec} tok/s` });
    } catch (e) {
      note(m.id, failStatus(e));
    }
  }

  const panes: { id: Pane; icon: ComponentChildren; short: string; title: string; sub: string; count?: number; warn?: boolean }[] = [
    { id: "general", icon: <IconPalette size={18} />, short: tr("Chung", "General"), title: tr("Chung", "General"), sub: tr("Giao diện và ngôn ngữ của FastAgent.", "FastAgent's look and language.") },
    { id: "providers", icon: <IconServer size={18} />, short: "Providers", title: "Providers", sub: tr("Nơi gọi model: API của OpenAI, OpenRouter, Anthropic…, hoặc server trên máy (Ollama, 9router).", "Where models are called: OpenAI, OpenRouter, Anthropic… APIs, or a server on this machine (Ollama, 9router)."), count: s.providers.length, warn: !s.providers.length },
    { id: "models", icon: <IconCpu size={18} />, short: "Models", title: "Models", sub: tr("Model chọn được dưới khung chat. Bấm ⏱ để thử và đo tốc độ.", "The models you pick under the chat box. Press ⏱ to test one and time it."), count: s.models.length, warn: !!s.providers.length && !s.models.length },
    { id: "quiz", icon: <IconListChecks size={18} />, short: "Quiz", title: tr("Chế độ Quiz", "Quiz mode"), sub: tr("Cách Quiz đọc màn hình và nhớ các câu đã giải.", "How Quiz reads the screen and remembers the questions it solved.") },
    { id: "advanced", icon: <IconWrench size={18} />, short: tr("Nâng cao", "Advanced"), title: tr("Nâng cao", "Advanced"), sub: tr("Cách agent thao tác trên trang.", "How the agent works on the page.") },
    { id: "sites", icon: <IconGlobe size={18} />, short: tr("Site", "Sites"), title: tr("Site đã ghi nhớ", "Remembered sites"), sub: tr("Site chỉ nhận thao tác thật (CDP): lần sau dùng thao tác thật ngay.", "Sites that only take real input (CDP): real input from the start next time.") },
    { id: "transfer", icon: <IconArrows size={18} />, short: tr("Chuyển", "Transfer"), title: tr("Chuyển cấu hình", "Transfer settings"), sub: tr("Mang provider, key và model sang profile hay máy khác, bằng một chuỗi mã hoá.", "Take providers, keys and models to another profile or machine, as one encrypted string.") },
  ];
  const cur = panes.find((x) => x.id === pane) || panes[0];

  const action =
    pane === "providers" ? (
      <Dropdown name="add-provider" title={tr("Thêm provider", "Add provider")} align="right" value="" trigger={<span class="add-btn"><IconPlus size={14} /> {tr("Thêm", "Add")}</span>} options={providerTypes()} onChange={addProvider} />
    ) : pane === "models" ? (
      <button class="add-btn" title={s.providers.length ? tr("Thêm model", "Add model") : tr("Thêm provider trước", "Add a provider first")} disabled={!s.providers.length} onClick={addModel}>
        <IconPlus size={14} /> {tr("Thêm", "Add")}
      </button>
    ) : null;

  return (
    <div class="set">
      <nav class="snav" aria-label={tr("Mục cài đặt", "Settings sections")}>
        {panes.map((x) => (
          <button key={x.id} class={`snav-i ${pane === x.id ? "on" : ""}`} data-sec={x.id} title={x.title} aria-current={pane === x.id ? "page" : undefined} onClick={() => setPane(x.id)}>
            <span class="snav-ic">
              {x.icon}
              {x.warn && <span class="snav-dot" />}
            </span>
            <span class="snav-l">{x.short}</span>
            {!!x.count && <span class="snav-n">{x.count}</span>}
          </button>
        ))}
      </nav>

      <div class="spane" ref={paneRef} data-pane={pane}>
        <header class="sp-h">
          <div class="sp-t">
            <h2>{cur.title}</h2>
            <p>{cur.sub}</p>
          </div>
          {action}
        </header>

        {pane === "general" && (
          <div class="group">
            <Row label={tr("Giao diện", "Theme")} hint={tr("Auto: theo màu của trang đang mở.", "Auto: follows the colours of the open page.")}>
              <Segmented value={s.theme} options={[{ value: "auto", label: "Auto" }, { value: "dark", label: tr("Tối", "Dark") }, { value: "light", label: tr("Sáng", "Light") }]} onChange={(v) => upd({ theme: v })} />
            </Row>
            <Row label={tr("Ngôn ngữ", "Language")} setting="language">
              <Segmented
                value={s.language}
                options={[{ value: "vi", label: "Tiếng Việt" }, { value: "en", label: "English" }]}
                onChange={(v) => {
                  setLang(v); // switch now; the save follows with the other settings
                  upd({ language: v });
                }}
              />
            </Row>
          </div>
        )}

        {pane === "providers" && (
          <>
            {!s.providers.length && <div class="empty-card">{tr('Chưa có provider. Bấm "Thêm" và chọn loại; 9router chọn "OpenAI-compatible", Base URL http://localhost:20128/v1.', 'No provider yet. Press "Add" and pick a type; for 9router pick "OpenAI-compatible", Base URL http://localhost:20128/v1.')}</div>}
            {!!s.providers.length && (
              <div class="group list">
                {s.providers.map((p) => {
                  const pr = getPreset(p.preset);
                  const keyOk = !pr.needsKey || !!p.apiKey;
                  const v = (shown[p.id] as ProviderConfig | undefined) || p;
                  return (
                    <div key={p.id} class="gi">
                      <div class={`li ${open === p.id ? "open" : ""}`} onClick={() => toggle(p.id)}>
                        <span class={`plogo ${keyOk ? "" : "warn"}`} title={keyOk ? pr.name : tr("Chưa có API key", "No API key yet")}><ProviderLogo preset={p.preset} size={16} /></span>
                        <div class="main">
                          <div class="name">
                            <span class="nm">{v.name || tr("(chưa đặt tên)", "(unnamed)")}</span>
                            {msg[p.id] && <Badge st={msg[p.id]} />}
                          </div>
                          <div class="sub">{`${host(v.baseUrl) || tr("chưa có Base URL", "no Base URL")}${keyOk ? "" : tr(" · chưa có key", " · no key")}`}</div>
                        </div>
                        <div class="acts" onClick={(e) => e.stopPropagation()}>
                          <button class="icon ghost" data-act="test" title={tr("Kiểm tra kết nối", "Test connection")} onClick={() => fetchModels(p)}><IconRefresh size={15} /></button>
                          <button class="icon ghost" title={tr("Sửa", "Edit")} onClick={() => toggle(p.id)}><IconPencil size={15} /></button>
                          <button class="icon ghost" title={tr("Xoá", "Delete")} onClick={() => upd({ providers: s.providers.filter((x) => x.id !== p.id) })}><IconTrash size={15} /></button>
                        </div>
                      </div>
                      {open === p.id && (
                        <div class="edit" {...freeze(p)}>
                          <div class="grid2">
                            <div class="f">
                              <label>{tr("Tên", "Name")}</label>
                              <input value={p.name} onInput={(e) => updProv(p.id, { name: (e.target as HTMLInputElement).value })} />
                            </div>
                            <div class="f">
                              <label>{tr("Loại", "Type")}</label>
                              <Dropdown
                                variant="field"
                                align="right"
                                value={p.preset}
                                options={providerTypes()}
                                onChange={(v) => {
                                  const np = getPreset(v);
                                  updProv(p.id, { preset: np.id, protocol: np.protocol, baseUrl: np.baseUrl || p.baseUrl, headers: np.headers });
                                }}
                              />
                            </div>
                          </div>
                          <div class="f">
                            <label>Base URL</label>
                            <input value={p.baseUrl} placeholder={tr("vd. http://localhost:20128/v1", "e.g. http://localhost:20128/v1")} onInput={(e) => updProv(p.id, { baseUrl: (e.target as HTMLInputElement).value })} />
                          </div>
                          <div class="f">
                            <label>API key</label>
                            <div class="with-btn">
                              <input
                                type={(showKey === p.id ? "text" : "password") as "text"}
                                value={p.apiKey}
                                placeholder={pr.needsKey ? "sk-…" : tr("không bắt buộc", "optional")}
                                autocomplete="off"
                                spellcheck={false}
                                onInput={(e) => updProv(p.id, { apiKey: (e.target as HTMLInputElement).value })}
                              />
                              <button type="button" class="icon ghost" title={showKey === p.id ? tr("Ẩn key", "Hide key") : tr("Hiện key", "Show key")} onClick={() => setShowKey(showKey === p.id ? null : p.id)}>
                                {showKey === p.id ? <IconEyeOff size={15} /> : <IconEye size={15} />}
                              </button>
                            </div>
                          </div>
                          {pr.help && <div class="hint">{pr.help}</div>}
                          {(pr.suggest.fast || pr.suggest.smart) && (
                            <button class="link" onClick={() => addSuggested(p)}>+ {tr("Thêm model gợi ý", "Add suggested models")}</button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {pane === "models" && (
          <>
            {!s.models.length && <div class="empty-card">{s.providers.length ? tr('Chưa có model. Bấm "Thêm", hoặc mở một provider và bấm "Thêm model gợi ý".', 'No model yet. Press "Add", or open a provider and press "Add suggested models".') : tr("Thêm provider trước, rồi thêm model.", "Add a provider first, then a model.")}</div>}
            {!!s.models.length && (
              <div class="group list">
                {s.models.map((m) => {
                  const v = (shown[m.id] as ModelEntry | undefined) || m;
                  return (
                    <div key={m.id} class="gi">
                      <div class={`li ${open === m.id ? "open" : ""}`} onClick={() => toggle(m.id)}>
                        <span class={`plogo ${settings.activeModelId === m.id ? "on" : ""}`} title={settings.activeModelId === m.id ? tr("Đang dùng", "In use") : ""}>
                          <ProviderLogo preset={s.providers.find((p) => p.id === m.providerId)?.preset || "custom"} size={16} />
                        </span>
                        <div class="main">
                          <div class="name">
                            <span class="nm">{v.label || tr("(chưa đặt tên)", "(unnamed)")}</span>
                            {settings.activeModelId === m.id && <span class="tag">{tr("đang dùng", "in use")}</span>}
                            {msg[m.id] && <Badge st={msg[m.id]} />}
                          </div>
                          <div class="sub">{`${provName(v.providerId)} · ${v.model || tr("chưa có model id", "no model id")}`}</div>
                        </div>
                        <div class="acts" onClick={(e) => e.stopPropagation()}>
                          <button class="icon ghost" data-act="test" title={tr("Thử và đo tốc độ", "Test and measure speed")} disabled={!m.model || !m.providerId} onClick={() => bench(m)}><IconGauge size={15} /></button>
                          <button class="icon ghost" title={tr("Sửa", "Edit")} onClick={() => toggle(m.id)}><IconPencil size={15} /></button>
                          <button class="icon ghost" title={tr("Xoá", "Delete")} onClick={() => upd({ models: s.models.filter((x) => x.id !== m.id) })}><IconTrash size={15} /></button>
                        </div>
                      </div>
                      {open === m.id && (
                        <div class="edit grid2" {...freeze(m)}>
                          <div class="f">
                            <label>{tr("Tên", "Name")}</label>
                            <input value={m.label} onInput={(e) => updModel(m.id, { label: (e.target as HTMLInputElement).value })} />
                          </div>
                          <div class="f">
                            <label>Model id</label>
                            <ComboInput
                              name="model-id"
                              value={m.model}
                              options={models[m.providerId] || []}
                              placeholder={tr("vd. tên combo", "e.g. combo name")}
                              onChange={(v) => updModel(m.id, { model: v })}
                              onFocus={() => {
                                const p = s.providers.find((x) => x.id === m.providerId);
                                if (p && !models[p.id]) void fetchModels(p, true);
                              }}
                            />
                          </div>
                          <div class="f">
                            <label>Provider</label>
                            <Dropdown variant="field" value={m.providerId} options={s.providers.map((p) => ({ value: p.id, label: p.name, hint: host(p.baseUrl), icon: <ProviderLogo preset={p.preset} /> }))} onChange={(v) => updModel(m.id, { providerId: v })} />
                          </div>
                          <div class="f">
                            <label title={tr("Chỉ có tác dụng với provider hỗ trợ (OpenAI, OpenRouter)", "Only for providers that support it (OpenAI, OpenRouter)")}>Reasoning</label>
                            <Dropdown variant="field" align="right" value={m.reasoning || "default"} options={reasoning()} onChange={(v) => updModel(m.id, { reasoning: v as ModelEntry["reasoning"] })} />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {pane === "quiz" && (
          <div class="group">
            <Row label={tr("Nhớ các câu trước", "Remember earlier questions")} hint={tr("Gửi kèm ghi chú ngắn của tối đa 10 câu đã giải, để câu sau hỏi lại câu trước vẫn trả lời được. Tắt nếu quiz không cần, để tiết kiệm token.", "Sends short notes of up to 10 solved questions, so a question that refers back can be answered. Turn off when a quiz never does, to save tokens.")} toggle>
              <input type="checkbox" class="switch" data-set="quizMemory" checked={s.quizMemory !== false} onChange={(e) => upd({ quizMemory: (e.target as HTMLInputElement).checked })} />
            </Row>
            <Row label={tr("Chờ trước khi đọc lại", "Wait before reading again")} hint={tr('Bấm "Giải câu này" mà câu hỏi chưa hiện: chờ chừng này rồi đọc lại, tối đa 3 lần.', "Solve pressed before the question shows: wait this long, then read again, at most 3 times.")}>
              <span class="unit">
                <input
                  class="num"
                  type="number"
                  min={0}
                  max={5000}
                  step={50}
                  data-set="quizRetryMs"
                  value={s.quizRetryMs}
                  onInput={(e) => {
                    const v = Number((e.target as HTMLInputElement).value);
                    upd({ quizRetryMs: Number.isFinite(v) ? Math.max(0, Math.min(5000, v)) : 200 });
                  }}
                />
                ms
              </span>
            </Row>
          </div>
        )}

        {pane === "advanced" && (
          <div class="group">
            <Row label={tr("Thao tác thật (CDP)", "Trusted input (CDP)")} hint={tr("Click và gõ như người thật, cho site chặn thao tác giả lập. Khi cần: chỉ khi trang bỏ qua thao tác giả lập.", "Clicks and typing like a real user, for sites that block simulated input. When needed: only when a page ignores simulated input.")} stack>
              <Segmented value={s.cdpMode} options={[{ value: "fallback", label: tr("Khi cần", "When needed") }, { value: "always", label: tr("Luôn", "Always") }, { value: "off", label: tr("Tắt", "Off") }]} onChange={(v) => upd({ cdpMode: v })} />
            </Row>
            <Row label={tr("Cho phép chụp màn hình", "Allow screenshots")} hint={tr("Cho model xem hình trên trang (câu hỏi có ảnh, canvas). Tốn thêm token; model chỉ đọc chữ thì tự bỏ qua.", "Lets the model see pictures on the page (picture questions, canvas). Costs more tokens; skipped for text-only models.")} toggle>
              <input type="checkbox" class="switch" checked={!!s.vision} onChange={(e) => upd({ vision: (e.target as HTMLInputElement).checked })} />
            </Row>
            <Row label={tr("Chờ trang ổn định", "Wait for the page to settle")} hint={tr("Sau mỗi thao tác, chờ trang yên lặng chừng này trước khi đọc lại.", "After each action, wait for the page to be quiet this long before reading it again.")}>
              <span class="unit">
                <input class="num" type="number" min={50} max={2000} value={s.settleMs} onInput={(e) => upd({ settleMs: Number((e.target as HTMLInputElement).value) || 200 })} />
                ms
              </span>
            </Row>
          </div>
        )}

        {pane === "sites" && <ProfilesView />}

        {pane === "transfer" && <TransferView settings={{ ...s, activeModelId: settings.activeModelId }} onImport={applyImport} />}
      </div>

      <div class={`saved ${saved ? "show" : ""}`} role="status"><IconCheck size={14} /> {tr("Đã lưu", "Saved")}</div>
    </div>
  );
}
