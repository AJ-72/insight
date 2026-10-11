/**
 * Google Sheet storage: the "Results" tab (one row per student) and the
 * "Questions" tab (one row per question, for reviewers).
 */

var RESULTS_TAB = 'Results';
var QUESTIONS_TAB = 'Questions';

var COL_ = (function () {
  var names = ['ID', 'Source file', 'Pages', 'Name', 'School', 'Class (as written)', 'Class (form)', 'Cycles']
    .concat(SKILLS.map(function (s) { return s.label; }))
    .concat(['Flags (need review)', 'Notes', 'Status', 'Approve', 'Submitted at', 'Processed at']);
  var map = { names: names };
  names.forEach(function (n, i) { map[n] = i + 1; }); // 1-based column numbers
  return map;
})();

var QUESTION_HEADERS_ = ['ID', 'Name', 'Skill', 'Question', 'Answer', 'Correct result', 'Teacher mark', 'Status', 'Reason'];

function ensureSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var results = ss.getSheetByName(RESULTS_TAB) || ss.insertSheet(RESULTS_TAB);
  if (results.getLastRow() === 0) {
    results.appendRow(COL_.names);
    results.setFrozenRows(1);
    results.setFrozenColumns(4);
    results.getRange(1, 1, 1, COL_.names.length).setFontWeight('bold');
  }
  var questions = ss.getSheetByName(QUESTIONS_TAB) || ss.insertSheet(QUESTIONS_TAB);
  if (questions.getLastRow() === 0) {
    questions.appendRow(QUESTION_HEADERS_);
    questions.setFrozenRows(1);
    questions.getRange(1, 1, 1, QUESTION_HEADERS_.length).setFontWeight('bold');
  }
  return { results: results, questions: questions };
}

function existingIds_(results) {
  var ids = {};
  var last = results.getLastRow();
  if (last < 2) return ids;
  results.getRange(2, COL_['ID'], last - 1, 1).getValues().forEach(function (r) { ids[r[0]] = true; });
  return ids;
}

/** Appends one student. `ev` is an evaluation, or null when reading failed. */
function appendStudent_(sheets, id, file, pages, ev, errorText) {
  var row = new Array(COL_.names.length).fill('');
  row[COL_['ID'] - 1] = id;
  row[COL_['Source file'] - 1] = '=HYPERLINK("' + file.getUrl() + '","' + file.getName().replace(/"/g, "'") + '")';
  row[COL_['Pages'] - 1] = "'" + pages;
  row[COL_['Status'] - 1] = 'PENDING';
  row[COL_['Processed at'] - 1] = new Date();

  if (ev) {
    row[COL_['Name'] - 1] = ev.header.name || '';
    row[COL_['School'] - 1] = ev.header.school || '';
    row[COL_['Class (as written)'] - 1] = ev.header.class_division || '';
    row[COL_['Class (form)'] - 1] = ev.classChoice || '';
    row[COL_['Cycles'] - 1] = ev.header.cycles_attended || '';
    SKILLS.forEach(function (s) { row[COL_[s.label] - 1] = ev.skills[s.key]; });
    row[COL_['Flags (need review)'] - 1] = ev.flags.join('\n');
    row[COL_['Notes'] - 1] = ev.notes.join('\n');

    var qRows = ev.questions.map(function (q) {
      var label = SKILLS.filter(function (s) { return s.key === q.skill; })[0].label;
      return [id, ev.header.name || '', label, q.question, q.answer, q.expected, q.teacherMark, q.status, q.reasons.join('; ')];
    });
    if (qRows.length) {
      sheets.questions.getRange(sheets.questions.getLastRow() + 1, 1, qRows.length, QUESTION_HEADERS_.length).setValues(qRows);
    }
  } else {
    SKILLS.forEach(function (s) { row[COL_[s.label] - 1] = CHECK; });
    row[COL_['Flags (need review)'] - 1] = 'reading failed: ' + errorText + '. Fill in this row from the paper.';
  }

  sheets.results.appendRow(row);
  var r = sheets.results.getLastRow();
  sheets.results.getRange(r, COL_[SKILLS[0].label], 1, SKILLS.length).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList([PASS, FAIL, CHECK], true).build());
  sheets.results.getRange(r, COL_['Approve']).insertCheckboxes();
}

/** Returns [{ rowNumber, values }] for rows that match `predicate(values)`. */
function findRows_(results, predicate) {
  var last = results.getLastRow();
  if (last < 2) return [];
  var data = results.getRange(2, 1, last - 1, COL_.names.length).getValues();
  var out = [];
  data.forEach(function (values, i) { if (predicate(values)) out.push({ rowNumber: i + 2, values: values }); });
  return out;
}

function cell_(values, name) { return values[COL_[name] - 1]; }

function setCell_(results, rowNumber, name, value) {
  results.getRange(rowNumber, COL_[name]).setValue(value);
}

/**
 * When all pages of a file are read, sets its PENDING rows to READY or REVIEW.
 * `batchFlag` (optional) is added to every row of the file, for example a page order problem.
 */
function finalizeFileRows_(results, fileId, batchFlag) {
  findRows_(results, function (v) {
    return String(cell_(v, 'ID')).indexOf(fileId + '#') === 0 && cell_(v, 'Status') === 'PENDING';
  }).forEach(function (r) {
    var flags = String(cell_(r.values, 'Flags (need review)') || '');
    if (batchFlag) {
      flags = (flags ? flags + '\n' : '') + batchFlag;
      setCell_(results, r.rowNumber, 'Flags (need review)', flags);
    }
    setCell_(results, r.rowNumber, 'Status', flags ? 'REVIEW' : 'READY');
  });
}
