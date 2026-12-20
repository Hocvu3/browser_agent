import { useEffect, useState } from "preact/hooks";
import { loadSettings, onSettingsChanged, saveSettings, type Settings } from "../shared/settings";
import { Chat } from "./Chat";
import { HistoryView } from "./HistoryView";
import { IconBack, IconHistory, IconPlus, IconSettings, IconZap } from "./icons";
import { newSessionId, sessions, type Session } from "./sessions";
import { notePanel, takeReopen } from "./reopen";
import { SettingsView } from "./SettingsView";
import { followTheme } from "./theme";
import { setLang, tr } from "../shared/i18n";

type View = "chat" | "settings" | "history";

const blank = (): Session => ({ id: newSessionId(), title: "", createdAt: Date.now(), updatedAt: Date.now(), items: [], history: [] });

export function App({ initialView = "chat", standalone = false }: { initialView?: View; standalone?: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [view, setView] = useState<View>(initialView);
  const [session, setSession] = useState<Session>(blank);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadSettings().then(setSettings);
    return onSettingsChanged(setSettings);
  }, []);
  useEffect(() => (settings ? followTheme(settings.theme, standalone) : undefined), [settings?.theme]);
  // Back where the user was after the panel reloaded itself (a permission that needs a fresh page).
  useEffect(() => {
    const r = takeReopen();
    if (!r) return;
    setView(r.view);
    if (r.sessionId) void sessions.get(r.sessionId).then((s) => s && setSession(s));
  }, []);
  useEffect(() => notePanel({ sessionId: session.id, busy }), [session.id, busy]);

  if (!settings) return null;
  const patch = async (p: Partial<Settings>) => {
    const s = { ...settings, ...p };
    setSettings(s);
    await saveSettings(s);
  };
  const pickModel = (id: string) => patch({ activeModelId: id });
  const toggle = (v: View) => setView(view === v ? "chat" : v);
  setLang(settings.language); // before children render, so every tr() below uses it
  const title = view === "settings" ? tr("Cài đặt", "Settings") : tr("Lịch sử", "History");

  return (
    <div class="app">
      {/* Chrome already shows the extension's name and icon above the side panel, so the chat view
          shows only the action icons; other views show ← and the page title. */}
      <div class={`top ${view === "chat" && !standalone ? "bare" : ""}`}>
        {standalone ? (
          <span class="logo"><IconZap /></span>
        ) : (
          view !== "chat" && <button class="icon ghost" data-nav="back" title={tr("Quay lại chat", "Back to chat")} onClick={() => setView("chat")}><IconBack /></button>
        )}
        <span class="title">{standalone ? "FastAgent" : view === "chat" ? "" : title}</span>
        {/* In Settings the way out is ← only: no new chat, history or settings buttons. */}
        {!standalone && view !== "settings" && (
          <>
            <button class="icon ghost" data-nav="new" title={tr("Chat mới", "New chat")} disabled={busy} onClick={() => { setSession(blank()); setView("chat"); }}><IconPlus /></button>
            <button class={`icon ghost ${view === "history" ? "on" : ""}`} data-nav="history" title={tr("Lịch sử", "History")} onClick={() => toggle("history")}><IconHistory /></button>
            <button class="icon ghost" data-nav="settings" title={tr("Cài đặt", "Settings")} onClick={() => toggle("settings")}><IconSettings /></button>
          </>
        )}
      </div>
      {/* The chat stays mounted while other views are open, so a running task keeps going. */}
      <div style={{ display: view === "chat" ? "contents" : "none" }}>
        {!standalone && <Chat key={session.id} settings={settings} session={session} onPickModel={pickModel} onPatchSettings={patch} onBusy={setBusy} onManageModels={() => setView("settings")} />}
      </div>
      {view === "settings" && <SettingsView settings={settings} onSave={async (s) => { await saveSettings(s); setSettings(s); }} />}
      {view === "history" && (
        <HistoryView
          currentId={session.id}
          onOpen={(s) => {
            if (busy && s.id !== session.id) return alert(tr("Đang chạy một task, hãy dừng nó trước khi mở cuộc trò chuyện khác.", "A task is running. Stop it before opening another chat."));
            setSession(s);
            setView("chat");
          }}
        />
      )}
    </div>
  );
}
