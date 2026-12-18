import { useEffect, useState } from "preact/hooks";
import { loadSettings, onSettingsChanged, saveSettings, type Settings } from "../shared/settings";
import { Chat } from "./Chat";
import { ProfilesView } from "./ProfilesView";
import { SettingsView } from "./SettingsView";
import { followTheme } from "./theme";

type Tab = "chat" | "settings" | "profiles";

export function App({ initialTab = "chat", standalone = false }: { initialTab?: Tab; standalone?: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);

  useEffect(() => {
    void loadSettings().then(setSettings);
    return onSettingsChanged(setSettings);
  }, []);
  useEffect(() => (settings ? followTheme(settings.theme, standalone) : undefined), [settings?.theme]);

  if (!settings) return null;
  const pick = async (id: string) => {
    const s = { ...settings, activeModelId: id };
    setSettings(s);
    await saveSettings(s);
  };
  return (
    <div class="app">
      <div class="top">
        <span class="title">⚡ FastAgent</span>
        <select class="model" title="Model đang dùng" value={settings.activeModelId} onChange={(e) => pick((e.target as HTMLSelectElement).value)}>
          {settings.models.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
        <span class="tabs">
          {!standalone && <button class={tab === "chat" ? "on" : ""} onClick={() => setTab("chat")}>Chat</button>}
          <button class={tab === "settings" ? "on" : ""} onClick={() => setTab("settings")}>Settings</button>
          <button class={tab === "profiles" ? "on" : ""} onClick={() => setTab("profiles")}>Sites</button>
        </span>
      </div>
      <div style={{ display: tab === "chat" ? "contents" : "none" }}>{!standalone && <Chat settings={settings} />}</div>
      {tab === "settings" && <SettingsView settings={settings} onSave={async (s) => { await saveSettings(s); setSettings(s); }} />}
      {tab === "profiles" && <ProfilesView />}
    </div>
  );
}
