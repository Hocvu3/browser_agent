import { useEffect, useState } from "preact/hooks";
import { ProfileRepository } from "../core/memory/profiles";
import type { SiteProfile } from "../shared/types";
import { IconTrash } from "./icons";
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

/** "Remembered sites" pane of Settings: sites that need real input (CDP). */
export function ProfilesView() {
  const [list, setList] = useState<SiteProfile[]>([]);
  const load = () => repo.list().then(setList);
  useEffect(() => void load(), []);

  return (
    <>
      {!list.length && <div class="empty-card">{tr("Chưa có site nào.", "No site yet.")}</div>}
      {!!list.length && (
      <div class="group list">
      {list.map((p) => (
        <div class="gi" key={p.host}>
        <div class="li">
          <div class="main">
            <div class="name">{p.host}</div>
            <div class="sub">{traits(p)}</div>
          </div>
          <div class="acts">
            <button class="icon ghost" title={tr("Xoá", "Delete")} onClick={() => repo.remove(p.host).then(load)}><IconTrash size={15} /></button>
          </div>
        </div>
        </div>
      ))}
      </div>
      )}
      {list.length > 1 && <button class="link" onClick={() => repo.clear().then(load)}>{tr("Xoá tất cả", "Delete all")}</button>}
    </>
  );
}
