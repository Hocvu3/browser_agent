// Export / import settings as one encrypted string, to clone a setup to another
// Chrome profile or machine without an account (like RustDesk's config string,
// but actually encrypted: RustDesk's is only reversed base64).
//
//   FA1.<base64url(salt[16] | iv[12] | AES-256-GCM ciphertext+tag)>
//
// Key = PBKDF2-SHA256(passphrase, salt, 600 000 iterations). GCM authenticates the
// data, so a wrong passphrase or an edited string is rejected, never half-applied.
// Everything runs locally (WebCrypto); nothing is sent anywhere.

import { normalizeSettings, type Settings } from "./settings";
import { tr } from "./i18n";

const PREFIX = "FA1.";
const ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 6;

const enc = new TextEncoder();

function toB64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export class TransferError extends Error {}

/** Encrypt the settings (API keys included) into a shareable string. */
export async function exportSettings(settings: Settings, passphrase: string): Promise<string> {
  if (passphrase.length < MIN_PASSPHRASE) throw new TransferError(tr(`Mật khẩu cần ít nhất ${MIN_PASSPHRASE} ký tự.`, `The passphrase needs at least ${MIN_PASSPHRASE} characters.`));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const body = enc.encode(JSON.stringify({ v: 1, at: Date.now(), settings }));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(PREFIX) }, key, body));
  const out = new Uint8Array(salt.length + iv.length + ct.length);
  out.set(salt, 0);
  out.set(iv, salt.length);
  out.set(ct, salt.length + iv.length);
  return PREFIX + toB64url(out);
}

/** Decrypt a string from exportSettings. Throws TransferError on a wrong passphrase or a damaged string. */
export async function importSettings(text: string, passphrase: string): Promise<Settings> {
  const s = text.replace(/\s+/g, "");
  if (!s.startsWith(PREFIX)) throw new TransferError(tr("Không phải chuỗi cấu hình FastAgent (phải bắt đầu bằng FA1.).", "Not a FastAgent settings string (it starts with FA1.)."));
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = fromB64url(s.slice(PREFIX.length));
  } catch {
    throw new TransferError(tr("Chuỗi bị hỏng (thiếu hoặc thừa ký tự).", "The string is damaged (characters missing or extra)."));
  }
  if (raw.length < 16 + 12 + 17) throw new TransferError(tr("Chuỗi bị hỏng (quá ngắn).", "The string is damaged (too short)."));
  const key = await deriveKey(passphrase, raw.slice(0, 16));
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(16, 28), additionalData: enc.encode(PREFIX) }, key, raw.slice(28));
  } catch {
    throw new TransferError(tr("Sai mật khẩu, hoặc chuỗi đã bị sửa.", "Wrong passphrase, or the string was modified."));
  }
  const data = JSON.parse(new TextDecoder().decode(plain)) as { v?: number; settings?: unknown };
  if (data.v !== 1 || !data.settings) throw new TransferError(tr("Phiên bản chuỗi không được hỗ trợ.", "This string version is not supported."));
  return normalizeSettings(data.settings);
}
