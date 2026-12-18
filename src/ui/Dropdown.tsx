// Custom dropdown (replaces native <select>): popover menu with icon, hint and a
// check mark; opens upward when there is more room above; keyboard friendly.

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { IconCheck, IconChevron } from "./icons";

export interface DDOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
  icon?: ComponentChildren;
}

interface Props<T extends string> {
  value: T;
  options: DDOption<T>[];
  onChange: (v: T) => void;
  /** Identifies the control (data-dd), e.g. for tests. */
  name?: string;
  title?: string;
  /** "pill": borderless (composer); "field": full-width form control. */
  variant?: "pill" | "field";
  /** Which edge the menu lines up with. */
  align?: "left" | "right";
  /** Custom trigger content (e.g. just an icon) instead of the current label. */
  trigger?: ComponentChildren;
  footer?: { label: ComponentChildren; onClick: () => void };
  disabled?: boolean;
}

export function Dropdown<T extends string>({ value, options, onChange, name, title, variant = "pill", align = "left", trigger, footer, disabled }: Props<T>) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const cur = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);

  function toggle() {
    if (!open) {
      const r = ref.current!.getBoundingClientRect();
      setUp(r.top > innerHeight - r.bottom);
      setHi(Math.max(0, options.findIndex((o) => o.value === value)));
    }
    setOpen(!open);
  }

  function pick(v: T) {
    setOpen(false);
    if (v !== value) onChange(v);
  }

  function onKey(e: KeyboardEvent) {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        toggle();
      }
      return;
    }
    if (e.key === "Escape") setOpen(false);
    else if (e.key === "ArrowDown") setHi((i) => (i + 1) % options.length);
    else if (e.key === "ArrowUp") setHi((i) => (i - 1 + options.length) % options.length);
    else if (e.key === "Enter" || e.key === " ") pick(options[hi].value);
    else return;
    e.preventDefault();
  }

  return (
    <div class={`dd ${variant} ${align}`} ref={ref}>
      <button type="button" class={`dd-btn ${trigger ? "icon ghost" : ""}`} data-dd={name} title={title} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={toggle} onKeyDown={onKey}>
        {trigger ?? (
          <>
            {cur?.icon && <span class="dd-ic">{cur.icon}</span>}
            <span class="dd-label">{cur?.label ?? "—"}</span>
            <IconChevron size={14} />
          </>
        )}
      </button>
      {open && (
        <div class={`dd-menu ${up ? "up" : ""}`} role="listbox">
          {options.map((o, i) => (
            <div
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              data-value={o.value}
              class={`dd-item ${i === hi ? "hi" : ""}`}
              onMouseEnter={() => setHi(i)}
              onClick={() => pick(o.value)}
            >
              {o.icon && <span class="dd-ic">{o.icon}</span>}
              <span class="dd-text">
                <span class="dd-name">{o.label}</span>
                {o.hint && <span class="dd-hint">{o.hint}</span>}
              </span>
              {o.value === value && !trigger && <span class="dd-check"><IconCheck size={14} /></span>}
            </div>
          ))}
          {footer && (
            <div class="dd-footer" onClick={() => { setOpen(false); footer.onClick(); }}>
              {footer.label}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Segmented control for 2–4 short choices. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div class="seg" role="radiogroup">
      {options.map((o) => (
        <button type="button" key={o.value} role="radio" aria-checked={o.value === value} class={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Text input with a suggestion menu styled like Dropdown (instead of the browser's datalist). */
export function ComboInput({
  value,
  options,
  onChange,
  onFocus,
  placeholder,
  name,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
  onFocus?: () => void;
  placeholder?: string;
  name?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const exact = options.includes(value);
  const q = value.trim().toLowerCase();
  const shown = (exact || !q ? options : options.filter((o) => o.toLowerCase().includes(q))).slice(0, 200);

  function pick(v: string) {
    onChange(v);
    setOpen(false);
    setHi(-1);
  }

  return (
    <div class="dd field combo">
      <input
        value={value}
        placeholder={placeholder}
        data-combo={name}
        autocomplete="off"
        spellcheck={false}
        onFocus={() => {
          setOpen(true);
          onFocus?.();
        }}
        onBlur={() => setOpen(false)}
        onInput={(e) => {
          onChange((e.target as HTMLInputElement).value);
          setOpen(true);
          setHi(-1);
        }}
        onKeyDown={(e) => {
          if (!open || !shown.length) return;
          if (e.key === "ArrowDown") setHi((i) => (i + 1) % shown.length);
          else if (e.key === "ArrowUp") setHi((i) => (i <= 0 ? shown.length - 1 : i - 1));
          else if (e.key === "Enter" && hi >= 0) pick(shown[hi]);
          else if (e.key === "Escape") setOpen(false);
          else return;
          e.preventDefault();
        }}
      />
      {open && shown.length > 0 && (
        <div class="dd-menu" role="listbox">
          {shown.map((o, i) => (
            <div
              key={o}
              role="option"
              aria-selected={o === value}
              data-value={o}
              class={`dd-item ${i === hi ? "hi" : ""}`}
              onMouseEnter={() => setHi(i)}
              // mousedown, not click: keep the input focused while picking
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
            >
              <span class="dd-text">
                <span class="dd-name">{o}</span>
              </span>
              {o === value && <span class="dd-check"><IconCheck size={14} /></span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
