import { useState } from "preact/hooks";
import { LLMGateway } from "../core/llm/gateway";
import { getPreset, PRESETS } from "../core/llm/presets";
import { createAdapter } from "../core/llm/registry";
import type { ProviderConfig } from "../core/llm/types";
import type { ModelRole, Settings } from "../shared/settings";

export function SettingsView({ settings, onSave }: { settings: Settings; onSave: (s: Settings) => Promise<void> }) {
  const [s, setS] = useState<Settings>(settings);
  const [models, setModels] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState("");

  const upd = (patch: Partial<Settings>) => setS((x) => ({ ...x, ...patch }));
  const updProv = (id: string, patch: Partial<ProviderConfig>) => upd({ providers: s.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const note = (k: string, v: string) => setMsg((m) => ({ ...m, [k]: v }));

  function addProvider(presetId: string) {
    const pr = getPreset(presetId);
    const id = `p_${presetId}_${Date.now().toString(36)}`;
    upd({ providers: [...s.providers, { id, name: pr.name, preset: pr.id, protocol: pr.protocol, baseUrl: pr.baseUrl, apiKey: "", headers: pr.headers }] });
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

  async function bench(role: ModelRole) {
    note(role, "Đang đo…");
    try {
      const r = await new LLMGateway(s).benchmark(role);
      note(role, `✓ ${r.model}: TTFT ${r.ttft}ms · tổng ${r.ms}ms · ~${r.tokPerSec} tok/s`);
    } catch (e) {
      note(role, `✗ ${(e as Error).message}`);
    }
  }

  function setRole(role: ModelRole, patch: Partial<Settings["roles"][ModelRole]>) {
    upd({ roles: { ...s.roles, [role]: { ...s.roles[role], ...patch } } });
  }

  async function save() {
    await onSave(s);
    setSaved("Đã lưu ✓");
    setTimeout(() => setSaved(""), 1500);
  }

  const allModels = (pid: string) => models[pid] || [];

  return (
    <div class="page">
      <div class="card">
        <h3>Model theo vai trò</h3>
        <p class="muted">
          <b>fast</b>: các bước hành động và trả lời quiz (cần nhanh). <b>smart</b>: model reasoning, chậm mà chắc. Dùng để nhận diện layout lạ, hỏi lại câu chưa chắc, và làm fallback khi model fast lỗi.
        </p>
        {(["fast", "smart"] as ModelRole[]).map((role) => (
          <div key={role}>
            <label>{role === "fast" ? "Fast (nhanh)" : "Smart (reasoning)"}</label>
            <div class="grid2">
              <select value={s.roles[role].providerId} onChange={(e) => setRole(role, { providerId: (e.target as HTMLSelectElement).value })}>
                {s.providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <input list={`models-${role}`} value={s.roles[role].model} placeholder="model id" onInput={(e) => setRole(role, { model: (e.target as HTMLInputElement).value })} />
              <datalist id={`models-${role}`}>
                {allModels(s.roles[role].providerId).map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
            <div class="inline" style="margin-top:6px">
              <button onClick={() => bench(role)}>Benchmark</button>
              <span class="muted">{msg[role]}</span>
            </div>
          </div>
        ))}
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
                <button onClick={() => fetchModels(p)}>Lấy danh sách model</button>
                {pr.suggest.fast && (
                  <button onClick={() => upd({ roles: { fast: { providerId: p.id, model: pr.suggest.fast! }, smart: { providerId: p.id, model: pr.suggest.smart || pr.suggest.fast! } } })}>
                    Dùng gợi ý
                  </button>
                )}
                <button onClick={() => upd({ providers: s.providers.filter((x) => x.id !== p.id) })} disabled={s.providers.length <= 1}>Xoá</button>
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
        <h3>Hành vi</h3>
        <label>Trusted input (CDP / chrome.debugger)</label>
        <select value={s.cdpMode} onChange={(e) => upd({ cdpMode: (e.target as HTMLSelectElement).value as Settings["cdpMode"] })}>
          <option value="fallback">Dự phòng: chỉ khi trang bỏ qua sự kiện giả lập (khuyên dùng)</option>
          <option value="always">Luôn dùng (giống người dùng thật nhất, chậm hơn một chút)</option>
          <option value="off">Tắt</option>
        </select>
        {[
          ["answerWithSmart", "Trả lời quiz bằng model reasoning (chính xác hơn, chậm hơn)"],
          ["recheckLowConfidence", "Hỏi lại model reasoning cho câu model nhanh chưa chắc"],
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
      <div class="inline">
        <button class="primary" onClick={save}>Lưu</button>
        <span class="ok">{saved}</span>
      </div>
    </div>
  );
}
