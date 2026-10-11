// Runs the pure evaluation logic (Config.gs + Evaluate.gs) in Node.
// Usage: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const ctx = vm.createContext({});
  for (const f of ['Config.gs', 'Evaluate.gs']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8'), ctx, { filename: f });
  }
  return ctx;
}

const CLASS_CHOICES = ['6A', '6 B', '6C', '6 D', '6 E', '6F', '6 G', '6 H', '6 I', '6 J'];
const sample = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-razeen.json'), 'utf8'));

test('sample paper gives the same skill results as the teacher', () => {
  const g = load();
  const ev = g.evaluateStudent_(sample(), CLASS_CHOICES);
  assert.deepStrictEqual({ ...ev.skills }, {
    add1: 'PASS', add2nc: 'PASS', add2c: 'PASS', add3: 'PASS',
    sub1: 'PASS', sub2nb: 'FAIL', sub2b: 'FAIL', sub3: 'CHECK',
    mul1: 'PASS', mul21: 'FAIL', mul3: 'FAIL', div: 'PASS'
  });
  assert.strictEqual(ev.classChoice, '6 G');
  // 54 x 3 teacher error and the unclear 3-digit subtraction do not block the form.
  assert.strictEqual(ev.status, 'READY');
  assert.ok(ev.notes.some(n => n.includes('54 x 3') && n.includes('teacher marked wrong')));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ev.formValues)), {
    Addition: ['Single digit addition', 'Addition without carry', 'Addition with carry'],
    Subtraction: ['Single digit subtraction'],
    Multiplication: ['Single digit multiplication'],
    Division: ['Yes']
  });
});

test('blank answer fails the skill', () => {
  const g = load();
  const r = sample();
  r.questions.find(q => q.skill === 'add1').legibility = 'blank';
  const ev = g.evaluateStudent_(r, CLASS_CHOICES);
  assert.strictEqual(ev.skills.add1, 'FAIL');
});

test('teacher tick on a wrong answer makes the skill CHECK and sends the paper to review', () => {
  const g = load();
  const r = sample();
  const q = r.questions.find(q => q.skill === 'mul1');
  q.answer = '19'; // 3 x 6 read as 19, but teacher ticked it
  const ev = g.evaluateStudent_(r, CLASS_CHOICES);
  assert.strictEqual(ev.skills.mul1, 'CHECK');
  assert.strictEqual(ev.status, 'REVIEW');
});

test('unclear answer in a form skill sends the paper to review', () => {
  const g = load();
  const r = sample();
  r.questions.find(q => q.skill === 'div').legibility = 'unclear';
  const ev = g.evaluateStudent_(r, CLASS_CHOICES);
  assert.strictEqual(ev.skills.div, 'CHECK');
  assert.strictEqual(ev.status, 'REVIEW');
});

test('missing question makes the skill CHECK', () => {
  const g = load();
  const r = sample();
  r.questions = r.questions.filter(q => !(q.skill === 'add1' && q.a === 7));
  const ev = g.evaluateStudent_(r, CLASS_CHOICES);
  assert.strictEqual(ev.skills.add1, 'CHECK');
});

test('a decided wrong answer fails the skill even when another question is flagged', () => {
  const g = load();
  const r = sample();
  const qs = r.questions.filter(q => q.skill === 'sub2nb');
  qs[1].legibility = 'unclear';
  const ev = g.evaluateStudent_(r, CLASS_CHOICES);
  assert.strictEqual(ev.skills.sub2nb, 'FAIL');
});

test('all skills in a group fail gives None', () => {
  const g = load();
  const v = g.buildFormValues_({ add1: 'FAIL', add2nc: 'FAIL', add2c: 'FAIL', sub1: 'PASS', mul1: 'FAIL', mul21: 'FAIL', mul3: 'FAIL', div: 'FAIL' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(v)), {
    Addition: ['None'], Subtraction: ['Single digit subtraction'], Multiplication: ['None'], Division: ['No']
  });
});

test('class matching', () => {
  const g = load();
  assert.strictEqual(g.matchClassChoice_('VI G', CLASS_CHOICES), '6 G');
  assert.strictEqual(g.matchClassChoice_('6a', CLASS_CHOICES), '6A');
  assert.strictEqual(g.matchClassChoice_('VI-J', CLASS_CHOICES), '6 J');
  assert.strictEqual(g.matchClassChoice_('VII G', CLASS_CHOICES), null);
  assert.strictEqual(g.matchClassChoice_('', CLASS_CHOICES), null);
});

test('wrong page order sends the paper to review', () => {
  const g = load();
  const r = sample();
  r.back_page_ok = false;
  const ev = g.evaluateStudent_(r, CLASS_CHOICES);
  assert.strictEqual(ev.status, 'REVIEW');
  assert.ok(ev.flags.some(f => f.startsWith('page order')));
});

test('division with a remainder is flagged, not graded', () => {
  const g = load();
  const r = g.evaluateQuestion_({ a: 7, op: '/', b: 2, answer: '3', legibility: 'clear', teacher_mark: 'none' }, { op: '/' });
  assert.strictEqual(r.status, 'flag');
});
