import { useEffect, useState } from "preact/hooks";
import { ProfileRepository } from "../core/memory/profiles";
import type { SiteProfile } from "../shared/types";
import { IconChevron, IconTrash } from "./icons";
import { tr } from "../shared/i18n";

const repo = new ProfileRepository();

function traits(p: SiteProfile): string {
  return [
    p.autoAdvance === true && tr("tự chuyển câu", "auto-advances"),
    p.autoAdvance === false && tr("bấm Next", "clicks Next"),
    p.needsCheck && tr("bấm Check", "clicks Check"),
    p.preferCdp && tr("thao tác thật", "trusted input"),
    p.successes && tr(`${p.successes} lần xong`, `${p.successes} done`),
    p.failures && tr(`${p.failures} lần lỗi`, `${p.failures} failed`),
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
      <summary class="sec-h" data-sec="sites">
        {tr("Sites đã học", "Learnt sites")}{list.length ? ` (${list.length})` : ""}
        <IconChevron size={14} />
      </summary>
      {!list.length && <div class="hint">{tr("Chưa có. Agent tự học layout của site lạ, lần sau không phải gọi model để hiểu trang nữa.", "None yet. The agent learns the layout of new sites, so next time it needs no model call to understand the page.")}</div>}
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
            <button class="icon ghost" title={tr("Xoá (agent sẽ học lại)", "Delete (the agent will learn it again)")} onClick={() => repo.remove(p.host).then(load)}><IconTrash size={15} /></button>
          </div>
        </div>
      ))}
      {list.length > 1 && <button class="link" onClick={() => repo.clear().then(load)}>{tr("Xoá tất cả", "Delete all")}</button>}
    </details>
  );
}
