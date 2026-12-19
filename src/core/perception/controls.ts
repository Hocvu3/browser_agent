// Labels of navigation buttons (Next, Submit, Check, Start…). Quiz mode never presses them: the
// user moves through the quiz. Such buttons get no ref on the quiz screen, and the list is a
// safety net when the model picks what to click.

const NAV_RE =
  /^(check|check answer|kiểm tra|kiem tra|kiểm tra đáp án|confirm answer|xác nhận đáp án|submit answer|next|next page|next question|tiếp|tiếp theo|tiếp tục|tiep|tiep theo|tiep tuc|câu tiếp|câu tiếp theo|câu sau|trang tiếp|trang sau|continue|kế tiếp|skip|bỏ qua|weiter|siguiente|suivant|submit|submit all|submit all and finish|submit quiz|gửi|gửi bài|nộp|nộp bài|nop bai|finish|finish attempt|hoàn thành|kết thúc|turn in|start|start quiz|start attempt|bắt đầu|bat dau|bắt đầu làm bài|làm bài|begin|take quiz|prev|previous|back|quay lại|trở lại|câu trước|trang trước)$/;

export function normalizeLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/[←-⇿➔➡›»‹«<>✓✔]/g, " ")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Looks like a navigation / submit button label (in a few languages, or arrows only). */
export function isNavLabel(label: string): boolean {
  const n = normalizeLabel(label);
  if (!n) return /[→›»>←‹«<]/.test(label);
  return NAV_RE.test(n);
}

// Helpers of the quiz itself (hints, show options, "I'm guessing", AI study tools): pressing one
// changes the attempt (fewer points, a hint shown) rather than answering it. Never picked.
const HELPER_RE =
  /^(i ?m guessing|im guessing|i am guessing|guess|show options|show choices|show hint|show hints|hint|hints|get a hint|show answer|reveal answer|reveal|explain|explanation|skip question|gợi ý|goi y|xem gợi ý|xem đáp án|hiện đáp án|giải thích|đơn giản hóa|đơn giản hoá|khái niệm cốt lõi|mẹo ghi nhớ|tóm tắt ôn tập|tôi đoán|đoán|tipp|hinweis|optionen anzeigen)$/;

/** A quiz helper (hint, show options, "I'm guessing"…): not an answer. */
export function isHelperLabel(label: string): boolean {
  return HELPER_RE.test(normalizeLabel(label));
}
