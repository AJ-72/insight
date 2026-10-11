/**
 * Worksheet template, Google Form mapping, and run settings.
 *
 * The worksheet layout is fixed; only the numbers change. Each skill row on
 * the paper is listed here with the number of questions it holds. If the
 * worksheet changes, edit this file only.
 */

var SKILLS = [
  { key: 'add1',   label: 'Single digit addition',       op: '+', count: 3, form: { item: 'Addition',       choice: 'Single digit addition' } },
  { key: 'add2nc', label: '2 digit without carry',       op: '+', count: 3, form: { item: 'Addition',       choice: 'Addition without carry' } },
  { key: 'add2c',  label: '2 digit with carry',          op: '+', count: 4, form: { item: 'Addition',       choice: 'Addition with carry' } },
  { key: 'add3',   label: '3 digit addition',            op: '+', count: 2, form: null },
  { key: 'sub1',   label: 'Single digit subtraction',    op: '-', count: 3, form: { item: 'Subtraction',    choice: 'Single digit subtraction' } },
  { key: 'sub2nb', label: '2 digit without borrowing',   op: '-', count: 3, form: { item: 'Subtraction',    choice: 'Subtraction without borrowing' } },
  { key: 'sub2b',  label: '2 digit with borrowing',      op: '-', count: 4, form: { item: 'Subtraction',    choice: 'Subtraction with borrowing' } },
  { key: 'sub3',   label: '3 digit subtraction',         op: '-', count: 2, form: null },
  { key: 'mul1',   label: 'Single digit multiplication', op: 'x', count: 5, form: { item: 'Multiplication', choice: 'Single digit multiplication' } },
  { key: 'mul21',  label: '2 digit x 1 digit',           op: 'x', count: 3, form: { item: 'Multiplication', choice: '2 digit * 1 digit' } },
  { key: 'mul3',   label: '3 digit x 1/2 digit',         op: 'x', count: 2, form: { item: 'Multiplication', choice: '3 digit * 1/2 digit' } },
  { key: 'div',    label: 'Division',                    op: '/', count: 5, form: { item: 'Division',       yesNo: true } }
];

/** Exact titles and option labels used in the Google Form. */
var FORM = {
  nameItem: 'Name',
  classItem: 'Class & Division',
  noneChoice: 'None',
  yes: 'Yes',
  no: 'No',
  // Groups in the order they appear in the form.
  groups: ['Addition', 'Subtraction', 'Multiplication', 'Division']
};

var SETTINGS = {
  model: 'claude-haiku-5-5',
  effort: 'low',            // low | medium | high. Raise only if reading accuracy is poor.
  maxTokens: 8000,
  papersPerRequestGroup: 5, // requests sent in parallel with UrlFetchApp.fetchAll
  maxRunMillis: 4.5 * 60 * 1000, // stop before the 6-minute Apps Script limit
  // When true, a paper with any flag goes to review, even when the flag
  // cannot change a form value (for example a teacher mark error on a
  // question in a skill that already fails).
  reviewAllFlags: false,
  pdfLibUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js'
};

/** Skill statuses. */
var PASS = 'PASS';
var FAIL = 'FAIL';
var CHECK = 'CHECK';
