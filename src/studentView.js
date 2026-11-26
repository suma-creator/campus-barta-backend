const { gpa } = require('./calc');
const CFG = require('./config');

const semLabel = (n) => `${Math.ceil(n / 2)}Y${n % 2 === 0 ? 2 : 1}S`;

/**
 * Everything a student may see. Reads ONLY published results of the given student.
 * A sheet under correction is not 'published', so its results are hidden until republished.
 */
async function loadStudentView(q, studentId) {
  const { rows } = await q.query(
    `select r.*, c.code, c.title, c.credit, c.semester_no
       from results r
       join result_sheets s on s.id = r.sheet_id and s.status = 'published'
       join courses c on c.id = r.course_id
      where r.student_id = $1 order by c.semester_no, c.code`, [studentId]);
  const enr = await q.query(
    `select c.semester_no, count(*)::int as n from enrollments e join courses c on c.id = e.course_id
      where e.student_id = $1 group by c.semester_no`, [studentId]);
  const enrolled = new Map(enr.rows.map((r) => [r.semester_no, r.n]));

  const bySem = new Map();
  for (const r of rows) {
    if (!bySem.has(r.semester_no)) bySem.set(r.semester_no, []);
    bySem.get(r.semester_no).push(r);
  }
  const semesters = [];
  const cumulative = [];
  for (const no of [...bySem.keys()].sort((a, b) => a - b)) {
    const list = bySem.get(no);
    const pts = list.map((r) => ({ credit: r.credit, point: r.grade_point, grade: r.grade }));
    cumulative.push(...pts);
    const sem = gpa(pts), cg = gpa(cumulative);
    semesters.push({
      semester_no: no, label: semLabel(no),
      complete: list.length === (enrolled.get(no) || 0),
      courses: list.map((r) => ({
        code: r.code, title: r.title, credit: r.credit,
        marks: {
          ct_best3: r.ct_best3,
          attendance: { held: r.attendance_held, present: r.attendance_present, percent: r.attendance_percent, marks: r.attendance_marks },
          part_a: r.part_a, part_b: r.part_b
        },
        total_300: r.total_300, score_100: r.score_100, grade: r.grade, grade_point: r.grade_point
      })),
      gpa: sem.gpa, credits_earned: sem.creditsEarned,
      cgpa_to_date: cg.gpa, credits_earned_to_date: cg.creditsEarned,
      below_good_standing: sem.gpa < CFG.GOOD_STANDING_MIN || cg.gpa < CFG.GOOD_STANDING_MIN
    });
  }
  const overall = gpa(cumulative);
  return {
    semesters, cgpa: overall.gpa, credits_earned: overall.creditsEarned,
    below_good_standing: semesters.length > 0 && overall.gpa < CFG.GOOD_STANDING_MIN
  };
}

module.exports = { loadStudentView, semLabel };
