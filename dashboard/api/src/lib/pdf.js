// Minimal dependency-free PDF writer for invoices: one A4 page, Helvetica text and lines.
// Text is limited to WinAnsi; "₦" isn't in Helvetica's base encoding, so amounts are written as "NGN".
import { MARK } from "./brand-mark.js";
const esc = (s) => String(s).replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1");
// The logo as PDF image streams: the stored zlib data, hex-encoded so the document stays pure ASCII
// (the byte offsets below count characters), then FlateDecode'd by the reader.
const hexStream = (b64) => Buffer.from(b64, "base64").toString("hex") + ">";

export function invoicePdf({ title = "INVOICE", number, issued, due, status, seller, buyer, lines, subtotal, tax, total, reference, footer }) {
  const ops = [];
  const text = (x, y, size, s, bold = false) => ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`);
  const right = (xRight, y, size, s, bold = false) => text(xRight - String(s).length * size * 0.5, y, size, s, bold);
  const line = (x1, y1, x2, y2) => ops.push(`${x1} ${y1} m ${x2} ${y2} l S`);
  let y = 790;
  ops.push("q 57 0 0 40 50 778 cm /Im1 Do Q");
  text(115, y, 20, "Royalman Cloud", true); right(545, y, 20, title, true);
  y -= 26; text(50, y, 9, seller.line1); right(545, y, 10, number, true);
  y -= 13; text(50, y, 9, seller.line2); right(545, y, 9, `Issued ${issued}`);
  y -= 13; text(50, y, 9, seller.email); right(545, y, 9, due);
  y -= 13; right(545, y, 10, `Status: ${status.toUpperCase()}`, true);
  y -= 30; text(50, y, 9, "BILL TO", true);
  y -= 14; text(50, y, 10, buyer.name);
  y -= 13; text(50, y, 9, buyer.email);
  if (buyer.company) { y -= 13; text(50, y, 9, buyer.company); }
  y -= 30; ops.push("0.8 G"); line(50, y + 12, 545, y + 12); ops.push("0 G");
  text(50, y, 9, "DESCRIPTION", true); right(545, y, 9, "AMOUNT (NGN)", true);
  y -= 8; ops.push("0.8 G"); line(50, y, 545, y); ops.push("0 G");
  for (const l of lines) { y -= 18; text(50, y, 10, l.description.slice(0, 80)); right(545, y, 10, l.amount); }
  y -= 14; ops.push("0.8 G"); line(300, y, 545, y); ops.push("0 G");
  y -= 16; text(300, y, 10, "Subtotal"); right(545, y, 10, subtotal);
  y -= 15; text(300, y, 10, "Tax"); right(545, y, 10, tax);
  y -= 18; text(300, y, 12, "Total", true); right(545, y, 12, total, true);
  y -= 40; text(50, y, 8, `Payment reference: ${reference}`);
  for (const l of String(footer ?? "").split("\n").flatMap((s) => s.match(/.{1,110}/g) ?? [])) { y -= 12; text(50, y, 8, l); }

  const content = ops.join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Im1 7 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    // 7: the logo (RGB) with its transparency as soft mask 8
    (() => { const d = hexStream(MARK.rgb); return `<< /Type /XObject /Subtype /Image /Width ${MARK.width} /Height ${MARK.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 8 0 R /Filter [/ASCIIHexDecode /FlateDecode] /Length ${d.length} >>\nstream\n${d}\nendstream`; })(),
    (() => { const d = hexStream(MARK.alpha); return `<< /Type /XObject /Subtype /Image /Width ${MARK.width} /Height ${MARK.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/ASCIIHexDecode /FlateDecode] /Length ${d.length} >>\nstream\n${d}\nendstream`; })(),
  ];
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
