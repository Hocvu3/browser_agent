import { useEffect, useRef, useState } from "preact/hooks";
import { LLMGateway } from "../core/llm/gateway";
import { getPreset, PRESETS } from "../core/llm/presets";
import { createAdapter } from "../core/llm/registry";
import type { ProviderConfig } from "../core/llm/types";
import type { ModelEntry, Settings } from "../shared/settings";
import { Dropdown, Segmented } from "./Dropdown";
import { IconCheck, IconChevron, IconGauge, IconPencil, IconPlus, IconRefresh, IconTrash } from "./icons";
import { ProfilesView } from "./ProfilesView";
import { TransferView } from "./TransferView";

const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const REASONING = [
  { value: "default", label: "Mặc định" },
  { value: "off", label: "Tắt" },
  { value: "low", label: "Thấp" },
  { value: "high", label: "Cao" },
];

function shortUrl(u: string): string {
  return u.replace(/^https?:\/\//, "").replace(/\/v1\/?$/, "");
}

// Compare settings ignoring the active model (picked from the chat, not here).
const key = (x: Settings) => JSON.stringify({ ...x, activeModelId: "" });

/** Settings save themselves shortly after each change and confirm with "Đã lưu". */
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
  const provName = (id: string) => s.providers.find((p) => p.id === id)?.name || "chưa chọn provider";

  function addModel() {
    const m: ModelEntry = { id: uid("m"), label: "Model mới", providerId: s.providers[0]?.id || "", model: "", reasoning: "default" };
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
    note(p.id, ids.length ? `Đã thêm ${ids.join(", ")}` : "Đã có đủ model gợi ý");
  }

  async function fetchModels(p: ProviderConfig) {
    note(p.id, "Đang kết nối…");
    try {
      const list = await createAdapter(p).listModels();
      setModels((m) => ({ ...m, [p.id]: list.map((x) => x.id) }));
      note(p.id, `✓ Kết nối được · ${list.length} model`);
    } catch (e) {
      note(p.id, `✗ ${(e as Error).message}`);
    }
  }

  async function bench(m: ModelEntry) {
    note(m.id, "Đang đo…");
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
          <span>Giao diện</span>
          <Segmented value={s.theme} options={[{ value: "auto", label: "Auto" }, { value: "dark", label: "Tối" }, { value: "light", label: "Sáng" }]} onChange={(v) => upd({ theme: v })} />
        </div>
      </section>

      <details class="sec" open={sec.providers} onToggle={(e) => setSec((x) => ({ ...x, providers: (e.target as HTMLDetailsElement).open }))}>
        <summary class="sec-h">
          <span class="grow">Providers{s.providers.length ? ` (${s.providers.length})` : ""}</span>
          <span onClick={(e) => e.preventDefault()}>
          <Dropdown
            name="add-provider"
            title="Thêm provider"
            align="right"
            value=""
            trigger={<IconPlus size={15} />}
            options={PRESETS.map((x) => ({ value: x.id, label: x.name, hint: x.baseUrl ? shortUrl(x.baseUrl) : undefined }))}
            onChange={addProvider}
          />
          </span>
          <IconChevron size={14} />
        </summary>
        {!s.providers.length && <div class="hint">Chưa có provider. Bấm + và chọn loại; 9router chọn "OpenAI-compatible", Base URL http://localhost:20128/v1.</div>}
        {s.providers.map((p) => {
          const pr = getPreset(p.preset);
          const keyOk = !pr.needsKey || !!p.apiKey;
          return (
            <div key={p.id}>
              <div class={`li ${open === p.id ? "open" : ""}`} onClick={() => toggle(p.id)}>
                <span class={`dot ${keyOk ? "ok" : "warn"}`} title={keyOk ? "" : "Chưa có API key"} />
                <div class="main">
                  <div class="name">{p.name}</div>
                  <div class="sub">{msg[p.id] || `${shortUrl(p.baseUrl)}${keyOk ? "" : " · chưa có key"}`}</div>
                </div>
                <div class="acts" onClick={(e) => e.stopPropagation()}>
                  <button class="icon ghost" title="Kiểm tra kết nối" onClick={() => fetchModels(p)}><IconRefresh size={15} /></button>
                  <button class="icon ghost" title="Sửa" onClick={() => toggle(p.id)}><IconPencil size={15} /></button>
                  <button class="icon ghost" title="Xoá" onClick={() => upd({ providers: s.providers.filter((x) => x.id !== p.id) })}><IconTrash size={15} /></button>
                </div>
              </div>
              {open === p.id && (
                <div class="edit">
                  <div class="grid2">
                    <div class="f">
                      <label>Tên</label>
                      <input value={p.name} onInput={(e) => updProv(p.id, { name: (e.target as HTMLInputElement).value })} />
                    </div>
                    <div class="f">
                      <label>Loại</label>
                      <Dropdown
                        variant="field"
                        value={p.preset}
                        options={PRESETS.map((x) => ({ value: x.id, label: x.name }))}
                        onChange={(v) => {
                          const np = getPreset(v);
                          updProv(p.id, { preset: np.id, protocol: np.protocol, baseUrl: np.baseUrl || p.baseUrl, headers: np.headers });
                        }}
                      />
                    </div>
                  </div>
                  <div class="f">
                    <label>Base URL</label>
                    <input value={p.baseUrl} placeholder="vd. http://localhost:20128/v1" onInput={(e) => updProv(p.id, { baseUrl: (e.target as HTMLInputElement).value })} />
                  </div>
                  <div class="f">
                    <label>API key</label>
                    <input type="password" value={p.apiKey} placeholder={pr.needsKey ? "sk-…" : "không bắt buộc"} onInput={(e) => updProv(p.id, { apiKey: (e.target as HTMLInputElement).value })} />
                  </div>
                  {pr.help && <div class="hint">{pr.help}</div>}
                  {(pr.suggest.fast || pr.suggest.smart) && (
                    <button class="link" onClick={() => addSuggested(p)}>+ Thêm model gợi ý</button>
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
            title={s.providers.length ? "Thêm model" : "Thêm provider trước"}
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
        {!s.models.length && <div class="hint">{s.providers.length ? "Chưa có model. Bấm + để thêm." : "Thêm provider ở trên trước, rồi thêm model."}</div>}
        {s.models.map((m) => (
          <div key={m.id}>
            <div class={`li ${open === m.id ? "open" : ""}`} onClick={() => toggle(m.id)}>
              <span class={`dot ${settings.activeModelId === m.id ? "on" : ""}`} title={settings.activeModelId === m.id ? "Đang dùng" : ""} />
              <div class="main">
                <div class="name">{m.label || "(chưa đặt tên)"}</div>
                <div class="sub">{msg[m.id] || `${provName(m.providerId)} · ${m.model || "chưa chọn model id"}`}</div>
              </div>
              <div class="acts" onClick={(e) => e.stopPropagation()}>
                <button class="icon ghost" title="Benchmark" onClick={() => bench(m)}><IconGauge size={15} /></button>
                <button class="icon ghost" title="Sửa" onClick={() => toggle(m.id)}><IconPencil size={15} /></button>
                <button class="icon ghost" title="Xoá" onClick={() => upd({ models: s.models.filter((x) => x.id !== m.id) })}><IconTrash size={15} /></button>
              </div>
            </div>
            {open === m.id && (
              <div class="edit grid2">
                <div class="f">
                  <label>Tên</label>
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
                  <Dropdown variant="field" value={m.providerId} options={s.providers.map((p) => ({ value: p.id, label: p.name, hint: shortUrl(p.baseUrl) }))} onChange={(v) => updModel(m.id, { providerId: v })} />
                </div>
                <div class="f">
                  <label title="Chỉ có tác dụng với provider hỗ trợ (OpenAI, OpenRouter)">Reasoning</label>
                  <Dropdown variant="field" value={m.reasoning || "default"} options={REASONING} onChange={(v) => updModel(m.id, { reasoning: v as ModelEntry["reasoning"] })} />
                </div>
              </div>
            )}
          </div>
        ))}
      </details>


      <details class="sec">
        <summary class="sec-h">
          Nâng cao
          <IconChevron size={14} />
        </summary>
        <div class="kv">
          <span title="CDP / chrome.debugger: input thật như người dùng, cho site chống bot">Trusted input</span>
          <Segmented value={s.cdpMode} options={[{ value: "fallback", label: "Khi cần" }, { value: "always", label: "Luôn" }, { value: "off", label: "Tắt" }]} onChange={(v) => upd({ cdpMode: v })} />
        </div>
        {(
          [
            ["vision", "Cho phép chụp màn hình"],
          ] as const
        ).map(([k, text]) => (
          <label class="kv" key={k}>
            <span>{text}</span>
            <input type="checkbox" class="switch" checked={!!s[k]} onChange={(e) => upd({ [k]: (e.target as HTMLInputElement).checked } as Partial<Settings>)} />
          </label>
        ))}
        <div class="kv">
          <span>Chờ trang ổn định (ms)</span>
          <input class="num" type="number" min={50} max={2000} value={s.settleMs} onInput={(e) => upd({ settleMs: Number((e.target as HTMLInputElement).value) || 200 })} />
        </div>
      </details>

      <ProfilesView />

      <TransferView settings={{ ...s, activeModelId: settings.activeModelId }} onImport={applyImport} />

      <div class={`saved ${saved ? "show" : ""}`} role="status"><IconCheck size={14} /> Đã lưu</div>
    </div>
  );
}
