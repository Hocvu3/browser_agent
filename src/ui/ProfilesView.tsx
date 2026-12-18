import { useEffect, useState } from "preact/hooks";
import { ProfileRepository } from "../core/memory/profiles";
import type { SiteProfile } from "../shared/types";
import { IconChevron, IconTrash } from "./icons";

const repo = new ProfileRepository();

function traits(p: SiteProfile): string {
  return [
    p.autoAdvance === true && "tự chuyển câu",
    p.autoAdvance === false && "bấm Next",
    p.needsCheck && "bấm Check",
    p.preferCdp && "trusted input",
    `✓${p.successes} ✗${p.failures}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "Sites đã học" section of Settings: layouts learnt per site. */
export function ProfilesView() {
  const [list, setList] = useState<SiteProfile[]>([]);
  const load = () => repo.list().then(setList);
  useEffect(() => void load(), []);

  return (
    <details class="sec">
      <summary class="sec-h">
        Sites đã học{list.length ? ` (${list.length})` : ""}
        <IconChevron size={14} />
      </summary>
      {!list.length && <div class="hint">Chưa có. Agent tự học layout của site lạ, lần sau không phải gọi model để hiểu trang nữa.</div>}
      {list.map((p) => (
        <div
          class="li"
          key={p.host}
          title={[p.question && `question: ${p.question}`, p.option && `option: ${p.option}`, p.next && `next: ${p.next}`, p.submit && `submit: ${p.submit}`].filter(Boolean).join("\n")}
        >
          <div class="main">
            <div class="name">{p.host}</div>
            <div class="sub">{traits(p)}</div>
          </div>
          <div class="acts">
            <button class="icon ghost" title="Xoá (agent sẽ học lại)" onClick={() => repo.remove(p.host).then(load)}><IconTrash size={15} /></button>
          </div>
        </div>
      ))}
      {list.length > 1 && <button class="link" onClick={() => repo.clear().then(load)}>Xoá tất cả</button>}
    </details>
  );
}
