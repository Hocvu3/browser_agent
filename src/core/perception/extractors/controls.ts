// Labels of navigation buttons (Next, Submit, Check, Start…). Quiz mode never presses them: the
// user moves through the quiz. The list only keeps such buttons out of the answer options found
// by the structural extractor, and is a safety net when the model picks what to click.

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
