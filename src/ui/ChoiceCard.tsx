// The agent's question with options: tick one (or several), or type another answer.

import { useRef, useState } from "preact/hooks";
import { IconCheck } from "./icons";
import { tr } from "../shared/i18n";

export interface ChoiceItem {
  question: string;
  options: string[];
  multi?: boolean;
  answered?: boolean;
  /** null: skipped; undefined: not answered (or stopped). */
  answer?: string[] | null;
}

export function ChoiceCard({ item, onAnswer }: { item: ChoiceItem; onAnswer: (answer: string[] | null) => void }) {
  const [sel, setSel] = useState<number[]>([]);
  const [other, setOther] = useState("");
  const otherRef = useRef<HTMLInputElement>(null);
  const OTHER = item.options.length;

  if (item.answered) {
    return (
      <div class="choice done">
        <div class="q">{item.question}</div>
        <div class="ans">
          {item.answer?.length ? (
            <>
              <IconCheck size={14} /> {item.answer.join(", ")}
            </>
          ) : item.answer === null ? (
            tr("Bỏ qua: để agent tự chọn", "Skipped: the agent picks")
          ) : (
            tr("Đã dừng", "Stopped")
          )}
        </div>
      </div>
    );
  }

  const toggle = (i: number) => {
    if (item.multi) setSel((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]));
    else setSel([i]);
    if (i === OTHER) setTimeout(() => otherRef.current?.focus(), 0);
  };
  const answer = sel.map((i) => (i === OTHER ? other.trim() : item.options[i])).filter(Boolean);
  const ready = sel.length > 0 && (!sel.includes(OTHER) || !!other.trim());
  const send = () => ready && onAnswer(answer);

  const row = (i: number, label: preact.ComponentChildren) => {
    const on = sel.includes(i);
    return (
      <div
        key={i}
        class={`opt ${on ? "on" : ""}`}
        role={item.multi ? "checkbox" : "radio"}
        aria-checked={on}
        tabIndex={0}
        data-opt={i === OTHER ? "__other" : item.options[i]}
        onClick={() => toggle(i)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            if (e.key === "Enter" && on) send();
            else toggle(i);
          }
        }}
      >
        <span class={`tick ${item.multi ? "box" : "round"}`}>{on && <IconCheck size={12} />}</span>
        {label}
      </div>
    );
  };

  return (
    <div
      class="choice"
      onKeyDown={(e) => {
        // 1-9 picks an option, like a keyboard menu.
        const n = Number(e.key);
        if ((e.target as HTMLElement).tagName !== "INPUT" && n >= 1 && n <= OTHER + 1) toggle(n - 1);
      }}
    >
      <div class="q">{item.question}</div>
      {item.multi && <div class="hint">{tr("Chọn một hoặc nhiều", "Pick one or more")}</div>}
      <div class="opts">
        {item.options.map((o, i) => row(i, <span class="lbl">{o}</span>))}
        {row(
          OTHER,
          <input
            ref={otherRef}
            class="other-input"
            placeholder={tr("Khác: tự nhập câu trả lời…", "Other: type your own answer…")}
            value={other}
            onClick={(e) => e.stopPropagation()}
            onFocus={() => !sel.includes(OTHER) && toggle(OTHER)}
            onInput={(e) => setOther((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") send();
            }}
          />,
        )}
      </div>
      <div class="row">
        <button class="ghost" onClick={() => onAnswer(null)} title={tr("Để agent tự chọn", "Let the agent pick")}>{tr("Bỏ qua", "Skip")}</button>
        <button class="primary" data-choice-submit onClick={send} disabled={!ready}>{tr("Gửi", "Send")}</button>
      </div>
    </div>
  );
}
