/**
 * Pure evaluation logic. No Apps Script services are used here, so the
 * tests in tests/ can run this file in Node.
 *
 * Input is the JSON that the reader (Reader.gs) returns for one student.
 * The arithmetic is done in code, never by the model.
 */

function computeResult_(a, op, b) {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case 'x': return a * b;
    case '/': return (b !== 0 && a % b === 0) ? a / b : null;
  }
  return null;
}

function parseAnswer_(text) {
  var cleaned = String(text == null ? '' : text).replace(/[\s,]/g, '');
  return /^-?\d+$/.test(cleaned) ? parseInt(cleaned, 10) : null;
}

/**
 * Evaluates one question.
 * Returns { status: 'correct'|'wrong'|'blank'|'flag', expected, reasons[] }.
 * A flag means a person must decide; a flagged question never decides a skill.
 */
function evaluateQuestion_(q, skill) {
  var reasons = [];
  var expected = null;

  if (q.op !== skill.op) reasons.push('operator read as "' + q.op + '"');
  if (typeof q.a !== 'number' || typeof q.b !== 'number') {
    reasons.push('printed numbers not read');
  } else {
    expected = computeResult_(q.a, skill.op, q.b);
    if (expected === null) reasons.push('printed numbers give no whole-number result');
  }

  if (q.legibility === 'blank') {
    // A blank answer is wrong, whatever the teacher marked.
    return { status: 'blank', expected: expected, reasons: reasons };
  }

  var answer = parseAnswer_(q.answer);
  if (q.legibility === 'unclear') reasons.push('answer is unclear');
  if (answer === null) reasons.push('answer "' + q.answer + '" is not a number');

  var correct = null;
  if (expected !== null && answer !== null) correct = (answer === expected);

  if (correct === true && q.teacher_mark === 'cross') reasons.push('teacher marked wrong, but answer is correct');
  if (correct === false && q.teacher_mark === 'tick') reasons.push('teacher marked correct, but answer is wrong');

  if (reasons.length || correct === null) return { status: 'flag', expected: expected, reasons: reasons };
  return { status: correct ? 'correct' : 'wrong', expected: expected, reasons: reasons };
}

/**
 * Skill rule: all correct -> PASS. Any decided wrong or blank -> FAIL.
 * Otherwise, any flag or a missing question -> CHECK.
 */
function skillStatus_(results, expectedCount) {
  var hasFlag = results.length !== expectedCount;
  for (var i = 0; i < results.length; i++) {
    if (results[i].status === 'wrong' || results[i].status === 'blank') return FAIL;
    if (results[i].status === 'flag') hasFlag = true;
  }
  return hasFlag ? CHECK : PASS;
}

var ROMAN_ = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };

/** Maps a handwritten class such as "VI G" or "6g" to a form choice such as "6 G". */
function matchClassChoice_(raw, choices) {
  var m = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, ' ').trim().match(/^([0-9]+|[IVX]+)\s*([A-Z])$/);
  if (!m) return null;
  var grade = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : ROMAN_[m[1]];
  if (!grade) return null;
  var key = grade + m[2];
  for (var i = 0; i < choices.length; i++) {
    if (choices[i].toUpperCase().replace(/\s+/g, '') === key) return choices[i];
  }
  return null;
}

/** Builds the form answers: group title -> array of choices (or "Yes"/"No"). */
function buildFormValues_(skillStatuses) {
  var values = {};
  FORM.groups.forEach(function (g) { values[g] = []; });
  SKILLS.forEach(function (s) {
    if (!s.form) return;
    var status = skillStatuses[s.key];
    if (s.form.yesNo) {
      values[s.form.item] = [status === PASS ? FORM.yes : FORM.no];
    } else if (status === PASS) {
      values[s.form.item].push(s.form.choice);
    }
  });
  FORM.groups.forEach(function (g) {
    if (!values[g].length) values[g] = [FORM.noneChoice];
  });
  return values;
}

/**
 * Evaluates one student.
 * @param {Object} reading  JSON from the reader.
 * @param {string[]} classChoices  Options of the "Class & Division" item.
 * @return {Object} evaluation with skills, flags, form values and status.
 */
function evaluateStudent_(reading, classChoices) {
  var flags = [];       // notes that make the paper need review
  var notes = [];       // notes recorded but not blocking
  var questionRows = [];
  var skills = {};

  if (!reading.front_page_ok || !reading.back_page_ok) {
    flags.push('page order: front_page_ok=' + reading.front_page_ok + ', back_page_ok=' + reading.back_page_ok);
  }

  var byKey = {};
  (reading.questions || []).forEach(function (q) {
    (byKey[q.skill] = byKey[q.skill] || []).push(q);
  });

  SKILLS.forEach(function (skill) {
    var qs = byKey[skill.key] || [];
    var rows = qs.map(function (q) {
      var r = evaluateQuestion_(q, skill);
      return { skill: skill.key, question: q.a + ' ' + skill.op + ' ' + q.b, answer: q.answer,
               expected: r.expected, teacherMark: q.teacher_mark, status: r.status, reasons: r.reasons };
    });
    questionRows = questionRows.concat(rows);
    var results = rows;
    var status = skillStatus_(results, skill.count);
    skills[skill.key] = status;

    var problems = [];
    if (qs.length !== skill.count) problems.push(qs.length + ' of ' + skill.count + ' questions found');
    rows.forEach(function (r) {
      if (r.status === 'flag') problems.push(r.question + ': ' + r.reasons.join('; '));
    });
    if (problems.length) {
      var line = skill.label + ' -> ' + problems.join(' | ');
      // A flag blocks only when it leaves the skill undecided and the skill goes to the form.
      if (status === CHECK && skill.form) flags.push(line); else notes.push(line);
    }

    var box = (reading.skill_boxes || {})[skill.key];
    if ((box === 'tick' && status === FAIL) || (box === 'cross' && status === PASS)) {
      notes.push(skill.label + ' -> teacher box is ' + box + ', system result is ' + status);
    }
  });

  var header = reading.header || {};
  var classChoice = matchClassChoice_(header.class_division, classChoices || []);
  if (!String(header.name || '').trim()) flags.push('name not read');
  if (!classChoice) flags.push('class "' + header.class_division + '" does not match a form option');

  if (SETTINGS.reviewAllFlags && notes.length) flags = flags.concat(notes.splice(0));

  return {
    header: header,
    classChoice: classChoice,
    skills: skills,
    questions: questionRows,
    flags: flags,
    notes: notes,
    formValues: buildFormValues_(skills),
    status: flags.length ? 'REVIEW' : 'READY'
  };
}
