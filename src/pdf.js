const PDFDocument = require('pdfkit');

const COLS = [
  { t: 'Code', x: 40, w: 62, a: 'left', k: (c) => c.code },
  { t: 'Course Title', x: 104, w: 196, a: 'left', k: (c) => c.title },
  { t: 'Credit', x: 302, w: 36, a: 'right', k: (c) => c.credit.toFixed(2) },
  { t: 'Total/300', x: 342, w: 54, a: 'right', k: (c) => c.total_300.toFixed(2) },
  { t: 'Score/100', x: 400, w: 56, a: 'right', k: (c) => c.score_100.toFixed(2) },
  { t: 'Grade', x: 460, w: 36, a: 'center', k: (c) => c.grade },
  { t: 'GP', x: 498, w: 38, a: 'right', k: (c) => c.grade_point.toFixed(2) }
];

/** Streams a one-semester marksheet to `out` (an HTTP response). English only. */
function renderMarksheet(out, { student, semester, serial }) {
  const doc = new PDFDocument({ size: 'A4', margin: 40,
    info: { Title: `Marksheet ${student.login_id} ${semester.label}`, Author: 'Campus Barta' } });
  doc.pipe(out);

  doc.font('Helvetica-Bold').fontSize(15).text('Chandpur Science and Technology University', { align: 'center' });
  doc.fontSize(11).text('Department of Information and Communication Technology', { align: 'center' });
  doc.moveDown(0.6).fontSize(13).text('SEMESTER MARKSHEET', { align: 'center' });
  doc.moveDown(0.8).font('Helvetica').fontSize(10);
  const info = [['Name', student.name], ['Student ID', student.login_id], ['Batch', student.batch || '-'],
    ['Semester', `${semester.label} (Semester ${semester.semester_no})`], ['Serial No.', serial]];
  for (const [k, v] of info) {
    doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(String(v));
  }

  let y = doc.y + 14;
  const header = () => {
    doc.font('Helvetica-Bold').fontSize(9);
    for (const c of COLS) doc.text(c.t, c.x, y, { width: c.w, align: c.a, lineBreak: false });
    y += 14; doc.moveTo(40, y).lineTo(536, y).stroke(); y += 5;
  };
  doc.moveTo(40, y - 4).lineTo(536, y - 4).stroke();
  header();
  doc.font('Helvetica').fontSize(9);
  for (const course of semester.courses) {
    if (y > 740) { doc.addPage(); y = 40; header(); doc.font('Helvetica').fontSize(9); }
    for (const c of COLS) doc.text(String(c.k(course)), c.x, y, { width: c.w, align: c.a, lineBreak: false, ellipsis: true });
    y += 16;
  }
  doc.moveTo(40, y).lineTo(536, y).stroke(); y += 12;

  doc.font('Helvetica-Bold').fontSize(10);
  doc.text(`Semester GPA: ${semester.gpa.toFixed(2)}     Credits earned: ${semester.credits_earned}`, 40, y); y += 16;
  doc.text(`CGPA (up to this semester): ${semester.cgpa_to_date.toFixed(2)}     Total credits earned: ${semester.credits_earned_to_date}`, 40, y); y += 18;
  if (semester.below_good_standing) {
    doc.font('Helvetica-Oblique').fontSize(9).text('Note: GPA/CGPA is below 2.20 (minimum for good standing).', 40, y); y += 14;
  }
  doc.font('Helvetica').fontSize(8).fillColor('#555555')
    .text(`Generated ${new Date().toISOString().slice(0, 10)} by Campus Barta. Computer-generated; valid with serial number ${serial}. ` +
      'Courses graded F are listed but not counted in earned credits or GPA.', 40, y + 6, { width: 496 });
  doc.end();
}

module.exports = { renderMarksheet };
