import { actionKind, consentFor } from "../../src/core/safety/intent";

describe("consentFor: follow the user's request", () => {
  it.each([
    ["Làm bài quiz này rồi nộp", "yes"],
    ["Điền form liên hệ: tên A, email a@b.com rồi gửi", "yes"],
    ["Answer all questions and submit", "yes"],
    ["Làm bài quiz này", "ask"],
    ["Trả lời các câu hỏi trong game này", "ask"],
    ["Làm bài nhưng đừng nộp", "no"],
    ["điền hết nhưng chưa gửi nhé", "no"],
    ["Fill it in, don't submit", "no"],
    ["Không cần hỏi, cứ nộp luôn", "yes"],
    ["đừng vội, kiểm tra kỹ rồi nộp", "yes"],
  ])("submit · %s → %s", (text, want) => {
    expect(consentFor("submit", text)).toBe(want);
  });

  it("covers pay, delete and send", () => {
    expect(consentFor("pay", "đặt mua đôi giày size 42")).toBe("yes");
    expect(consentFor("pay", "thêm vào giỏ nhưng không thanh toán")).toBe("no");
    expect(consentFor("pay", "so sánh giá 3 shop")).toBe("ask");
    expect(consentFor("delete", "xoá hết email quảng cáo")).toBe("yes");
    expect(consentFor("send", "soạn email trả lời anh Nam")).toBe("ask");
    expect(consentFor("send", "đăng nhập rồi đọc hộp thư")).toBe("ask");
  });
});

describe("actionKind: which buttons are irreversible", () => {
  it.each([
    ["Thanh toán", "pay"],
    ["Mua ngay", "pay"],
    ["Place order", "pay"],
    ["Xoá", "delete"],
    ["Delete account", "delete"],
    ["Gửi", "send"],
    ["Submit", "send"],
    ["Đăng bài", "send"],
    ["Đăng nhập", null],
    ["Đăng ký", null],
    ["Mua sắm", null],
    ["Tiếp tục", null],
    ["Hủy", null],
  ])("%s → %s", (label, want) => {
    expect(actionKind(label)).toBe(want);
  });
});
