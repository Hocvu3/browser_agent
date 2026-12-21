// Page hooks: run in the page's own JavaScript world (the content script can't reach the page's
// window.alert or HTMLInputElement.prototype.click from its isolated world). Injected next to the
// content script, they do two things, and only while the agent works on the page:
//   - dialogs: alert / confirm / prompt are answered at once instead of blocking the page (a
//     blocked page answers no message, and the agent would hang). alert → OK; confirm and prompt
//     → Cancel (a page asks "are you sure?" before what can't be undone: submit, delete, leave),
//     unless the agent said how to answer the next one ({"do":"dialog"}).
//   - file choosers: a file the agent is uploading goes into the file input the page opens by
//     script (input.click(), input.showPicker(), showOpenFilePicker()) instead of the system dialog.
// They report what happened to the content script; the agent reads it with the page's changes.
// Talk with the content script: CustomEvents on document carrying JSON strings (strings cross
// between the two worlds; objects don't).

export default defineUnlistedScript(() => {
  const w = window as unknown as Record<string, unknown>;
  if (w.__fa_hooks) return;
  Object.defineProperty(w, "__fa_hooks", { value: true });

  /** Until when the agent counts as working here (renewed by the content script while it works). */
  let activeUntil = 0;
  let answer: { accept: boolean; text?: string } | null = null;
  let armed: { files: File[]; until: number } | null = null;
  const active = () => Date.now() < activeUntil;
  const report = (o: Record<string, unknown>) => document.dispatchEvent(new CustomEvent("__fa_hook", { detail: JSON.stringify(o) }));

  document.addEventListener("__fa_hooks_cmd", (e) => {
    let d: { type?: string; ms?: number; accept?: boolean; text?: string; files?: { name: string; type: string; data: string }[] };
    try {
      d = JSON.parse(String((e as CustomEvent).detail));
    } catch {
      return;
    }
    if (d.type === "ping") report({ kind: "pong" });
    else if (d.type === "active") activeUntil = Date.now() + Math.max(0, Number(d.ms) || 0);
    else if (d.type === "answer") answer = { accept: !!d.accept, text: d.text };
    else if (d.type === "disarm") armed = null;
    else if (d.type === "arm") armed = { files: (d.files || []).map(toFile), until: Date.now() + (Number(d.ms) || 4000) };
  });

  function toFile(f: { name: string; type: string; data: string }): File {
    const bin = atob(f.data.slice(f.data.indexOf(",") + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], f.name, { type: f.type });
  }

  // ---- dialogs ----
  const native = { alert: window.alert, confirm: window.confirm, prompt: window.prompt };
  const nextAnswer = () => {
    const a = answer;
    answer = null; // one dialog each
    return a;
  };
  window.alert = function (this: unknown, message?: unknown) {
    if (!active()) return native.alert.call(window, message as string);
    nextAnswer();
    report({ kind: "dialog", type: "alert", message: String(message ?? ""), answered: "OK" });
  } as typeof window.alert;
  window.confirm = function (this: unknown, message?: unknown) {
    if (!active()) return native.confirm.call(window, message as string);
    const ok = nextAnswer()?.accept ?? false;
    report({ kind: "dialog", type: "confirm", message: String(message ?? ""), answered: ok ? "OK" : "Cancel" });
    return ok;
  } as typeof window.confirm;
  window.prompt = function (this: unknown, message?: unknown, def?: unknown) {
    if (!active()) return native.prompt.call(window, message as string, def as string);
    const a = nextAnswer();
    const value = a?.accept ? (a.text ?? String(def ?? "")) : null;
    report({ kind: "dialog", type: "prompt", message: String(message ?? ""), answered: value == null ? "Cancel" : `OK "${value}"` });
    return value;
  } as typeof window.prompt;

  // ---- file choosers opened by script ----
  /** Put the armed files into this input as if the user had picked them. */
  const take = (input: HTMLInputElement): boolean => {
    if (input.type !== "file" || !armed || Date.now() > armed.until) return false;
    const files = armed.files;
    armed = null;
    const dt = new DataTransfer();
    for (const f of files) {
      dt.items.add(f);
      if (!input.multiple) break;
    }
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    report({ kind: "upload", names: [...dt.files].map((f) => f.name) });
    return true;
  };
  const proto = HTMLInputElement.prototype;
  const click = proto.click;
  proto.click = function (this: HTMLInputElement) {
    if (take(this)) return;
    return click.call(this);
  };
  const showPicker = proto.showPicker;
  if (showPicker) {
    proto.showPicker = function (this: HTMLInputElement) {
      if (take(this)) return;
      return showPicker.call(this);
    };
  }
  const openPicker = w.showOpenFilePicker as ((o?: { multiple?: boolean }) => Promise<unknown[]>) | undefined;
  if (typeof openPicker === "function") {
    w.showOpenFilePicker = async function (opts?: { multiple?: boolean }) {
      if (!armed || Date.now() > armed.until) return openPicker.call(window, opts);
      const files = opts?.multiple ? armed.files : armed.files.slice(0, 1);
      armed = null;
      report({ kind: "upload", names: files.map((f) => f.name) });
      // Enough of a FileSystemFileHandle for pages that only read the file.
      return files.map((f) => {
        const handle = {
          kind: "file",
          name: f.name,
          getFile: async () => f,
          queryPermission: async () => "granted",
          requestPermission: async () => "granted",
          isSameEntry: async (o: unknown) => o === handle,
        };
        return handle;
      });
    };
  }
});
