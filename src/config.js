// Marks distribution per course (total 300). Changing these changes the whole system.
module.exports = Object.freeze({
  CT_FIELDS: ['ct1', 'ct2', 'ct3', 'ct4'],
  CT_BEST: 3,            // best 3 of the CT/Assignment slots
  CT_MAX: 20,            // each slot is out of 20, so best 3 = 60
  ATTENDANCE_MAX: 30,
  PART_A_MAX: 105,
  PART_B_MAX: 105,
  TOTAL_MAX: 300,
  DIVISOR: 3,            // total / 3 = score out of 100
  GOOD_STANDING_MIN: 2.2 // term GPA or CGPA below this triggers a warning
});
