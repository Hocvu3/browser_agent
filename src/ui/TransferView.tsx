// "Chuyển cấu hình" section of Settings: export the setup as an encrypted string,
// or import one, to clone it to another Chrome profile / machine.

import { useState } from "preact/hooks";
import type { Settings } from "../shared/settings";
import { exportSettings, importSettings, MIN_PASSPHRASE } from "../shared/transfer";
import { IconCheck, IconChevron, IconCopy, IconDownload, IconUpload } from "./icons";

export function TransferView({ settings, onImport }: { settings: Settings; onImport: (s: Settings) => Promise<void> }) {
  const [mode, setMode] = useState<"export" | "import" | null>(null);
  const [pass, setPass] = useState("");
  const [out, setOut] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const open = (m: "export" | "import") => {
    setMode(mode === m ? null : m);
    setPass("");
    setOut("");
    setText("");
    setMsg(null);
  };

  async function doExport() {
    setBusy(true);
    setMsg(null);
    try {
      setOut(await exportSettings(settings, pass));
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function doImport() {
    setBusy(true);
    setMsg(null);
    try {
      const s = await importSettings(text, pass);
      await onImport(s);
      setMsg({ ok: true, text: `Đã nhập ${s.providers.length} provider, ${s.models.length} model. Cấu hình cũ đã được thay.` });
      setText("");
      setPass("");
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(out);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const passField = (
    <input
      type="password"
      placeholder={`Mật khẩu (ít nhất ${MIN_PASSPHRASE} ký tự)`}
      value={pass}
      autocomplete="new-password"
      onInput={(e) => setPass((e.target as HTMLInputElement).value)}
      onKeyDown={(e) => e.key === "Enter" && (mode === "export" ? doExport() : doImport())}
    />
  );

  return (
    <details class="sec">
      <summary class="sec-h">
        Chuyển cấu hình
        <IconChevron size={14} />
      </summary>
      <div class="hint">Xuất provider, API key, model và cài đặt thành một chuỗi mã hoá; dán sang profile hoặc máy khác để dùng ngay, không cần tài khoản.</div>
      <div class="inline" style="margin:8px 0 4px">
        <button class={`withicon ${mode === "export" ? "on-outline" : ""}`} data-transfer="export" onClick={() => open("export")}><IconUpload size={14} /> Xuất</button>
        <button class={`withicon ${mode === "import" ? "on-outline" : ""}`} data-transfer="import" onClick={() => open("import")}><IconDownload size={14} /> Nhập</button>
      </div>

      {mode === "export" && (
        <div class="edit" style="padding-left:0">
          {!out ? (
            <>
              {passField}
              <button class="primary" disabled={busy || pass.length < MIN_PASSPHRASE} onClick={doExport}>{busy ? "Đang mã hoá…" : "Tạo chuỗi"}</button>
            </>
          ) : (
            <>
              <textarea class="code" readonly rows={4} value={out} onFocus={(e) => (e.target as HTMLTextAreaElement).select()} />
              <button class="primary withicon" onClick={copy}>{copied ? <><IconCheck size={14} /> Đã copy</> : <><IconCopy size={14} /> Copy chuỗi</>}</button>
              <div class="hint">Chuỗi chứa API key đã mã hoá (AES-256). Không có mật khẩu thì không mở được. Nên gửi chuỗi và mật khẩu qua hai kênh khác nhau.</div>
            </>
          )}
        </div>
      )}

      {mode === "import" && (
        <div class="edit" style="padding-left:0">
          <textarea class="code" rows={4} placeholder="Dán chuỗi FA1.… vào đây" value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
          {passField}
          <button class="primary" disabled={busy || !text.trim() || !pass} onClick={doImport}>{busy ? "Đang giải mã…" : "Nhập và thay cấu hình hiện tại"}</button>
        </div>
      )}
      {msg && <div class={msg.ok ? "ok" : "bad"} data-transfer-msg={msg.ok ? "ok" : "error"} style="font-size:12px;margin-top:4px">{msg.text}</div>}
    </details>
  );
}
