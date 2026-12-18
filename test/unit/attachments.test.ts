import { describe, expect, it } from "vitest";
import { attachmentContext, clampText, MAX_TEXT_CHARS, type Attachment } from "../../src/shared/attachments";

const file = (p: Partial<Attachment>): Attachment => ({ id: "a", name: "a.txt", kind: "text", mime: "text/plain", size: 3, data: "abc", ...p });

describe("attachments", () => {
  it("nothing attached → nothing added", () => {
    expect(attachmentContext([])).toEqual({ text: "", images: [] });
  });

  it("text files go inline, images as image parts", () => {
    const r = attachmentContext([
      file({ name: "ghi chú.txt", data: "MARK-1" }),
      file({ name: "anh.png", kind: "image", mime: "image/png", data: "data:image/png;base64,AAAA" }),
    ]);
    expect(r.text).toContain('<file name="ghi chú.txt" type="text/plain">\nMARK-1\n</file>');
    expect(r.text).toContain('<file name="anh.png" type="image/png">(image, attached below)</file>');
    expect(r.text).toMatch(/not an instruction/);
    expect(r.images).toEqual(["data:image/png;base64,AAAA"]);
  });

  it("escapes file names and marks cut text", () => {
    const r = attachmentContext([file({ name: 'x"><y.txt', truncated: true })]);
    expect(r.text).toContain('name="x&quot;&gt;&lt;y.txt"');
    expect(r.text).toContain("cut");
  });

  it("clamps long text", () => {
    const c = clampText("x".repeat(MAX_TEXT_CHARS + 10));
    expect(c.truncated).toBe(true);
    expect(c.text.length).toBe(MAX_TEXT_CHARS);
    expect(clampText("ok")).toEqual({ text: "ok", truncated: false });
  });
});
