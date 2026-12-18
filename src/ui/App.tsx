import { useEffect, useState } from "preact/hooks";
import { loadSettings, onSettingsChanged, saveSettings, type Settings } from "../shared/settings";
import { Chat } from "./Chat";
import { ProfilesView } from "./ProfilesView";
import { SettingsView } from "./SettingsView";

type Tab = "chat" | "settings" | "profiles";

export function App({ initialTab = "chat", standalone = false }: { initialTab?: Tab; standalone?: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab);

  useEffect(() => {
    void loadSettings().then(setSettings);
    return onSettingsChanged(setSettings);
  }, []);

  if (!settings) return null;
  const fast = settings.roles.fast.model;
  return (
    <div class="app">
      <div class="top">
        <span class="title">⚡ FastAgent</span>
        <span class="chip" title="Model fast">{fast || "chưa chọn model"}</span>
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
