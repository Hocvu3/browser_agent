// Shared question bank + scoring for all fixture sites.
window.BANK = [
  { id: "cap", text: "Thủ đô của Việt Nam là thành phố nào?", options: ["Hồ Chí Minh", "Hà Nội", "Đà Nẵng", "Huế"], correct: ["Hà Nội"] },
  { id: "sum", text: "2 + 3 bằng bao nhiêu?", options: ["4", "5", "6", "7"], correct: ["5"] },
  { id: "mars", text: "Which planet is known as the Red Planet?", options: ["Venus", "Mars", "Jupiter", "Saturn"], correct: ["Mars"] },
  { id: "prime", text: "Chọn tất cả các số nguyên tố:", options: ["2", "4", "5", "9"], correct: ["2", "5"], multi: true },
  { id: "js", text: "Ngôn ngữ nào chạy trực tiếp trong trình duyệt web?", options: ["Python", "JavaScript", "C", "Go"], correct: ["JavaScript"] },
  { id: "name", text: "Họ và tên của bạn", text_answer: true },
];
window.ANSWERS = {};
window.score = function () {
  let s = 0, total = 0;
  for (const q of BANK) {
    const a = ANSWERS[q.id];
    if (q.text_answer) { total++; if (a && String(a).trim().length > 1) s++; continue; }
    total++;
    const got = [].concat(a || []).sort().join("|");
    if (got === [...q.correct].sort().join("|")) s++;
  }
  return { score: s, total };
};
window.finish = function (root) {
  const r = score();
  window.__result = { ...r, answers: ANSWERS };
  (root || document.body).innerHTML = `<h1>Kết quả: ${r.score}/${r.total}</h1><p>Cảm ơn bạn đã hoàn thành bài kiểm tra.</p>`;
  try { parent.postMessage({ __fixture_result: window.__result }, "*"); } catch {}
};
