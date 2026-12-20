// Settings → MCP: let other agents (Claude Code, Cursor, Codex…) use FastAgent over MCP,
// through the local bridge (bridge/fastagent-bridge.mjs). Shows the state of the connection, the
// commands to set it up (with this extension's id filled in), who is connected and their calls.

import { useEffect, useState } from "preact/hooks";
import { askPermission, hostLink, type BridgePaths, type LinkState } from "../core/mcp/host-link";
import { tr } from "../shared/i18n";
import { IconCheck, IconCopy, IconRefresh } from "./icons";
import { reloadPanel } from "./reopen";
import { Segmented } from "./Dropdown";

const inPanel = () => !location.pathname.includes("options");

/** Cursor's one-click install link: the server entry as base64 (same as the bridge's cursorLink). */
function cursorLink(p: BridgePaths): string {
  const json = JSON.stringify({ command: p.node, args: [p.script, "--mcp"] });
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=fastagent&config=${btoa(String.fromCharCode(...new TextEncoder().encode(json)))}`;
}

function Copy({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <div class="copy-line">
      <code>{text}</code>
      <button
        class="icon ghost"
        title={tr("Copy", "Copy")}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          });
        }}
      >
        {done ? <IconCheck size={14} /> : <IconCopy size={14} />}
      </button>
      {label && <span class="copy-l">{label}</span>}
    </div>
  );
}

function statusLine(st: LinkState): { kind: "ok" | "warn" | "bad" | "idle"; text: string } {
  switch (st.status) {
    case "connected":
      return { kind: "ok", text: tr(`Đã kết nối với bridge${st.bridgeVersion ? ` v${st.bridgeVersion}` : ""}. Agent có thể gọi FastAgent.`, `Connected to the bridge${st.bridgeVersion ? ` v${st.bridgeVersion}` : ""}. Agents can call FastAgent.`) };
    case "connecting":
      return { kind: "idle", text: tr("Đang khởi động bridge…", "Starting the bridge…") };
    case "waiting":
      return { kind: "idle", text: tr("Panel ở tab khác đang giữ kết nối; tab này sẽ nhận khi panel kia đóng.", "A panel on another tab holds the connection; this one takes over when that panel closes.") };
    case "not-installed":
      return { kind: "warn", text: tr("Chưa cài bridge trên máy này. Làm bước 1 bên dưới rồi bấm Thử lại.", "The bridge isn't installed on this computer. Do step 1 below, then press Retry.") };
    case "forbidden":
      return { kind: "bad", text: tr("Bridge đã cài nhưng cho một extension id khác. Chạy lại lệnh ở bước 1 (id đã điền sẵn) rồi bấm Thử lại.", "The bridge is installed for another extension id. Run the step 1 command again (the id is filled in), then press Retry.") };
    case "no-permission":
      return st.detail === "reload"
        ? { kind: "warn", text: tr("Đã cấp quyền. Panel cần nạp lại một lần để bắt đầu.", "Permission granted. The panel needs to reload once to start.") }
        : { kind: "warn", text: tr("Chưa có quyền nói chuyện với chương trình trên máy (nativeMessaging) ở profile Chrome này (vd. cấu hình vừa nhập từ nơi khác). Bấm Cấp quyền.", "No permission to talk to a program on this computer (nativeMessaging) in this Chrome profile (e.g. settings just imported from elsewhere). Press Grant.") };
    case "error":
      return { kind: "bad", text: `${tr("Bridge dừng", "The bridge stopped")}: ${st.detail || ""}` };
    default:
      return { kind: "idle", text: tr("Đang tắt.", "Off.") };
  }
}

export function McpView({ enabled, onEnabled, trusted, onTrusted, workspace, onWorkspace }: { enabled: boolean; onEnabled: (on: boolean) => void; trusted: string[]; onTrusted: (names: string[]) => void; workspace: "window" | "tab"; onWorkspace: (w: "window" | "tab") => void }) {
  const [st, setSt] = useState<LinkState>(hostLink.get());
  useEffect(() => hostLink.subscribe(setSt), []);
  const id = chrome.runtime?.id || "<extension-id>";
  const line = statusLine(st);
  const panel = inPanel();
  const paths = st.bridgePaths;

  return (
    <>
      <div class="group">
        <label class="row">
          <span class="r-t">
            <span class="r-l">{tr("Cho agent khác dùng FastAgent", "Let other agents use FastAgent")}</span>
            <span class="r-h">{tr("Claude Code, Cursor, Codex… gọi FastAgent qua MCP để làm việc trên Chrome này bằng model của bạn. Mỗi agent kết nối đều phải được bạn cho phép; gửi, nộp, thanh toán luôn hỏi bạn.", "Claude Code, Cursor, Codex… call FastAgent over MCP to work in this Chrome with your model. Each agent that connects needs your OK; submitting, sending and paying always ask you.")}</span>
          </span>
          <span class="r-c">
            <input
              type="checkbox"
              class="switch"
              data-set="externalAgents"
              checked={enabled}
              onChange={async (e) => {
                const on = (e.target as HTMLInputElement).checked;
                if (on && !(await askPermission())) {
                  (e.target as HTMLInputElement).checked = false;
                  return;
                }
                onEnabled(on);
                // Just granted: the panel only gets the API on a fresh page. Reload by itself (the
                // setting is saved first), back to this chat and this page.
                if (on && panel && !chrome.runtime.connectNative) setTimeout(() => reloadPanel("settings"), 1200);
              }}
            />
          </span>
        </label>
        {enabled && (
          <div class="row stack">
            <span class="r-t">
              <span class="r-l">{tr("Agent làm việc ở", "Where agents work")}</span>
              <span class="r-h">{tr("Cửa sổ riêng: một cửa sổ FastAgent cho mỗi agent, mở phía sau, không đụng tab của bạn (bấm Xem trong chat để xem). Tab của bạn: làm ngay trên tab đang mở panel, để bạn xem trực tiếp.", "Own window: a FastAgent window per agent, opened behind, your tabs untouched (press Show in the chat to watch). Your tab: right on the tab with the panel, to watch it live.")}</span>
            </span>
            <span class="r-c">
              <Segmented value={workspace} options={[{ value: "window", label: tr("Cửa sổ riêng", "Own window") }, { value: "tab", label: tr("Tab của bạn", "Your tab") }]} onChange={(v) => onWorkspace(v)} />
            </span>
          </div>
        )}
        {enabled && (
          <div class="row">
            <span class="r-t">
              <span class={`link-st ${line.kind}`} data-link={st.status}>
                <span class="dot" />
                {panel ? line.text : tr("Kết nối chạy trong panel FastAgent: mở panel (nút trên thanh công cụ hoặc Alt+Shift+F) để agent dùng được.", "The connection runs in the FastAgent panel: open the panel (toolbar button or Alt+Shift+F) for agents to use it.")}
              </span>
            </span>
            {panel && st.status === "no-permission" && st.detail !== "reload" && (
              <span class="r-c">
                <button class="add-btn" onClick={async () => (await askPermission()) && reloadPanel("settings")}>
                  {tr("Cấp quyền", "Grant")}
                </button>
              </span>
            )}
            {panel && st.status === "no-permission" && st.detail === "reload" && (
              <span class="r-c">
                <button class="add-btn" onClick={() => reloadPanel("settings") || alert(tr("Đang chạy một task: dừng nó trước rồi nạp lại.", "A task is running: stop it first, then reload."))}>
                  <IconRefresh size={13} /> {tr("Nạp lại panel", "Reload panel")}
                </button>
              </span>
            )}
            {panel && (st.status === "not-installed" || st.status === "forbidden" || st.status === "error") && (
              <span class="r-c">
                <button class="add-btn" onClick={() => void hostLink.reconnect()}>
                  <IconRefresh size={13} /> {tr("Thử lại", "Retry")}
                </button>
              </span>
            )}
          </div>
        )}
      </div>

      {enabled && !!st.clients.length && (
        <div class="group list">
          {st.clients.map((c) => (
            <div class="gi" key={c.conn}>
              <div class="li">
                <div class="main">
                  <div class="name">{c.version ? `${c.name} ${c.version}` : c.name}</div>
                  <div class="sub">{c.state === "allowed" ? tr("Đang kết nối", "Connected") : c.state === "asking" ? tr("Chờ bạn cho phép (thẻ trong chat)", "Waiting for your OK (card in the chat)") : tr("Bạn đã từ chối", "You declined")}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {enabled && !!trusted.length && (
        <div class="group list">
          {trusted.map((name) => (
            <div class="gi" key={name}>
              <div class="li">
                <div class="main">
                  <div class="name">{name}</div>
                  <div class="sub">{tr("Tin cậy: kết nối không cần hỏi (gửi, nộp, thanh toán vẫn hỏi)", "Trusted: connects without asking (submitting, sending, paying still ask)")}</div>
                </div>
                <div class="acts" style="opacity:1">
                  <button class="add-btn" onClick={() => onTrusted(trusted.filter((x) => x !== name))}>{tr("Bỏ tin cậy", "Untrust")}</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div class="group pad setup">
        <div class="r-l">{tr("Cài đặt (một lần)", "Setup (once)")}</div>
        <ol>
          <li>
            {tr("Cài bridge (cần Node 18+). Ở thư mục dự án FastAgent:", "Install the bridge (Node 18+). In the FastAgent project folder:")}
            <Copy text={`node bridge/fastagent-bridge.mjs install ${id}`} />
            {tr("Hoặc ở bất kỳ đâu, không cần mã nguồn:", "Or anywhere, without the source:")}
            <Copy text={`npx -y fastagent-mcp install ${id}`} />
            <span class="hint">{tr("ID của FastAgent này:", "This FastAgent's id:")} <code>{id}</code></span>
          </li>
          <li>
            {tr("Thêm FastAgent vào agent của bạn.", "Add FastAgent to your agent.")}
            <div class="sub-h">Claude Code</div>
            <Copy text="/plugin install fastagent --marketplace Hocvu3/browser_agent" />
            {paths ? (
              <>
                <span class="hint">{tr("Hoặc không dùng plugin:", "Or without the plugin:")}</span>
                <Copy text={`claude mcp add --scope user fastagent -- "${paths.node}" "${paths.script}" --mcp`} />
                <div class="sub-h">Cursor</div>
                <a class="add-btn link-btn" href={cursorLink(paths)}>{tr("Thêm vào Cursor", "Add to Cursor")}</a>
                <div class="sub-h">{tr("Claude Desktop, Windsurf, Kilo, khác", "Claude Desktop, Windsurf, Kilo, others")}</div>
                <Copy text={JSON.stringify({ mcpServers: { fastagent: { command: paths.node, args: [paths.script, "--mcp"] } } })} />
                <span class="hint">{tr("Đường dẫn lấy từ bridge đã cài trên máy này. Kilo, Codex: dùng cấu hình mà lệnh ở bước 1 in ra.", "Paths from the bridge installed on this computer. Kilo, Codex: use the config step 1 prints.")}</span>
              </>
            ) : (
              <span class="hint">{tr("Agent khác: dùng cấu hình mà lệnh ở bước 1 in ra. Khi bridge đã kết nối một lần, ở đây có sẵn lệnh, nút Thêm vào Cursor và cấu hình với đường dẫn của máy này.", "Other agents: use the config step 1 prints. Once the bridge has connected, the commands, an Add to Cursor button and the config with this computer's paths show up here.")}</span>
            )}
          </li>
          <li>{tr("Bật công tắc ở trên và giữ panel FastAgent mở. Lần đầu agent gọi, bấm Cho phép trên thẻ trong chat.", "Turn the switch above on and keep the FastAgent panel open. When an agent first calls, press Allow on the card in the chat.")}</li>
        </ol>
      </div>

      {!!st.log.length && (
        <div class="group list">
          {st.log.map((l, i) => (
            <div class="gi" key={i}>
              <div class="li">
                <div class="main">
                  <div class="name">
                    <span class={l.ok ? "ok" : "bad"}>{l.ok ? "✓" : "✕"}</span> {l.agent} · {l.tool}
                    <span class="sub"> · {new Date(l.at).toLocaleTimeString()}</span>
                  </div>
                  <div class="sub">{l.text}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
