// A small dependency-free PDF writer for reports: A4 pages, Helvetica, headings, wrapped paragraphs and bullets,
// a new page whenever the current one is full, and a footer with the page number on every page.
// Helvetica's base encoding has no "₦" or Yoruba tone marks: accents are dropped and amounts become "NGN".

const plainText = (s) => String(s ?? "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/₦\s?/g, "NGN ").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/•/g, "-").replace(/…/g, "...")
  .replace(/[^\x20-\x7e\n]/g, "?");
const esc = (s) => s.replace(/([\\()])/g, "\\$1");

// Width of Helvetica text, close enough for wrapping: narrow and wide letters averaged out.
const width = (s, size) => [...s].reduce((n, c) => n + (/[il.,:;'|! ]/.test(c) ? 0.28 : /[mwMW@]/.test(c) ? 0.85 : /[A-Z0-9]/.test(c) ? 0.64 : 0.52), 0) * size;
function wrap(text, size, max) {
  const lines = [];
  for (const para of plainText(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (width(next, size) <= max || !line) line = next; else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}

const STYLE = {
  title: { size: 22, bold: true, gap: 8, lead: 26 },
  h2: { size: 14, bold: true, gap: 14, lead: 18 },
  h3: { size: 11, bold: true, gap: 8, lead: 14 },
  p: { size: 10, bold: false, gap: 4, lead: 13 },
  small: { size: 8.5, bold: false, gap: 3, lead: 11 },
  li: { size: 10, bold: false, gap: 2, lead: 13 },
};

// blocks: [{ type: "title" | "h2" | "h3" | "p" | "small" | "li", text }]; footer: text at the bottom of every page.
export function reportPdf({ blocks, footer = "" }) {
  const L = 50, R = 545, TOP = 790, BOTTOM = 60;
  const pages = [[]];
  let y = TOP;
  const page = () => pages[pages.length - 1];
  for (const b of blocks) {
    const st = STYLE[b.type] ?? STYLE.p;
    const indent = b.type === "li" ? 14 : 0;
    const lines = wrap(b.text, st.size, R - L - indent);
    y -= st.gap;
    // A heading never sits alone at the bottom of a page.
    const need = st.lead * (b.type.startsWith("h") ? Math.min(lines.length + 2, 4) : 1);
    if (y - need < BOTTOM) { pages.push([]); y = TOP; }
    lines.forEach((line, i) => {
      if (y - st.lead < BOTTOM) { pages.push([]); y = TOP; }
      y -= st.lead;
      if (b.type === "li" && i === 0) page().push(`BT /F1 ${st.size} Tf ${L + 3} ${y} Td (-) Tj ET`);
      page().push(`BT /${st.bold ? "F2" : "F1"} ${st.size} Tf ${L + indent} ${y} Td (${esc(line)}) Tj ET`);
    });
    if (b.type === "title") { y -= 8; page().push(`0.8 0.6 0.1 RG 2 w ${L} ${y} m ${R} ${y} l S 0 0 0 RG 1 w`); y -= 4; }
  }
  const total = pages.length;
  const streams = pages.map((ops, i) => [...ops,
    `0.75 0.75 0.75 RG 0.5 w ${L} 45 m ${R} 45 l S 0 0 0 RG`,
    `BT /F1 8 Tf ${L} 32 Td (${esc(plainText(footer))}) Tj ET`,
    `BT /F1 8 Tf ${R - 50} 32 Td (Page ${i + 1} of ${total}) Tj ET`].join("\n"));

  // Objects: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, then a page and its content for each page.
  const objs = [];
  const kids = streams.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${total} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  streams.forEach((s, i) => {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const offsets = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
