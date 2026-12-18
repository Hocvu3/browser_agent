import { useEffect, useState } from "preact/hooks";
import { IconTrash } from "./icons";
import { sessions, type Session } from "./sessions";

function when(t: number): string {
  const d = new Date(t);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString([], { day: "2-digit", month: "2-digit" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function host(url?: string): string {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
}

export function HistoryView({ currentId, onOpen }: { currentId: string; onOpen: (s: Session) => void }) {
  const [list, setList] = useState<Session[] | null>(null);
  const [q, setQ] = useState("");
  const load = () => sessions.list().then(setList);
  useEffect(() => void load(), []);

  const shown = (list || []).filter((s) => !q || s.title.toLowerCase().includes(q.toLowerCase()) || host(s.url).includes(q.toLowerCase()));
  return (
    <div class="page">
      <input class="search" placeholder="Tìm trong lịch sử…" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
      {list && !list.length && <p class="muted">Chưa có cuộc trò chuyện nào.</p>}
      <div class="hist">
        {shown.map((s) => (
          <div key={s.id} class={`hrow ${s.id === currentId ? "on" : ""}`} onClick={() => onOpen(s)} title={s.title}>
            <div class="htext">
              <div class="htitle">{s.title}</div>
              <div class="muted">
                {when(s.updatedAt)}
                {host(s.url) && ` · ${host(s.url)}`}
              </div>
            </div>
            <button
              class="icon ghost"
              title="Xoá"
              onClick={(e) => {
                e.stopPropagation();
                void sessions.remove(s.id).then(load);
              }}
            >
              <IconTrash size={14} />
            </button>
          </div>
        ))}
      </div>
      {!!list?.length && (
        <button class="ghost" style="margin-top:10px" onClick={() => confirm("Xoá toàn bộ lịch sử?") && void sessions.clear().then(load)}>
          Xoá toàn bộ lịch sử
        </button>
      )}
    </div>
  );
}
