// Reads a file the user dropped, pasted or picked into an Attachment the model can use.
// Images are downscaled; PDF and Office files are turned into text in the panel (nothing is uploaded
// anywhere except to the model with the message).

import { clampText, MAX_FILE_BYTES, type Attachment } from "../shared/attachments";
import { tr } from "../shared/i18n";

/** Longest image side sent to the model (larger images cost tokens without helping). */
const MAX_IMAGE_SIDE = 1568;
const THUMB_SIDE = 160;

const TEXT_EXT =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|ps1|bat|sql|ya?ml|toml|ini|cfg|conf|env|log|tex|srt|vtt|rtf|svg|graphql|proto|vue|svelte|lua|r|m|pl|dart|scala|ipynb)$/i;
const OFFICE = { docx: "word/document.xml", pptx: "ppt/slides/", xlsx: "xl/" } as const;

export class AttachError extends Error {}

const ext = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] || "").toLowerCase();
const uid = () => `a_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function readAttachment(file: File): Promise<Attachment> {
  if (file.size > MAX_FILE_BYTES) throw new AttachError(tr(`${file.name}: file quá lớn (tối đa 30 MB).`, `${file.name}: file too large (30 MB max).`));
  const base = { id: uid(), name: file.name || "file", mime: file.type || "application/octet-stream", size: file.size, file };
  const e = ext(file.name);

  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") return { ...base, ...(await readImage(file)) };
  if (file.type === "application/pdf" || e === "pdf") return text(base, await pdfText(file));
  if (e in OFFICE) return text(base, await officeText(file, e as keyof typeof OFFICE));
  if (file.type.startsWith("text/") || TEXT_EXT.test(file.name) || /json|xml|javascript|yaml|csv|sql/.test(file.type)) return text(base, { text: await file.text() });
  // Unknown type: accept it if it reads as text.
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  if (head.length && !head.includes(0)) {
    const t = await file.text();
    if ((t.match(/�/g) || []).length < t.length / 200) return text(base, { text: t });
  }
  throw new AttachError(tr(`${file.name}: chưa hỗ trợ loại file này (hỗ trợ ảnh, PDF, Word, Excel, PowerPoint và file chữ/code).`, `${file.name}: this file type isn't supported (images, PDF, Word, Excel, PowerPoint and text/code files are).`));
}

function text(base: Omit<Attachment, "kind" | "data">, r: { text: string; meta?: string }): Attachment {
  const body = r.text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!body) throw new AttachError(tr(`${base.name}: không đọc được chữ nào trong file (có thể là file scan / ảnh).`, `${base.name}: no text found in the file (it may be a scan / image).`));
  const c = clampText(body);
  return { ...base, kind: "text", data: c.text, truncated: c.truncated, meta: r.meta };
}

async function readImage(file: File): Promise<Pick<Attachment, "kind" | "data" | "thumb" | "mime" | "meta">> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new AttachError(tr(`${file.name}: không mở được ảnh.`, `${file.name}: couldn't open the image.`));
  }
  const { width: w, height: h } = bmp;
  const keep = Math.max(w, h) <= MAX_IMAGE_SIDE && file.size <= 1.5 * 1024 * 1024 && /^image\/(png|jpeg|webp|gif)$/.test(file.type);
  const data = keep ? await dataUrl(file) : draw(bmp, MAX_IMAGE_SIDE, "image/jpeg", 0.85);
  const thumb = draw(bmp, THUMB_SIDE, "image/jpeg", 0.7);
  bmp.close();
  return { kind: "image", data, thumb, mime: keep ? file.type : "image/jpeg", meta: `${w}×${h}` };
}

function draw(bmp: ImageBitmap, side: number, type: string, quality: number): string {
  const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; // JPEG has no transparency
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL(type, quality);
}

const dataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

