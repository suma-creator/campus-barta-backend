// CSTU ICT curriculum (session 2021-22 onward), semesters 1 to 6: [code, title, credit]
// Semester number: 1Y1S=1, 1Y2S=2, 2Y1S=3, 2Y2S=4, 3Y1S=5, 3Y2S=6.
// Codes follow the semester distribution tables (Data Communication = ICT 2105/2106).
const S = {
  1: [['ICT 1101', 'Structured Programming Language', 3], ['ICT 1102', 'Structured Programming Language Sessional', 1.5],
    ['EEE 1101', 'Introduction to Electrical Engineering', 3], ['EEE 1102', 'Introduction to Electrical Engineering Sessional', 0.75],
    ['PHY 1121', 'Physics', 3], ['PHY 1122', 'Physics Sessional', 0.75],
    ['MATH 1121', 'Differential and Integral Calculus', 3], ['STAT 1121', 'Statistics', 3], ['HSS 1121', 'English', 3]],
  2: [['ICT 1201', 'Data Structure', 3], ['ICT 1202', 'Data Structure Sessional', 1.5],
    ['ICT 1203', 'Object Oriented Programming', 3], ['ICT 1204', 'Object Oriented Programming Sessional', 1.5],
    ['ICT 1205', 'Discrete Mathematics', 3], ['CHEM 1221', 'Chemistry', 3], ['CHEM 1222', 'Chemistry Sessional', 0.75],
    ['MATH 1221', 'ODE, PDE and Vector Calculus', 3], ['HSS 1221', 'Bangladesh Studies', 3]],
  3: [['ICT 2101', 'Algorithm Design and Analysis', 3], ['ICT 2102', 'Algorithm Design and Analysis Sessional', 1.5],
    ['ICT 2103', 'Microprocessor and Assembly Language', 3], ['ICT 2104', 'Microprocessor and Assembly Language Sessional', 0.75],
    ['ICT 2105', 'Data Communication', 3], ['ICT 2106', 'Data Communication Sessional', 0.75],
    ['EEE 2101', 'Electronic Device & Circuit', 3], ['EEE 2102', 'Electronic Device & Circuit Sessional', 0.75],
    ['MATH 2121', 'Matrix and Coordinate Geometry', 3], ['HSS 2121', 'Sociology', 3]],
  4: [['ICT 2201', 'Database Management System', 3], ['ICT 2202', 'Database Management System Sessional', 1.5],
    ['ICT 2203', 'Digital Logic Design', 3], ['ICT 2204', 'Digital Logic Design Sessional', 0.75],
    ['ICT 2205', 'Operating System', 3], ['ICT 2206', 'Operating System Sessional', 0.75],
    ['ICT 2208', 'Numerical Analysis Sessional', 1.5], ['MATH 2221', 'Linear Algebra, Laplace Transformation and Fourier Analysis', 4],
    ['HSS 2221', 'Financial, Cost and Managerial Accounting', 3]],
  5: [['ICT 3101', 'Information System Analysis and Design', 3], ['ICT 3102', 'Information System Analysis and Design Sessional', 0.75],
    ['ICT 3103', 'Digital Signal Processing', 3], ['ICT 3104', 'Digital Signal Processing Sessional', 0.75],
    ['ICT 3105', 'Computer Network', 3], ['ICT 3106', 'Computer Network Sessional', 0.75],
    ['ICT 3108', 'Web Technology Sessional', 1.5], ['ICT 3109', 'Computer Architecture', 3], ['HSS 3121', 'Economics', 3]],
  6: [['ICT 3201', 'Software Engineering', 3], ['ICT 3202', 'Software Engineering Sessional', 1.5],
    ['ICT 3203', 'Computer Graphics and Animation', 3], ['ICT 3204', 'Computer Graphics and Animation Sessional', 0.75],
    ['ICT 3205', 'Theory of Computation', 3], ['ICT 3206', 'Mobile Application Development Project', 1.5],
    ['ICT 3207', 'Cyber Security', 3], ['ICT 3208', 'Cyber Security Sessional', 0.75],
    ['HSS 3221', 'Professional Ethics in ICT', 3]]
};
module.exports = Object.entries(S).flatMap(([sem, list]) => list.map(([code, title, credit]) => ({
  code, title, credit, semester_no: Number(sem), course_type: /Sessional|Project/.test(title) ? 'sessional' : 'theory'
})));
