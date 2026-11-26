'use strict';
// Pure calculation logic: no database, no I/O. All money-like arithmetic is done in
// hundredths (integers) so 83.00 never becomes 82.99999.
const CFG = require('./config');

const DEFAULT_GRADING = [
  { min: 80, grade: 'A+', point: 4.0 }, { min: 75, grade: 'A', point: 3.75 },
  { min: 70, grade: 'A-', point: 3.5 }, { min: 65, grade: 'B+', point: 3.25 },
  { min: 60, grade: 'B', point: 3.0 }, { min: 55, grade: 'B-', point: 2.75 },
  { min: 50, grade: 'C+', point: 2.5 }, { min: 45, grade: 'C', point: 2.25 },
  { min: 40, grade: 'D', point: 2.0 }, { min: 0, grade: 'F', point: 0 }
];
const DEFAULT_ATTENDANCE = [
  { minPercent: 90, marks: 30 }, { minPercent: 85, marks: 27 }, { minPercent: 80, marks: 24 },
  { minPercent: 75, marks: 21 }, { minPercent: 70, marks: 18 }, { minPercent: 65, marks: 15 },
  { minPercent: 60, marks: 12 }, { minPercent: 0, marks: 0 }
];

const cents = (x) => Math.round(x * 100);
const desc = (arr, key) => [...arr].sort((a, b) => b[key] - a[key]);

/** Sum of the best `best` entered CT/Assignment scores. Blank (null) slots are ignored. */
function bestCtSum(values, best = CFG.CT_BEST) {
  const nums = values.filter((v) => v !== null && v !== undefined).map(Number).sort((a, b) => b - a);
  const used = nums.slice(0, best);
  return { sumCents: used.reduce((s, v) => s + cents(v), 0), entered: nums.length };
}

/** Attendance percentage and marks (out of 30). Boundary test uses exact integer maths. */
function attendanceResult(present, held, scale = DEFAULT_ATTENDANCE) {
  if (!Number.isInteger(present) || !Number.isInteger(held) || present < 0 || held < 0 || present > held) {
    throw new RangeError('Invalid attendance counts');
  }
  if (held === 0) return { held, present, percent: 0, marks: 0 };
  const row = desc(scale, 'minPercent').find((r) => present * 100 >= r.minPercent * held);
  return { held, present, percent: Math.round((present * 10000) / held) / 100, marks: row ? row.marks : 0 };
}

function gradeFor(score, scale = DEFAULT_GRADING) {
  const row = desc(scale, 'min').find((r) => score >= r.min);
  return row ? { grade: row.grade, point: row.point } : { grade: 'F', point: 0 };
}

/**
 * input: { ct:[ct1..ct4 (null = not held)], present, held, partA, partB }
 * Returns every component plus total/300, score/100, grade and grade point.
 */
function computeResult(input, opts = {}) {
  const { ct, present, held, partA, partB } = input;
  if (partA === null || partA === undefined) throw new RangeError('Part A is missing');
  if (partB === null || partB === undefined) throw new RangeError('Part B is missing');
  const ctRes = bestCtSum(ct);
  if (ctRes.entered < CFG.CT_BEST) throw new RangeError(`At least ${CFG.CT_BEST} CT/Assignment marks are required`);
  const att = attendanceResult(present, held, opts.attendanceScale);
  const totalCents = ctRes.sumCents + cents(att.marks) + cents(partA) + cents(partB);
  if (totalCents > cents(CFG.TOTAL_MAX)) throw new RangeError('Total exceeds the maximum');
  const score = Math.round(totalCents / CFG.DIVISOR) / 100; // e.g. 249/300 -> 83.00
  const g = gradeFor(score, opts.gradingScale);
  return {
    ctBest3: ctRes.sumCents / 100,
    attendanceHeld: att.held, attendancePresent: att.present,
    attendancePercent: att.percent, attendanceMarks: att.marks,
    partA, partB,
    total: totalCents / 100, score, grade: g.grade, gradePoint: g.point
  };
}

/** GPA = sum(GP x credit) / sum(credit), excluding F courses (CSTU rule). */
function gpa(courses) {
  let num = 0, den = 0;
  for (const c of courses) {
    if (c.grade === 'F') continue;
    const cr = cents(c.credit);
    num += cents(c.point) * cr;
    den += cr;
  }
  return { gpa: den ? Math.round(num / den) / 100 : 0, creditsEarned: den / 100 };
}

module.exports = { bestCtSum, attendanceResult, gradeFor, computeResult, gpa, DEFAULT_GRADING, DEFAULT_ATTENDANCE };
