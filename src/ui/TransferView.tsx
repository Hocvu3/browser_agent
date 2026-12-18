// "Chuyển cấu hình" section of Settings: export the setup as an encrypted string,
// or import one, to clone it to another Chrome profile / machine.

import { useState } from "preact/hooks";
import type { Settings } from "../shared/settings";
import { exportSettings, importSettings, MIN_PASSPHRASE } from "../shared/transfer";
import { IconCheck, IconChevron, IconCopy, IconDownload, IconUpload } from "./icons";
import { tr } from "../shared/i18n";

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
      setMsg({ ok: true, text: tr(`Đã nhập ${s.providers.length} provider, ${s.models.length} model. Cấu hình cũ đã được thay.`, `Imported ${s.providers.length} provider(s), ${s.models.length} model(s). The previous setup was replaced.`) });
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
      placeholder={tr(`Mật khẩu (ít nhất ${MIN_PASSPHRASE} ký tự)`, `Passphrase (at least ${MIN_PASSPHRASE} characters)`)}
      value={pass}
      autocomplete="new-password"
      onInput={(e) => setPass((e.target as HTMLInputElement).value)}
      onKeyDown={(e) => e.key === "Enter" && (mode === "export" ? doExport() : doImport())}
    />
  );

  return (
    <details class="sec">
      <summary class="sec-h" data-sec="transfer">
        {tr("Chuyển cấu hình", "Transfer settings")}
        <IconChevron size={14} />
      </summary>
      <div class="hint">{tr("Xuất provider, API key, model và cài đặt thành một chuỗi mã hoá; dán sang profile hoặc máy khác để dùng ngay, không cần tài khoản.", "Export providers, API keys, models and settings as one encrypted string; paste it into another profile or machine to use right away, no account needed.")}</div>
      <div class="inline" style="margin:8px 0 4px">
        <button class={`withicon ${mode === "export" ? "on-outline" : ""}`} data-transfer="export" onClick={() => open("export")}><IconUpload size={14} /> {tr("Xuất", "Export")}</button>
        <button class={`withicon ${mode === "import" ? "on-outline" : ""}`} data-transfer="import" onClick={() => open("import")}><IconDownload size={14} /> {tr("Nhập", "Import")}</button>
      </div>

      {mode === "export" && (
        <div class="edit" style="padding-left:0">
          {!out ? (
            <>
              {passField}
              <button class="primary" data-transfer="create" disabled={busy || pass.length < MIN_PASSPHRASE} onClick={doExport}>{busy ? tr("Đang mã hoá…", "Encrypting…") : tr("Tạo chuỗi", "Create string")}</button>
            </>
          ) : (
            <>
              <textarea class="code" readonly rows={4} value={out} onFocus={(e) => (e.target as HTMLTextAreaElement).select()} />
              <button class="primary withicon" onClick={copy}>{copied ? <><IconCheck size={14} /> {tr("Đã copy", "Copied")}</> : <><IconCopy size={14} /> {tr("Copy chuỗi", "Copy string")}</>}</button>
              <div class="hint">{tr("Chuỗi chứa API key đã mã hoá (AES-256). Không có mật khẩu thì không mở được. Nên gửi chuỗi và mật khẩu qua hai kênh khác nhau.", "The string holds your API keys, encrypted (AES-256). It can't be opened without the passphrase. Send the string and the passphrase through two different channels.")}</div>
            </>
          )}
        </div>
      )}

      {mode === "import" && (
        <div class="edit" style="padding-left:0">
          <textarea class="code" rows={4} placeholder={tr("Dán chuỗi FA1.… vào đây", "Paste the FA1.… string here")} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
          {passField}
          <button class="primary" data-transfer="apply" disabled={busy || !text.trim() || !pass} onClick={doImport}>{busy ? tr("Đang giải mã…", "Decrypting…") : tr("Nhập và thay cấu hình hiện tại", "Import and replace the current setup")}</button>
        </div>
      )}
      {msg && <div class={msg.ok ? "ok" : "bad"} data-transfer-msg={msg.ok ? "ok" : "error"} style="font-size:12px;margin-top:4px">{msg.text}</div>}
    </details>
  );
}
