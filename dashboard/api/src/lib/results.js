// School result portal (migration 032): CSV import of a term's scores, grading, class positions, PIN cards, and
// the parent's result check.
import crypto from "node:crypto";

export const GRADES = [[70, "A", "Excellent"], [60, "B", "Very good"], [50, "C", "Good"], [45, "D", "Fair"], [40, "E", "Pass"], [0, "F", "Fail"]];
export const grade = (score) => GRADES.find(([min]) => score >= min) ?? GRADES[GRADES.length - 1];

// Minimal CSV (commas, quotes, CRLF) → array of objects keyed by lower-case header.
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  const s = String(text).replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

const ALIASES = { admission_no: ["admission_no", "admission_number", "adm_no", "reg_no", "student_id"], name: ["name", "student_name", "full_name"], class: ["class", "class_name", "arm"],
  subject: ["subject"], ca: ["ca", "test", "ca_score", "continuous_assessment"], exam: ["exam", "exam_score", "examination"],
  teacher_comment: ["teacher_comment", "class_teacher_comment", "teacher_remark"], principal_comment: ["principal_comment", "head_comment", "principal_remark"] };
const pick = (row, key) => { for (const k of ALIASES[key]) if (row[k] !== undefined && row[k] !== "") return row[k]; return ""; };

// Validates and groups rows by student. Returns { students: Map, errors: string[] }.
export function readScores(rows) {
  const errors = [];
  const students = new Map();
  rows.forEach((r, i) => {
    const line = i + 2;
    const adm = pick(r, "admission_no"), name = pick(r, "name"), cls = pick(r, "class"), subject = pick(r, "subject");
    const ca = Number(pick(r, "ca") || 0), exam = Number(pick(r, "exam") || 0);
    if (!adm || !name || !cls || !subject) return errors.push(`line ${line}: admission_no, name, class and subject are required`);
    if (!Number.isFinite(ca) || !Number.isFinite(exam) || ca < 0 || exam < 0 || ca + exam > 100) return errors.push(`line ${line}: CA + exam must be numbers adding up to at most 100`);
    const s = students.get(adm) ?? { admission_no: adm.slice(0, 40), name: name.slice(0, 120), class_name: cls.slice(0, 40), scores: [], teacher_comment: "", principal_comment: "" };
    if (s.scores.some((x) => x.subject.toLowerCase() === subject.toLowerCase())) return errors.push(`line ${line}: ${subject} appears twice for ${adm}`);
    s.scores.push({ subject: subject.slice(0, 60), ca, exam, total: ca + exam, grade: grade(ca + exam)[1] });
    s.teacher_comment = pick(r, "teacher_comment") || s.teacher_comment;
    s.principal_comment = pick(r, "principal_comment") || s.principal_comment;
    students.set(adm, s);
  });
  if (rows.length > 20000) errors.push("too many rows — split the file by class");
  return { students, errors };
}

