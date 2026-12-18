import { DEFAULT_SETTINGS } from "../../src/shared/settings";
import { exportSettings, importSettings } from "../../src/shared/transfer";

const settings = {
  ...DEFAULT_SETTINGS,
  providers: [{ id: "p", name: "9router", preset: "custom", protocol: "openai" as const, baseUrl: "http://localhost:20128/v1", apiKey: "sk-secret-123" }],
  models: [{ id: "m", label: "Turbo", providerId: "p", model: "9Router_Turbo" }],
  activeModelId: "m",
  theme: "dark" as const,
};

describe("settings export / import", () => {
  it("round-trips with the right passphrase, keys included", async () => {
    const s = await exportSettings(settings, "mật khẩu 123");
    expect(s.startsWith("FA1.")).toBe(true);
    expect(s).not.toContain("sk-secret");
    const back = await importSettings(`  ${s.slice(0, 20)}\n${s.slice(20)}  `, "mật khẩu 123");
    expect(back.providers[0].apiKey).toBe("sk-secret-123");
    expect(back.theme).toBe("dark");
    expect(back.models).toEqual(settings.models);
  });

  it("is different every time (random salt and IV)", async () => {
    expect(await exportSettings(settings, "123456")).not.toBe(await exportSettings(settings, "123456"));
  });

  it("rejects a wrong passphrase, an edited string, junk and a short passphrase", async () => {
    const s = await exportSettings(settings, "correct horse");
    await expect(importSettings(s, "wrong horse")).rejects.toThrow(/Sai mật khẩu/);
    const i = s.length - 10;
    const edited = s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1);
    await expect(importSettings(edited, "correct horse")).rejects.toThrow(/Sai mật khẩu/);
    await expect(importSettings("hello", "correct horse")).rejects.toThrow(/FA1/);
    await expect(exportSettings(settings, "123")).rejects.toThrow(/ít nhất/);
  });
});
