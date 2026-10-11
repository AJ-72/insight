/**
 * Entry points: menu, trigger, and the main processing loop.
 *
 * Flow: PDF batches in the "To mark" folder -> split into page pairs ->
 * read each pair with Claude -> evaluate in code -> Results sheet ->
 * READY rows are submitted to the Google Form; REVIEW rows wait for a person.
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Marking')
    .addItem('Process new scans now', 'processInbox')
    .addItem('Submit approved rows', 'submitApproved')
    .addSeparator()
    .addItem('Start automatic processing (every 10 minutes)', 'installTrigger')
    .addItem('Stop automatic processing', 'removeTriggers')
    .addToUi();
}

/** Reads settings from Project Settings > Script properties. */
function getConfig_() {
  var p = PropertiesService.getScriptProperties();
  var cfg = {
    apiKey: p.getProperty('ANTHROPIC_API_KEY'),
    inboxId: p.getProperty('INBOX_FOLDER_ID'),
    doneId: p.getProperty('DONE_FOLDER_ID'),
    problemId: p.getProperty('PROBLEM_FOLDER_ID'),
    formId: p.getProperty('FORM_ID')
  };
  Object.keys(cfg).forEach(function (k) {
    if (!cfg[k]) throw new Error('Script property missing for "' + k + '". See docs/SETUP.md.');
  });
  return cfg;
}

function installTrigger() {
  removeTriggers();
  ScriptApp.newTrigger('processInbox').timeBased().everyMinutes(10).create();
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processInbox') ScriptApp.deleteTrigger(t);
  });
}

function submitApproved() {
  var sheets = ensureSheets_();
  var n = submitRows_(sheets.results);
  SpreadsheetApp.getActiveSpreadsheet().toast(n + ' row(s) submitted to the form.');
}

async function processInbox() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // another run is active
  try {
    var started = Date.now();
    var cfg = getConfig_();
    var sheets = ensureSheets_();
    var form = FormApp.openById(cfg.formId);
    var ctx = {
      cfg: cfg,
      sheets: sheets,
      started: started,
      ids: existingIds_(sheets.results),
      classChoices: classChoices_(form)
    };

    var files = DriveApp.getFolderById(cfg.inboxId).getFilesByType(MimeType.PDF);
    while (files.hasNext() && !outOfTime_(ctx)) {
      var finished = await processFile_(files.next(), ctx);
      if (!finished) break; // out of time or API busy: continue on the next run
    }
    submitRows_(sheets.results);
  } finally {
    lock.releaseLock();
  }
}

function outOfTime_(ctx) {
  return Date.now() - ctx.started > SETTINGS.maxRunMillis;
}

/** Processes one batch PDF. Returns true when the file is complete. */
async function processFile_(file, ctx) {
  var props = PropertiesService.getScriptProperties();
  var progressKey = 'progress_' + file.getId();
  var nextPair = parseInt(props.getProperty(progressKey) || '0', 10);

  var doc = await loadPdf_(file.getBlob());
  var pageCount = doc.getPageCount();
  if (pageCount === 0 || pageCount % 2 !== 0) {
    appendStudent_(ctx.sheets, file.getId() + '#batch', file, '1-' + pageCount, null,
                   'the file has ' + pageCount + ' pages; it must have 2 pages for each paper (front, back)');
    finalizeFileRows_(ctx.sheets.results, file.getId(), null);
    file.moveTo(DriveApp.getFolderById(ctx.cfg.problemId));
    props.deleteProperty(progressKey);
    return true;
  }

  var pairCount = pageCount / 2;
  while (nextPair < pairCount) {
    if (outOfTime_(ctx)) return false;

    var group = [];
    for (var p = nextPair; p < pairCount && group.length < SETTINGS.papersPerRequestGroup; p++) group.push(p);

    var requests = [];
    for (var i = 0; i < group.length; i++) {
      var b64 = await pdfPagesBase64_(doc, [group[i] * 2, group[i] * 2 + 1]);
      requests.push(buildReaderRequest_(b64, ctx.cfg.apiKey));
    }
    var responses = UrlFetchApp.fetchAll(requests);

    for (var j = 0; j < group.length; j++) {
      var pair = group[j];
      var parsed = parseReaderResponse_(responses[j]);
      if (!parsed.ok && parsed.retry) {
        props.setProperty(progressKey, String(pair));
        return false; // API busy; try this pair again on the next run
      }
      var id = file.getId() + '#' + (pair + 1);
      if (!ctx.ids[id]) {
        var pages = (pair * 2 + 1) + '-' + (pair * 2 + 2);
        var ev = parsed.ok ? evaluateStudent_(parsed.reading, ctx.classChoices) : null;
        appendStudent_(ctx.sheets, id, file, pages, ev, parsed.error);
        ctx.ids[id] = true;
      }
      props.setProperty(progressKey, String(pair + 1));
    }
    nextPair = group[group.length - 1] + 1;
  }

  // All pairs are read. If any pair had the wrong page order, a page was
  // probably skipped, so no result in this batch can be trusted.
  var orderProblem = findRows_(ctx.sheets.results, function (v) {
    return String(cell_(v, 'ID')).indexOf(file.getId() + '#') === 0 &&
           String(cell_(v, 'Flags (need review)')).indexOf('page order') !== -1;
  }).length > 0;
  finalizeFileRows_(ctx.sheets.results, file.getId(),
                    orderProblem ? 'batch page order problem: check every paper in this file' : null);
  file.moveTo(DriveApp.getFolderById(orderProblem ? ctx.cfg.problemId : ctx.cfg.doneId));
  props.deleteProperty(progressKey);
  return true;
}