// Replaces the term's results with the file's, then ranks each class by average.
export async function importTerm(db, schoolId, termId, students) {
  await db.tx(async (t) => {
    await t.query("DELETE FROM result_sheets WHERE term_id = $1", [termId]);
    for (const s of students.values()) {
      const { rows: [st] } = await t.query(
        "INSERT INTO result_students (school_id, admission_no, name) VALUES ($1,$2,$3) ON CONFLICT (school_id, admission_no) DO UPDATE SET name = EXCLUDED.name RETURNING id",
        [schoolId, s.admission_no, s.name]);
      const total = s.scores.reduce((n, x) => n + x.total, 0);
      await t.query("INSERT INTO result_sheets (term_id, student_id, class_name, scores, total, average, teacher_comment, principal_comment) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [termId, st.id, s.class_name, JSON.stringify(s.scores), total, Math.round((total / s.scores.length) * 100) / 100, s.teacher_comment.slice(0, 300), s.principal_comment.slice(0, 300)]);
    }
    // Ties share a position (1, 2, 2, 4).
    await t.query(`UPDATE result_sheets r SET position = x.pos, class_size = x.size FROM (
        SELECT student_id, rank() OVER (PARTITION BY class_name ORDER BY average DESC) AS pos, count(*) OVER (PARTITION BY class_name) AS size
        FROM result_sheets WHERE term_id = $1) x WHERE r.term_id = $1 AND r.student_id = x.student_id`, [termId]);
  });
  return students.size;
}

const digits = (n) => { const b = crypto.randomBytes(n); let s = ""; for (let i = 0; i < n; i++) s += String(b[i] % 10); return s; };
export async function makePins(db, schoolId, count) {
  const batch = `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(3).toString("hex")}`;
  let made = 0;
  while (made < count) {
    const r = await db.query("INSERT INTO result_pins (pin, serial, school_id, batch) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING pin",
      [digits(12), `RS${digits(8)}`, schoolId, batch]);
    made += r.rows.length;
  }
  return batch;
}

export const ordinal = (n) => { const v = n % 100; return `${n}${v >= 11 && v <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th"}`; };

// The parent's check: a PIN works pin_uses times and only for the first student it is used for.
export async function checkResult(db, { slug, admissionNo, pin, termId }) {
  const { rows: [school] } = await db.query("SELECT * FROM result_schools WHERE slug = $1", [slug]);
  if (!school) return { error: "school not found", code: 404 };
  const { rows: [student] } = await db.query("SELECT * FROM result_students WHERE school_id = $1 AND lower(admission_no) = lower($2)", [school.id, String(admissionNo).trim()]);
  const cleanPin = String(pin).replace(/\D/g, "");
  const { rows: [p] } = await db.query("SELECT * FROM result_pins WHERE pin = $1 AND school_id = $2", [cleanPin, school.id]);
  if (!p) return { error: "That PIN is not valid for this school. Check the digits on the card.", code: 400 };
  if (!student) return { error: "No student with that admission number. Check it with the school.", code: 400 };
  if (p.student_id && p.student_id !== student.id) return { error: "This PIN has already been used for another student.", code: 400 };
  if (p.uses >= school.pin_uses) return { error: `This PIN has been used ${school.pin_uses} times — buy a new card from the school.`, code: 400 };
  const { rows: terms } = await db.query(
    `SELECT t.* FROM result_terms t JOIN result_sheets r ON r.term_id = t.id AND r.student_id = $2
     WHERE t.school_id = $1 AND t.published ORDER BY t.session DESC, t.term DESC`, [school.id, student.id]);
  const term = termId ? terms.find((x) => x.id === termId) : terms[0];
  if (!term) return { error: "Results for this student are not published yet.", code: 400 };
  // The school may hold a term's result until that term's fees are paid (school_fee_bills.lock_results). Checked
  // before the PIN is counted, so a held result costs the parent nothing.
  const { rows: [owes] } = await db.query(`SELECT 1 FROM school_fee_items i JOIN school_fee_bills b ON b.id = i.bill_id
    WHERE i.student_id = $1 AND b.school_id = $2 AND b.session = $3 AND b.term = $4 AND b.lock_results AND i.paid < i.amount LIMIT 1`, [student.id, school.id, term.session, term.term]);
  if (owes) return { error: "This result is held until the school fees for the term are paid. Use your fee link or contact the school.", code: 402 };
  const used = await db.query("UPDATE result_pins SET uses = uses + 1, student_id = COALESCE(student_id, $2), first_used_at = COALESCE(first_used_at, now()) WHERE pin = $1 AND uses < $3 AND (student_id IS NULL OR student_id = $2) RETURNING uses", [cleanPin, student.id, school.pin_uses]);
  if (!used.rows[0]) return { error: "This PIN can't be used again.", code: 400 };
  const { rows: [sheet] } = await db.query("SELECT * FROM result_sheets WHERE term_id = $1 AND student_id = $2", [term.id, student.id]);
  return {
    school: { name: school.name, address: school.address, motto: school.motto, phone: school.phone, logoUrl: school.logo_url, principal: school.principal },
    student: { name: student.name, admissionNo: student.admission_no, className: sheet.class_name },
    term: { id: term.id, session: term.session, term: term.term, nextTermBegins: term.next_term_begins },
    terms: terms.map((x) => ({ id: x.id, label: `${x.session} · ${ordinal(x.term)} term` })),
    scores: sheet.scores, total: Number(sheet.total), average: Number(sheet.average),
    position: sheet.position ? `${ordinal(sheet.position)} of ${sheet.class_size}` : null,
    overallGrade: grade(Number(sheet.average))[1], remark: grade(Number(sheet.average))[2],
    teacherComment: sheet.teacher_comment, principalComment: sheet.principal_comment,
    pinUsesLeft: school.pin_uses - used.rows[0].uses,
  };
}
