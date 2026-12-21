// The files an upload puts on the page: those the user attached in this chat, by name (Agent and Quiz).

import type { Attachment } from "../../shared/attachments";

export type UploadFile = { name: string; type: string; data: string };

/**
 * The attached files `wanted` names (whole name or part of it, any case); none named: the last
 * one attached. `pool` lists what there is, for the error message.
 */
export async function filesToUpload(chatFiles: Attachment[], wanted: string[]): Promise<{ files: UploadFile[]; pool: string[] }> {
  const pool = chatFiles.filter((f) => f.file);
  const names = wanted.map((w) => w.trim()).filter(Boolean);
  const picked = names.length ? pool.filter((f) => names.some((w) => f.name === w || f.name.toLowerCase().includes(w.toLowerCase()))) : pool.slice(-1);
  const files = await Promise.all(picked.map(async (f) => ({ name: f.name, type: f.mime, data: await dataUrl(f.file!, f.mime) })));
  return { files, pool: pool.map((f) => f.name) };
}

async function dataUrl(b: Blob, type: string): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type || b.type || "application/octet-stream"};base64,${btoa(bin)}`;
}
