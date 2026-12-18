// Files for the attachment e2e test, made at run time (no binaries in the repo).
// Each file hides a marker the mock LLM echoes back when it finds it in the prompt.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";

/** A one-page PDF whose text is `text` (latin1 only). */
function pdf(text) {
  const stream = `BT /F1 18 Tf 20 100 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';

export function makeFiles() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fa-files-"));
  const put = (name, data) => (fs.writeFileSync(path.join(dir, name), data), path.join(dir, name));
  return {
    dir,
    txt: put("ghi-chu.txt", "Ghi chú họp: mã dự án là MARK-TXT-1111.\n"),
    pdf: put("bao-cao.pdf", pdf("Report code MARK-PDF-2222")),
    docx: put("hop-dong.docx", Buffer.from(zipSync({
      "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      "word/document.xml": strToU8(`<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>Hợp đồng số</w:t></w:r><w:r><w:tab/><w:t>MARK-DOCX-3333</w:t></w:r></w:p></w:body></w:document>`),
    }))),
    xlsx: put("bang.xlsx", Buffer.from(zipSync({
      "xl/workbook.xml": strToU8(`<?xml version="1.0"?><workbook ${S}><sheets><sheet name="Doanh thu" sheetId="1"/></sheets></workbook>`),
      "xl/sharedStrings.xml": strToU8(`<?xml version="1.0"?><sst ${S}><si><t>Mã</t></si><si><t>MARK-XLSX-4444</t></si></sst>`),
      "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0"?><worksheet ${S}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2"><v>42</v></c></row></sheetData></worksheet>`),
    }))),
    bin: put("data.bin", Buffer.from([0, 1, 2, 3, 0, 255, 0, 7])),
  };
}
