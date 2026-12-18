import { useEffect, useState } from "preact/hooks";
import { ProfileRepository } from "../core/memory/profiles";
import type { SiteProfile } from "../shared/types";

const repo = new ProfileRepository();

export function ProfilesView() {
  const [list, setList] = useState<SiteProfile[]>([]);
  const load = () => repo.list().then(setList);
  useEffect(() => void load(), []);

  return (
    <div class="page">
      <p class="muted">
        Layout đã học cho từng site. Khi đã có profile, agent hiểu cấu trúc trang ngay mà không cần gọi model. Profile hỏng sẽ tự bị xoá khi chạy sai nhiều lần.
      </p>
      {!list.length && <p class="muted">Chưa có profile nào.</p>}
      {list.map((p) => (
        <div class="card" key={p.host}>
          <h3>{p.host}</h3>
          <div class="muted">
            {p.autoAdvance === true && "tự chuyển câu · "}
            {p.autoAdvance === false && "cần bấm Next · "}
            {p.needsCheck && "cần bấm Check · "}
            {p.preferCdp && "cần trusted input · "}
            ✓{p.successes} ✗{p.failures} · {new Date(p.updatedAt).toLocaleString()}
          </div>
          {(p.question || p.next || p.submit) && (
            <pre class="muted" style="white-space:pre-wrap;margin:6px 0">
              {[p.question && `question: ${p.question}`, p.option && `option: ${p.option}`, p.text && `text: ${p.text}`, p.next && `next: ${p.next}`, p.check && `check: ${p.check}`, p.submit && `submit: ${p.submit}`].filter(Boolean).join("\n")}
            </pre>
          )}
          <button onClick={() => repo.remove(p.host).then(load)}>Xoá</button>
        </div>
      ))}
      {list.length > 0 && <button onClick={() => repo.clear().then(load)}>Xoá tất cả</button>}
    </div>
  );
}
