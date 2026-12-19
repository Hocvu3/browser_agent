export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Small, fast, non-cryptographic string hash (FNV-1a 32-bit), hex. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Collapse whitespace and control characters; cap the length. */
export function clean(s: string | null | undefined, max = 200): string {
  const t = String(s ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
