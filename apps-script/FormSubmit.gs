/**
 * Submits Results rows to the Google Form with FormApp.
 * The form values are always built from the sheet row, so a reviewer's
 * corrections in the sheet are what gets submitted.
 */

function formItems_(form) {
  var items = {};
  form.getItems().forEach(function (item) { items[item.getTitle().trim()] = item; });
  [FORM.nameItem, FORM.classItem].concat(FORM.groups).forEach(function (title) {
    if (!items[title]) throw new Error('Form has no question titled "' + title + '"');
  });
  return items;
}

function classChoices_(form) {
  return formItems_(form)[FORM.classItem].asMultipleChoiceItem().getChoices().map(function (c) { return c.getValue(); });
}

/** Returns a list of problems that stop this row from being submitted. */
function rowProblems_(values) {
  var problems = [];
  if (!String(cell_(values, 'Name')).trim()) problems.push('Name is empty');
  if (!String(cell_(values, 'Class (form)')).trim()) problems.push('Class (form) is empty');
  SKILLS.forEach(function (s) {
    var v = cell_(values, s.label);
    if (s.form && v !== PASS && v !== FAIL) problems.push(s.label + ' is ' + (v || 'empty'));
  });
  return problems;
}

function itemResponse_(item, choices) {
  switch (item.getType()) {
    case FormApp.ItemType.CHECKBOX: return item.asCheckboxItem().createResponse(choices);
    case FormApp.ItemType.MULTIPLE_CHOICE: return item.asMultipleChoiceItem().createResponse(choices[0]);
    case FormApp.ItemType.LIST: return item.asListItem().createResponse(choices[0]);
  }
  throw new Error('Unsupported form item type for "' + item.getTitle() + '"');
}

function submitRow_(form, items, values) {
  var skills = {};
  SKILLS.forEach(function (s) { skills[s.key] = cell_(values, s.label); });
  var groupValues = buildFormValues_(skills);

  var response = form.createResponse()
    .withItemResponse(items[FORM.nameItem].asTextItem().createResponse(String(cell_(values, 'Name')).trim()))
    .withItemResponse(items[FORM.classItem].asMultipleChoiceItem().createResponse(String(cell_(values, 'Class (form)'))));
  FORM.groups.forEach(function (g) {
    response = response.withItemResponse(itemResponse_(items[g], groupValues[g]));
  });
  response.submit();
}

/**
 * Submits rows with status READY, and rows with status REVIEW whose
 * Approve box is ticked. Returns the number submitted.
 */
function submitRows_(results) {
  var form = FormApp.openById(getConfig_().formId);
  var items = formItems_(form);
  var rows = findRows_(results, function (v) {
    var status = cell_(v, 'Status');
    return status === 'READY' || (status === 'REVIEW' && cell_(v, 'Approve') === true);
  });

  var count = 0;
  rows.forEach(function (r) {
    var problems = rowProblems_(r.values);
    if (problems.length) {
      setCell_(results, r.rowNumber, 'Status', 'REVIEW');
      setCell_(results, r.rowNumber, 'Approve', false);
      setCell_(results, r.rowNumber, 'Flags (need review)',
               String(cell_(r.values, 'Flags (need review)') || '') + '\nnot submitted: ' + problems.join('; '));
      return;
    }
    try {
      submitRow_(form, items, r.values);
      setCell_(results, r.rowNumber, 'Status', 'SUBMITTED');
      setCell_(results, r.rowNumber, 'Submitted at', new Date());
      count++;
    } catch (e) {
      setCell_(results, r.rowNumber, 'Status', 'REVIEW');
      setCell_(results, r.rowNumber, 'Approve', false);
      setCell_(results, r.rowNumber, 'Flags (need review)',
               String(cell_(r.values, 'Flags (need review)') || '') + '\nform submit failed: ' + e.message);
    }
  });
  return count;
}