async function pdfText(file: File): Promise<{ text: string; meta: string }> {
  // Loaded only when a PDF is attached (pdf.js is large).
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { default: workerUrl } = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    console.warn("[FastAgent] PDF:", (e as Error)?.message);
    const locked = (e as Error)?.name === "PasswordException";
    throw new AttachError(locked ? tr(`${file.name}: PDF có mật khẩu.`, `${file.name}: the PDF is password-protected.`) : tr(`${file.name}: không đọc được PDF.`, `${file.name}: couldn't read the PDF.`));
  }
  const pages: string[] = [];
  let len = 0;
  for (let i = 1; i <= doc.numPages && len < 200_000; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    let line = "";
    const lines: string[] = [];
    for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) {
      if (typeof it.str !== "string") continue;
      line += it.str;
      if (it.hasEOL) {
        lines.push(line);
        line = "";
      }
    }
    if (line) lines.push(line);
    const t = `--- ${tr("Trang", "Page")} ${i} ---\n${lines.join("\n")}`;
    pages.push(t);
    len += t.length;
  }
  const n = doc.numPages;
  await task.destroy();
  return { text: pages.join("\n\n"), meta: tr(`${n} trang`, `${n} page${n > 1 ? "s" : ""}`) };
}

/** Text of a .docx / .pptx / .xlsx (they are zip files of XML). */
async function officeText(file: File, kind: keyof typeof OFFICE): Promise<{ text: string; meta?: string }> {
  const { unzipSync, strFromU8 } = await import("fflate");
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => f.name.startsWith(OFFICE[kind]) && f.name.endsWith(".xml") });
  } catch {
    throw new AttachError(tr(`${file.name}: file bị hỏng hoặc không phải định dạng Office mới (.${kind}).`, `${file.name}: the file is damaged or not a modern Office file (.${kind}).`));
  }
  const xml = (name: string) => (files[name] ? new DOMParser().parseFromString(strFromU8(files[name]), "application/xml") : null);
  const byNum = (a: string, b: string) => Number(/(\d+)\.xml$/.exec(a)?.[1] || 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] || 0);

  if (kind === "docx") {
    const doc = xml("word/document.xml");
    if (!doc) return { text: "" };
    const paras = [...doc.getElementsByTagName("w:p")].map((p) =>
      [...p.getElementsByTagName("*")].map((n) => (n.tagName === "w:t" ? n.textContent : n.tagName === "w:tab" ? "\t" : n.tagName === "w:br" ? "\n" : "")).join(""),
    );
    return { text: paras.join("\n") };
  }
  if (kind === "pptx") {
    const slides = Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNum);
    const text = slides.map((n, i) => {
      const paras = [...xml(n)!.getElementsByTagName("a:p")].map((p) => [...p.getElementsByTagName("a:t")].map((t) => t.textContent).join(""));
      return `--- Slide ${i + 1} ---\n${paras.filter(Boolean).join("\n")}`;
    });
    return { text: text.join("\n\n"), meta: `${slides.length} slide${slides.length > 1 ? "s" : ""}` };
  }
  // xlsx: every sheet as tab-separated rows.
  const shared = [...(xml("xl/sharedStrings.xml")?.getElementsByTagName("si") || [])].map((si) => [...si.getElementsByTagName("t")].map((t) => t.textContent).join(""));
  const book = xml("xl/workbook.xml");
  const names = [...(book?.getElementsByTagName("sheet") || [])].map((s) => s.getAttribute("name") || "");
  const sheets = Object.keys(files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(byNum);
  const out = sheets.map((n, i) => {
    const rows = [...xml(n)!.getElementsByTagName("row")].map((row) => {
      // Empty cells are left out of the XML: place each value by its column letters (A, B, …, AA).
      const cells: string[] = [];
      for (const c of row.getElementsByTagName("c")) {
        const t = c.getAttribute("t");
        const v = c.getElementsByTagName("v")[0]?.textContent || "";
        const val = t === "inlineStr" ? c.getElementsByTagName("t")[0]?.textContent || "" : t === "s" ? shared[Number(v)] ?? "" : v;
        const col = [...(/^[A-Z]+/.exec(c.getAttribute("r") || "")?.[0] || "")].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        cells[col >= 0 ? col : cells.length] = val;
      }
      return Array.from(cells, (x) => x ?? "").join("\t");
    });
    return `--- Sheet ${names[i] || i + 1} ---\n${rows.filter((r) => r.replace(/\t/g, "")).join("\n")}`;
  });
  return { text: out.join("\n\n"), meta: `${sheets.length} sheet${sheets.length > 1 ? "s" : ""}` };
}
