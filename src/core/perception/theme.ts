// Is the page dark or light? Samples the opaque background behind the centre
// of the viewport (sites often paint a container, not <body>), then <body>
// and <html>, then the declared color-scheme.

function parse(c: string): { r: number; g: number; b: number } | null {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return null;
  const [r, g, b, a = 1] = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
  return a < 0.5 ? null : { r, g, b };
}

function luminance({ r, g, b }: { r: number; g: number; b: number }): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function opaqueBackground(el: Element | null): { r: number; g: number; b: number } | null {
  for (let cur = el; cur; cur = cur.parentElement) {
    const c = parse(getComputedStyle(cur).backgroundColor);
    if (c) return c;
  }
  return null;
}

export function pageTheme(): "dark" | "light" {
  const probes = [document.elementFromPoint(innerWidth / 2, innerHeight / 2), document.elementFromPoint(innerWidth / 2, 10), document.body, document.documentElement];
  for (const p of probes) {
    const c = opaqueBackground(p);
    if (c) return luminance(c) < 0.45 ? "dark" : "light";
  }
  const cs = getComputedStyle(document.documentElement).colorScheme || "";
  if (/dark/.test(cs) && !/light/.test(cs)) return "dark";
  return "light"; // the browser's default canvas is white
}
