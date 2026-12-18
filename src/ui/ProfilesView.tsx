import { useEffect, useState } from "preact/hooks";
import { ProfileRepository } from "../core/memory/profiles";
import type { SiteProfile } from "../shared/types";
import { IconChevron, IconTrash } from "./icons";
import { tr } from "../shared/i18n";

const repo = new ProfileRepository();

function traits(p: SiteProfile): string {
  return [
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
        {tr("Site đã ghi nhớ", "Remembered sites")}{list.length ? ` (${list.length})` : ""}
        <IconChevron size={14} />
      </summary>
      {!list.length && <div class="hint">{tr("Chưa có. Site chỉ nhận thao tác thật (CDP) sẽ được ghi nhớ ở đây, lần sau quiz dùng thao tác thật ngay.", "None yet. Sites that only accept real input (CDP) are remembered here, so next time the quiz uses real input from the start.")}</div>}
      {list.map((p) => (
        <div
          class="li"
          key={p.host}
        >
          <div class="main">
            <div class="name">{p.host}</div>
            <div class="sub">{traits(p)}</div>
          </div>
          <div class="acts">
            <button class="icon ghost" title={tr("Xoá", "Delete")} onClick={() => repo.remove(p.host).then(load)}><IconTrash size={15} /></button>
          </div>
        </div>
      ))}
      {list.length > 1 && <button class="link" onClick={() => repo.clear().then(load)}>{tr("Xoá tất cả", "Delete all")}</button>}
    </details>
  );
}
