// Reads the user's own words to decide final / irreversible actions (submit a
// quiz, pay, delete, send), instead of fixed settings:
//   the user asked for it → do it; the user said not to → don't; not mentioned → ask.
// Regex only: no model call. JS \b is ASCII-only, so word edges use Unicode letters.

export type ActionKind = "submit" | "pay" | "delete" | "send";
export type Consent = "yes" | "no" | "ask";

const EDGE = "\\p{L}\\p{N}";
const words = (alts: string, flags = "iu") => new RegExp(`(?<![${EDGE}])(?:${alts})(?![${EDGE}])`, flags);
// "Đăng nhập / Đăng ký / Đăng xuất" (log in, sign up, log out) and "Mua sắm" (shopping) are not actions to guard.
const DANG = "đăng(?!\\s+(?:nhập|ký|kí|xuất))";
const MUA = "mua(?!\\s+sắm)";

/** Button / link labels that trigger each kind of action. */
const LABELS: [Exclude<ActionKind, "submit">, RegExp][] = [
  [
    "pay",
    words(
      `pay|pay now|buy|buy now|purchase|place order|order now|checkout|check out|confirm payment|transfer|send money|thanh toán|xác nhận thanh toán|${MUA}|mua ngay|đặt hàng|đặt mua|chuyển khoản|chuyển tiền`,
    ),
  ],
  [
    "delete",
    words(
      "delete|remove|delete account|close account|deactivate|unsubscribe|cancel order|empty trash|xoá|xóa|gỡ bỏ|xoá tài khoản|xóa tài khoản|hủy tài khoản|huỷ tài khoản|hủy đơn|huỷ đơn|hủy đăng ký|huỷ đăng ký",
    ),
  ],
  ["send", words(`send|submit|post|publish|reply|gửi|gửi đi|nộp|nộp bài|${DANG}|xuất bản`)],
];

/** Words in the user's request that ask for each kind of action. */
const ASKED: Record<ActionKind, RegExp> = {
  submit: words("submit|hand in|turn in|send|nộp|nộp bài|gửi|gửi bài|gửi đi", "giu"),
  pay: words(`pay|buy|purchase|order|checkout|transfer|thanh toán|trả tiền|${MUA}|đặt hàng|đặt mua|chuyển khoản|chuyển tiền`, "giu"),
  delete: words("delete|remove|clear|clean up|unsubscribe|cancel|xoá|xóa|gỡ|dọn|hủy|huỷ", "giu"),
  send: words(`send|submit|post|publish|reply|comment|gửi|nộp|${DANG}|xuất bản|phản hồi|bình luận`, "giu"),
};

/** A negation just before the verb ("đừng nộp", "chưa gửi", "don't submit"). */
const NEGATED = new RegExp(`(?<![${EDGE}])(?:đừng|không|chưa|khoan|ko|don't|dont|do not|not|never|without)(?:\\s+[^\\s]+){0,1}\\s*$`, "iu");

/** Which kind of irreversible action a control label triggers, if any. */
export function actionKind(label: string | undefined): Exclude<ActionKind, "submit"> | null {
  if (!label) return null;
  for (const [kind, re] of LABELS) if (re.test(label)) return kind;
  return null;
}

/** What the user's request says about this kind of action (the last mention wins). */
export function consentFor(kind: ActionKind, request: string): Consent {
  let last: Consent = "ask";
  for (const m of request.matchAll(ASKED[kind])) {
    const before = request.slice(Math.max(0, m.index! - 30), m.index);
    last = NEGATED.test(before) ? "no" : "yes";
  }
  return last;
}
