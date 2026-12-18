import { useState } from "preact/hooks";
import { LLMGateway } from "../core/llm/gateway";
import { getPreset, PRESETS } from "../core/llm/presets";
import { createAdapter } from "../core/llm/registry";
import type { ProviderConfig } from "../core/llm/types";
import type { ModelEntry, Settings } from "../shared/settings";
import { IconGauge, IconPlus, IconRefresh, IconTrash } from "./icons";
import { ProfilesView } from "./ProfilesView";

const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function SettingsView({ settings, onSave }: { settings: Settings; onSave: (s: Settings) => Promise<void> }) {
  const [s, setS] = useState<Settings>(settings);
  const [models, setModels] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState("");

  const upd = (patch: Partial<Settings>) => setS((x) => ({ ...x, ...patch }));
  const updProv = (id: string, patch: Partial<ProviderConfig>) => upd({ providers: s.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const updModel = (id: string, patch: Partial<ModelEntry>) => upd({ models: s.models.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  const note = (k: string, v: string) => setMsg((m) => ({ ...m, [k]: v }));

  function addProvider(presetId: string) {
    const pr = getPreset(presetId);
    upd({ providers: [...s.providers, { id: uid("p"), name: pr.name, preset: pr.id, protocol: pr.protocol, baseUrl: pr.baseUrl, apiKey: "", headers: pr.headers }] });
  }

  function addModel(providerId = s.providers[0]?.id || "", model = "", label = "") {
    upd({ models: [...s.models, { id: uid("m"), label: label || model || "Model mới", providerId, model, reasoning: "default" }] });
  }

  function addSuggested(p: ProviderConfig) {
    const pr = getPreset(p.preset);
    const ids = [pr.suggest.fast, pr.suggest.smart].filter((x): x is string => !!x && !s.models.some((m) => m.providerId === p.id && m.model === x));
    upd({ models: [...s.models, ...ids.map((model) => ({ id: uid("m"), label: model, providerId: p.id, model, reasoning: "default" as const }))] });
  }

  async function fetchModels(p: ProviderConfig) {
    note(p.id, "Đang tải danh sách model…");
    try {
      const list = await createAdapter(p).listModels();
      setModels((m) => ({ ...m, [p.id]: list.map((x) => x.id) }));
      note(p.id, `✓ ${list.length} model`);
    } catch (e) {
      note(p.id, `✗ ${(e as Error).message}`);
    }
  }

  async function bench(m: ModelEntry) {
    note(m.id, "Đang đo…");
    try {
      const r = await new LLMGateway(s).benchmark(m.id);
      note(m.id, `✓ TTFT ${r.ttft}ms · tổng ${r.ms}ms · ~${r.tokPerSec} tok/s`);
    } catch (e) {
      note(m.id, `✗ ${(e as Error).message}`);
    }
  }

  async function save() {
    if (!s.models.length) {
      setSaved("Cần ít nhất 1 model");
      return;
    }
    // The model picked in the header meanwhile wins, unless it was deleted here.
    const active = s.models.some((m) => m.id === settings.activeModelId) ? settings.activeModelId : s.models[0].id;
    await onSave({ ...s, activeModelId: active });
    setSaved("Đã lưu ✓");
    setTimeout(() => setSaved(""), 1500);
  }

  return (
    <div class="page">
      <div class="card">
        <h3>Models</h3>
        <p class="muted">
          Danh sách model để chọn ở ô dưới khung chat (giống chọn Opus hay Sonnet). Mọi việc đều chạy bằng đúng model đang chọn: không tự chuyển model, kể cả khi lỗi.
        </p>
        {s.models.map((m) => (
          <div key={m.id} style="border-top:1px solid var(--line);padding-top:8px;margin-top:8px">
            <div class="grid2">
              <div>
                <label>Tên hiển thị</label>
                <input value={m.label} onInput={(e) => updModel(m.id, { label: (e.target as HTMLInputElement).value })} />
              </div>
              <div>
                <label>Provider</label>
                <select value={m.providerId} onChange={(e) => updModel(m.id, { providerId: (e.target as HTMLSelectElement).value })}>
                  {s.providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label>Model id</label>
                <input list={`ml-${m.id}`} value={m.model} placeholder="vd. 9Router_Turbo" onInput={(e) => updModel(m.id, { model: (e.target as HTMLInputElement).value })} />
                <datalist id={`ml-${m.id}`}>
                  {(models[m.providerId] || []).map((x) => (
                    <option key={x} value={x} />
                  ))}
                </datalist>
              </div>
              <div>
                <label>Reasoning</label>
                <select value={m.reasoning || "default"} onChange={(e) => updModel(m.id, { reasoning: (e.target as HTMLSelectElement).value as ModelEntry["reasoning"] })}>
                  <option value="default">Mặc định của model</option>
                  <option value="off">Tắt / tối thiểu</option>
                  <option value="low">Thấp</option>
                  <option value="high">Cao</option>
                </select>
              </div>
            </div>
            <div class="inline" style="margin-top:6px">
              <button class="icon" title="Benchmark: đo TTFT và tốc độ" onClick={() => bench(m)}><IconGauge /></button>
              <button class="icon" title="Xoá model" onClick={() => upd({ models: s.models.filter((x) => x.id !== m.id) })} disabled={s.models.length <= 1}><IconTrash /></button>
              <span class="muted">{msg[m.id]}{settings.activeModelId === m.id ? " · đang dùng" : ""}</span>
            </div>
          </div>
        ))}
        <div style="margin-top:10px">
          <button class="withicon" onClick={() => addModel()}><IconPlus size={14} /> Thêm model</button>
        </div>
        <p class="muted">
          "Reasoning" chỉ có tác dụng với provider hỗ trợ tham số này (OpenAI, OpenRouter). Với 9router, hãy chọn combo hoặc model tương ứng.
        </p>
      </div>

      <div class="card">
        <h3>Providers</h3>
        {s.providers.map((p) => {
          const pr = getPreset(p.preset);
          return (
            <div key={p.id} style="border-top:1px solid var(--line);padding-top:8px;margin-top:8px">
              <div class="grid2">
                <div>
                  <label>Tên</label>
                  <input value={p.name} onInput={(e) => updProv(p.id, { name: (e.target as HTMLInputElement).value })} />
                </div>
                <div>
                  <label>Loại ({pr.protocol === "anthropic" ? "Anthropic API" : "OpenAI-compatible"})</label>
                  <select
                    value={p.preset}
                    onChange={(e) => {
                      const np = getPreset((e.target as HTMLSelectElement).value);
                      updProv(p.id, { preset: np.id, protocol: np.protocol, baseUrl: np.baseUrl || p.baseUrl, headers: np.headers });
                    }}
                  >
                    {PRESETS.map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <label>Base URL</label>
              <input value={p.baseUrl} onInput={(e) => updProv(p.id, { baseUrl: (e.target as HTMLInputElement).value })} />
              <label>API key {pr.needsKey ? "" : "(không bắt buộc)"}</label>
              <input type="password" value={p.apiKey} onInput={(e) => updProv(p.id, { apiKey: (e.target as HTMLInputElement).value })} placeholder="sk-…" />
              {pr.help && <p class="muted">{pr.help}</p>}
              <div class="inline" style="margin-top:6px">
                <button class="icon" title="Lấy danh sách model (kiểm tra kết nối)" onClick={() => fetchModels(p)}><IconRefresh /></button>
                {(pr.suggest.fast || pr.suggest.smart) && <button class="withicon" title="Thêm model gợi ý của provider này" onClick={() => addSuggested(p)}><IconPlus size={14} /> Model gợi ý</button>}
                <button class="icon" title="Xoá provider" onClick={() => upd({ providers: s.providers.filter((x) => x.id !== p.id) })} disabled={s.providers.length <= 1}><IconTrash /></button>
              </div>
              <div class="muted">{msg[p.id]}</div>
            </div>
          );
        })}
        <label>Thêm provider</label>
        <select onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) addProvider(v); (e.target as HTMLSelectElement).value = ""; }}>
          <option value="">+ Chọn provider…</option>
          {PRESETS.map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </select>
      </div>

      <div class="card">
        <h3>Giao diện</h3>
        <label>Theme</label>
        <select value={s.theme} onChange={(e) => upd({ theme: (e.target as HTMLSelectElement).value as Settings["theme"] })}>
          <option value="auto">Auto: theo màu của site đang mở</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </div>

      <div class="card">
        <h3>Hành vi</h3>
        <label>Trusted input (CDP / chrome.debugger)</label>
        <select value={s.cdpMode} onChange={(e) => upd({ cdpMode: (e.target as HTMLSelectElement).value as Settings["cdpMode"] })}>
          <option value="fallback">Dự phòng: chỉ khi trang bỏ qua sự kiện giả lập (khuyên dùng)</option>
          <option value="always">Luôn dùng (giống người dùng thật nhất, chậm hơn một chút)</option>
          <option value="off">Tắt</option>
        </select>
        {[
          ["autoSubmit", "Tự bấm Nộp bài / Submit cuối mà không hỏi"],
          ["confirmSensitive", "Hỏi trước khi bấm nút thanh toán / mua / xoá / gửi"],
          ["vision", "Cho agent chụp màn hình (cần model có vision)"],
        ].map(([k, text]) => (
          <div class="inline" key={k} style="margin-top:6px">
            <input type="checkbox" checked={!!(s as unknown as Record<string, unknown>)[k]} onChange={(e) => upd({ [k]: (e.target as HTMLInputElement).checked } as Partial<Settings>)} />
            <span>{text}</span>
          </div>
        ))}
        <div class="grid2">
          <div>
            <label>Số bước tối đa / task</label>
            <input type="number" min={1} max={200} value={s.maxSteps} onInput={(e) => upd({ maxSteps: Number((e.target as HTMLInputElement).value) || 40 })} />
          </div>
          <div>
            <label>Thời gian chờ trang ổn định (ms)</label>
            <input type="number" min={50} max={2000} value={s.settleMs} onInput={(e) => upd({ settleMs: Number((e.target as HTMLInputElement).value) || 200 })} />
          </div>
        </div>
      </div>
      <ProfilesView />
      <div class="savebar inline">
        <button class="primary" onClick={save}>Lưu</button>
        <span class="ok">{saved}</span>
      </div>
    </div>
  );
}
