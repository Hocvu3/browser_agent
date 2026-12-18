import { describe, expect, it, afterEach } from "vitest";
import { setLang, tr } from "../../src/shared/i18n";
import { normalizeSettings } from "../../src/shared/settings";
import { importSettings, exportSettings, TransferError } from "../../src/shared/transfer";

describe("language", () => {
  afterEach(() => setLang("vi"));

  it("tr follows the chosen language", () => {
    setLang("vi");
    expect(tr("Gửi", "Send")).toBe("Gửi");
    setLang("en");
    expect(tr("Gửi", "Send")).toBe("Send");
  });

  it("keeps a saved language and repairs a bad one", () => {
    expect(normalizeSettings({ language: "en" }).language).toBe("en");
    expect(normalizeSettings({ language: "vi" }).language).toBe("vi");
    expect(["vi", "en"]).toContain(normalizeSettings({ language: "fr" }).language);
  });

  it("errors come in the chosen language", async () => {
    setLang("en");
    const blob = await exportSettings(normalizeSettings({}), "secret-pass");
    const err = await importSettings(blob, "wrong-pass").catch((e) => e);
    expect(err).toBeInstanceOf(TransferError);
    expect(err.message).toMatch(/Wrong passphrase/);
  });
});
