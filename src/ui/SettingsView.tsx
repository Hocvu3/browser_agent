import { useEffect, useRef, useState } from "preact/hooks";
import { LLMGateway } from "../core/llm/gateway";
import { getPreset, PRESETS } from "../core/llm/presets";
import { createAdapter } from "../core/llm/registry";
import type { ProviderConfig } from "../core/llm/types";
import type { ModelEntry, Settings } from "../shared/settings";
import { Dropdown, Segmented } from "./Dropdown";
import { IconCheck, IconChevron, IconGauge, IconPencil, IconPlus, IconRefresh, IconSignalHigh, IconSignalLow, IconSliders, IconTrash, IconZap } from "./icons";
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

// Compare settings ignoring the active model (picked from the chat, not here).
const key = (x: Settings) => JSON.stringify({ ...x, activeModelId: "" });

/** Settings save themselves shortly after each change and confirm with "Đã lưu" / "Saved". */
export function SettingsView({ settings, onSave }: { settings: Settings; onSave: (s: Settings) => Promise<void> }) {
  const [s, setS] = useState<Settings>(settings);
  const [open, setOpen] = useState<string | null>(null);
  // Providers / Models sections: collapsed like the others, open when still empty.
  const [sec, setSec] = useState({ providers: !settings.providers.length, models: !settings.models.length });
  const [models, setModels] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState<Record<string, string>>({});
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
  const updProv = (id: string, patch: Partial<ProviderConfig>) => upd({ providers: s.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const updModel = (id: string, patch: Partial<ModelEntry>) => upd({ models: s.models.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  const note = (k: string, v: string) => setMsg((m) => ({ ...m, [k]: v }));
  const toggle = (id: string) => setOpen(open === id ? null : id);
  const provName = (id: string) => s.providers.find((p) => p.id === id)?.name || tr("chưa chọn provider", "no provider");

  function addModel() {
    const m: ModelEntry = { id: uid("m"), label: tr("Model mới", "New model"), providerId: s.providers[0]?.id || "", model: "", reasoning: "default" };
    upd({ models: [...s.models, m] });
    setSec((x) => ({ ...x, models: true }));
    setOpen(m.id);
  }

  function addProvider(presetId: string) {
    const pr = getPreset(presetId);
    const p: ProviderConfig = { id: uid("p"), name: pr.name, preset: pr.id, protocol: pr.protocol, baseUrl: pr.baseUrl, apiKey: "", headers: pr.headers };
    upd({ providers: [...s.providers, p] });
    setSec((x) => ({ ...x, providers: true }));
    setOpen(p.id);
  }

  function addSuggested(p: ProviderConfig) {
    const pr = getPreset(p.preset);
    const ids = [pr.suggest.fast, pr.suggest.smart].filter((x): x is string => !!x && !s.models.some((m) => m.providerId === p.id && m.model === x));
    upd({ models: [...s.models, ...ids.map((model) => ({ id: uid("m"), label: model, providerId: p.id, model, reasoning: "default" as const }))] });
    note(p.id, ids.length ? tr(`Đã thêm ${ids.join(", ")}`, `Added ${ids.join(", ")}`) : tr("Đã có đủ model gợi ý", "Suggested models already added"));
  }

  async function fetchModels(p: ProviderConfig) {
    note(p.id, tr("Đang kết nối…", "Connecting…"));
    try {
      const list = await createAdapter(p).listModels();
      setModels((m) => ({ ...m, [p.id]: list.map((x) => x.id) }));
      note(p.id, tr(`✓ Kết nối được · ${list.length} model`, `✓ Connected · ${list.length} models`));
    } catch (e) {
      note(p.id, `✗ ${(e as Error).message}`);
    }
  }

  async function bench(m: ModelEntry) {
    note(m.id, tr("Đang đo…", "Measuring…"));
    try {
      const r = await new LLMGateway(s).benchmark(m.id);
      note(m.id, `TTFT ${r.ttft}ms · ${r.ms}ms · ${r.tokPerSec} tok/s`);
    } catch (e) {
      note(m.id, `✗ ${(e as Error).message}`);
    }
  }

  return (
    <div class="set">
      <section class="sec">
        <div class="kv">
          <span>{tr("Giao diện", "Theme")}</span>
          <Segmented value={s.theme} options={[{ value: "auto", label: "Auto" }, { value: "dark", label: tr("Tối", "Dark") }, { value: "light", label: tr("Sáng", "Light") }]} onChange={(v) => upd({ theme: v })} />
        </div>
        <div class="kv" data-setting="language">
          <span>{tr("Ngôn ngữ", "Language")}</span>
          <Segmented
            value={s.language}
            options={[{ value: "vi", label: "Tiếng Việt" }, { value: "en", label: "English" }]}
            onChange={(v) => {
              setLang(v); // switch now; the save follows with the other settings
              upd({ language: v });
            }}
          />
        </div>
      </section>

      <details class="sec" open={sec.providers} onToggle={(e) => setSec((x) => ({ ...x, providers: (e.target as HTMLDetailsElement).open }))}>
        <summary class="sec-h">
          <span class="grow">Providers{s.providers.length ? ` (${s.providers.length})` : ""}</span>
          <span onClick={(e) => e.preventDefault()}>
          <Dropdown
            name="add-provider"
            title={tr("Thêm provider", "Add provider")}
            align="right"
            value=""
            trigger={<IconPlus size={15} />}
            options={providerTypes()}
            onChange={addProvider}
          />
          </span>
          <IconChevron size={14} />
        </summary>
        {!s.providers.length && <div class="hint">{tr('Chưa có provider. Bấm + và chọn loại; 9router chọn "OpenAI-compatible", Base URL http://localhost:20128/v1.', 'No provider yet. Press + and pick a type; for 9router pick "OpenAI-compatible", Base URL http://localhost:20128/v1.')}</div>}
        {s.providers.map((p) => {
          const pr = getPreset(p.preset);
          const keyOk = !pr.needsKey || !!p.apiKey;
          return (
            <div key={p.id}>
              <div class={`li ${open === p.id ? "open" : ""}`} onClick={() => toggle(p.id)}>
                <span class={`plogo ${keyOk ? "" : "warn"}`} title={keyOk ? pr.name : tr("Chưa có API key", "No API key yet")}><ProviderLogo preset={p.preset} size={16} /></span>
                <div class="main">
                  <div class="name">{p.name}</div>
                  <div class="sub">{msg[p.id] || `${host(p.baseUrl)}${keyOk ? "" : tr(" · chưa có key", " · no key")}`}</div>
                </div>
                <div class="acts" onClick={(e) => e.stopPropagation()}>
                  <button class="icon ghost" title={tr("Kiểm tra kết nối", "Test connection")} onClick={() => fetchModels(p)}><IconRefresh size={15} /></button>
                  <button class="icon ghost" title={tr("Sửa", "Edit")} onClick={() => toggle(p.id)}><IconPencil size={15} /></button>
                  <button class="icon ghost" title={tr("Xoá", "Delete")} onClick={() => upd({ providers: s.providers.filter((x) => x.id !== p.id) })}><IconTrash size={15} /></button>
                </div>
              </div>
              {open === p.id && (
                <div class="edit">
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
                    <input type="password" value={p.apiKey} placeholder={pr.needsKey ? "sk-…" : tr("không bắt buộc", "optional")} onInput={(e) => updProv(p.id, { apiKey: (e.target as HTMLInputElement).value })} />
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
      </details>

      <details class="sec" open={sec.models} onToggle={(e) => setSec((x) => ({ ...x, models: (e.target as HTMLDetailsElement).open }))}>
        <summary class="sec-h">
          <span class="grow">Models{s.models.length ? ` (${s.models.length})` : ""}</span>
          <button
            class="icon ghost"
            title={s.providers.length ? tr("Thêm model", "Add model") : tr("Thêm provider trước", "Add a provider first")}
            disabled={!s.providers.length}
            onClick={(e) => {
              e.preventDefault();
              addModel();
            }}
          >
            <IconPlus size={15} />
          </button>
          <IconChevron size={14} />
        </summary>
        {!s.models.length && <div class="hint">{s.providers.length ? tr("Chưa có model. Bấm + để thêm.", "No model yet. Press + to add one.") : tr("Thêm provider ở trên trước, rồi thêm model.", "Add a provider above first, then a model.")}</div>}
        {s.models.map((m) => (
          <div key={m.id}>
            <div class={`li ${open === m.id ? "open" : ""}`} onClick={() => toggle(m.id)}>
              <span class={`plogo ${settings.activeModelId === m.id ? "on" : ""}`} title={settings.activeModelId === m.id ? tr("Đang dùng", "In use") : ""}>
                <ProviderLogo preset={s.providers.find((p) => p.id === m.providerId)?.preset || "custom"} size={16} />
              </span>
              <div class="main">
                <div class="name">{m.label || tr("(chưa đặt tên)", "(unnamed)")}</div>
                <div class="sub">{msg[m.id] || `${provName(m.providerId)} · ${m.model || tr("chưa chọn model id", "no model id")}`}</div>
              </div>
              <div class="acts" onClick={(e) => e.stopPropagation()}>
                <button class="icon ghost" title="Benchmark" onClick={() => bench(m)}><IconGauge size={15} /></button>
                <button class="icon ghost" title={tr("Sửa", "Edit")} onClick={() => toggle(m.id)}><IconPencil size={15} /></button>
                <button class="icon ghost" title={tr("Xoá", "Delete")} onClick={() => upd({ models: s.models.filter((x) => x.id !== m.id) })}><IconTrash size={15} /></button>
              </div>
            </div>
            {open === m.id && (
              <div class="edit grid2">
                <div class="f">
                  <label>{tr("Tên", "Name")}</label>
                  <input value={m.label} onInput={(e) => updModel(m.id, { label: (e.target as HTMLInputElement).value })} />
                </div>
                <div class="f">
                  <label>Model id</label>
                  <input
                    list={`ml-${m.id}`}
                    value={m.model}
                    placeholder="9Router_Turbo"
                    onInput={(e) => updModel(m.id, { model: (e.target as HTMLInputElement).value })}
                    onFocus={() => {
                      const p = s.providers.find((x) => x.id === m.providerId);
                      if (p && !models[p.id]) void fetchModels(p);
                    }}
                  />
                  <datalist id={`ml-${m.id}`}>
                    {(models[m.providerId] || []).map((x) => <option key={x} value={x} />)}
                  </datalist>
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
        ))}
      </details>


      <details class="sec">
        <summary class="sec-h" data-sec="advanced">
          {tr("Nâng cao", "Advanced")}
          <IconChevron size={14} />
        </summary>
        <div class="kv">
          <span title={tr("CDP / chrome.debugger: input thật như người dùng, cho site chống bot", "CDP / chrome.debugger: real user-like input, for sites that block bots")}>Trusted input</span>
          <Segmented value={s.cdpMode} options={[{ value: "fallback", label: tr("Khi cần", "When needed") }, { value: "always", label: tr("Luôn", "Always") }, { value: "off", label: tr("Tắt", "Off") }]} onChange={(v) => upd({ cdpMode: v })} />
        </div>
        {(
          [
            ["vision", tr("Cho phép chụp màn hình", "Allow screenshots")],
          ] as const
        ).map(([k, text]) => (
          <label class="kv" key={k}>
            <span>{text}</span>
            <input type="checkbox" class="switch" checked={!!s[k]} onChange={(e) => upd({ [k]: (e.target as HTMLInputElement).checked } as Partial<Settings>)} />
          </label>
        ))}
        <div class="kv">
          <span>{tr("Chờ trang ổn định (ms)", "Wait for the page to settle (ms)")}</span>
          <input class="num" type="number" min={50} max={2000} value={s.settleMs} onInput={(e) => upd({ settleMs: Number((e.target as HTMLInputElement).value) || 200 })} />
        </div>
      </details>

      <ProfilesView />

      <TransferView settings={{ ...s, activeModelId: settings.activeModelId }} onImport={applyImport} />

      <div class={`saved ${saved ? "show" : ""}`} role="status"><IconCheck size={14} /> {tr("Đã lưu", "Saved")}</div>
    </div>
  );
}
