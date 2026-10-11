/**
 * Reads one student's two pages with the Claude API and returns JSON.
 * The model only transcribes; it does not grade.
 */

var MARK_ENUM_ = ['tick', 'cross', 'none', 'unclear'];

function readerSchema_() {
  var boxProps = {};
  SKILLS.forEach(function (s) { if (s.key !== 'div') boxProps[s.key] = { type: 'string', enum: MARK_ENUM_ }; });
  return {
    type: 'object',
    additionalProperties: false,
    required: ['front_page_ok', 'back_page_ok', 'header', 'questions', 'skill_boxes'],
    properties: {
      front_page_ok: { type: 'boolean' },
      back_page_ok: { type: 'boolean' },
      header: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'school', 'class_division', 'cycles_attended'],
        properties: {
          name: { type: 'string' },
          school: { type: 'string' },
          class_division: { type: 'string' },
          cycles_attended: { type: 'string' }
        }
      },
      questions: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['skill', 'a', 'op', 'b', 'answer', 'legibility', 'teacher_mark'],
          properties: {
            skill: { type: 'string', enum: SKILLS.map(function (s) { return s.key; }) },
            a: { type: 'integer' },
            op: { type: 'string', enum: ['+', '-', 'x', '/'] },
            b: { type: 'integer' },
            answer: { type: 'string' },
            legibility: { type: 'string', enum: ['clear', 'unclear', 'blank'] },
            teacher_mark: { type: 'string', enum: MARK_ENUM_ }
          }
        }
      },
      skill_boxes: {
        type: 'object',
        additionalProperties: false,
        required: Object.keys(boxProps),
        properties: boxProps
      }
    }
  };
}

function readerPrompt_() {
  var rows = SKILLS.map(function (s) {
    return '- ' + s.key + ': "' + s.label + '", ' + s.count + ' questions, operator ' + s.op;
  }).join('\n');
  return [
    'This PDF has two pages from one student\'s printed maths worksheet.',
    'Page 1 is the front: a header box (Name, School, Class & Division, No. of cycles attended),',
    'then Addition, Subtraction and Multiplication questions. Each skill row has a small checkbox',
    'on the right with the skill name. Page 2 is the back: Division questions.',
    '',
    'Transcribe exactly what is on the paper. Do not calculate or correct anything.',
    '',
    'Skill rows, in order (left column first, then right column, top to bottom inside each row):',
    rows,
    '',
    'For each question give:',
    '- skill: the row key above.',
    '- a, op, b: the printed numbers and operator ("x" for multiplication, "/" for division).',
    '- answer: the student\'s handwritten answer on the line, digits only. If a digit was overwritten,',
    '  give the final digit the student meant. Ignore rough work outside the answer line.',
    '- legibility: "clear" if you are sure of every digit, "unclear" if any digit is uncertain or',
    '  overwritten in a way you cannot resolve, "blank" if there is no answer.',
    '- teacher_mark: the tick or cross the teacher wrote next to that answer, "none" if there is',
    '  no mark, "unclear" if you cannot tell which answer a mark belongs to.',
    '',
    'skill_boxes: the mark in each front-page skill checkbox ("tick" if a tick is in or next to the',
    'box, "cross" if the box is crossed, "none" if empty).',
    'front_page_ok: true only if page 1 is the front page with the header box.',
    'back_page_ok: true only if page 2 is the Division page.',
    'Copy the header text as written. class_division is for example "VI G".'
  ].join('\n');
}

/** Builds the UrlFetchApp request for one student's two-page PDF (base64). */
function buildReaderRequest_(pdfBase64, apiKey) {
  var body = {
    model: SETTINGS.model,
    max_tokens: SETTINGS.maxTokens,
    output_config: {
      effort: SETTINGS.effort,
      format: { type: 'json_schema', schema: readerSchema_() }
    },
    messages: [{
      role: 'user',
      content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 } },
        { type: 'text', text: readerPrompt_() }
      ]
    }]
  };
  return {
    url: 'https://api.anthropic.com/v1/messages',
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  };
}

/**
 * Parses one HTTP response.
 * Returns { ok: true, reading } or { ok: false, retry: boolean, error }.
 */
function parseReaderResponse_(response) {
  var code = response.getResponseCode();
  var text = response.getContentText();
  if (code === 429 || code === 529 || code >= 500) return { ok: false, retry: true, error: 'HTTP ' + code };
  if (code !== 200) return { ok: false, retry: false, error: 'HTTP ' + code + ': ' + text.slice(0, 300) };

  var msg = JSON.parse(text);
  if (msg.stop_reason === 'refusal') return { ok: false, retry: false, error: 'model refused the request' };
  if (msg.stop_reason === 'max_tokens') return { ok: false, retry: false, error: 'output cut at max_tokens' };
  var block = (msg.content || []).filter(function (b) { return b.type === 'text'; })[0];
  if (!block) return { ok: false, retry: false, error: 'no text in response' };
  return { ok: true, reading: JSON.parse(block.text), usage: msg.usage };
}

// ---------------------------------------------------------------------------
// PDF splitting with pdf-lib (pure JavaScript, loaded once per run).

// pdf-lib calls setTimeout, which Apps Script does not have.
function setTimeout(fn, ms) {
  if (ms) Utilities.sleep(ms);
  fn();
  return 0;
}

function loadPdfLib_() {
  if (typeof PDFLib !== 'undefined') return;
  var code = UrlFetchApp.fetch(SETTINGS.pdfLibUrl).getContentText();
  (0, eval)(code); // indirect eval: defines the global PDFLib
}

/** Loads a PDF blob as a pdf-lib document. */
async function loadPdf_(blob) {
  loadPdfLib_();
  return PDFLib.PDFDocument.load(new Uint8Array(blob.getBytes()), { ignoreEncryption: true });
}

/** Returns base64 of a new PDF holding the given 0-based pages. */
async function pdfPagesBase64_(srcDoc, pageIndexes) {
  var out = await PDFLib.PDFDocument.create();
  var pages = await out.copyPages(srcDoc, pageIndexes);
  pages.forEach(function (p) { out.addPage(p); });
  var bytes = await out.save();
  return Utilities.base64Encode(Array.from(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)));
}
