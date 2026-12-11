// Validates the question banks. Run from the english-in-action folder:  node scripts/validate.mjs
// Exits with code 1 if there is an error. Warnings do not fail the check.
import { readFileSync } from "node:fs";

const base = new URL("../public/data/", import.meta.url);
const meta = JSON.parse(readFileSync(new URL("chapters.json", base), "utf8"));
const TYPES = Object.keys(meta.types);
const DIFFS = ["easy", "medium", "hard"];
const MIN_PER_CHAPTER = 50;
let errors = 0, warnings = 0;
const err = (m) => { errors++; console.error("ERROR  " + m); };
const warn = (m) => { warnings++; console.warn("WARN   " + m); };

const allIds = new Set();
const allPrompts = new Map();
let total = 0;

for (const ch of meta.chapters.filter((c) => c.status === "ready")) {
  const data = JSON.parse(readFileSync(new URL(ch.file.replace(/^data\//, ""), base), "utf8"));
  const qs = data.questions;
  total += qs.length;
  if (qs.length < MIN_PER_CHAPTER) err(`${ch.id}: only ${qs.length} questions (minimum ${MIN_PER_CHAPTER})`);
  if (ch.questionCount !== qs.length) err(`${ch.id}: chapters.json says ${ch.questionCount}, file has ${qs.length}`);
  if (!ch.lesson || ch.lesson.length < 3) warn(`${ch.id}: lesson has fewer than 3 cards`);

  const byDiff = Object.fromEntries(DIFFS.map((d) => [d, 0]));
  const byType = Object.fromEntries(TYPES.map((t) => [t, 0]));

  for (const q of qs) {
    const where = `${ch.id}/${q.id}`;
    if (allIds.has(q.id)) err(`${where}: duplicate id`);
    allIds.add(q.id);
    if (q.chapter !== ch.id) err(`${where}: wrong chapter field`);
    if (!DIFFS.includes(q.difficulty)) err(`${where}: bad difficulty ${q.difficulty}`);
    else byDiff[q.difficulty]++;
    if (!TYPES.includes(q.type)) err(`${where}: bad type ${q.type}`);
    else byType[q.type]++;
    if (!meta.topics[q.topic]) err(`${where}: unknown topic ${q.topic}`);
    if (!Array.isArray(q.options) || q.options.length !== 4) err(`${where}: needs exactly 4 options`);
    else {
      const set = new Set(q.options.map((o) => o.trim().toLowerCase()));
      if (set.size !== 4) err(`${where}: options are not unique`);
      if (q.options.some((o) => !o || !o.trim())) err(`${where}: empty option`);
    }
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) err(`${where}: answer index out of range`);
    if (!q.explanation || q.explanation.length < 20) err(`${where}: explanation missing or too short`);
    if (!q.example) err(`${where}: example missing`);
    if (q.type === "fill_blank" || q.type === "choose_tense") {
      if (!/_{3}/.test(q.prompt)) err(`${where}: fill-in prompt has no ___ blank`);
    }
    if (q.type === "find_error") {
      if (q.shuffle !== false) err(`${where}: find_error must not shuffle`);
      if (!q.full) err(`${where}: find_error needs the corrected sentence in "full"`);
    }
    if (q.type === "arrange_words") {
      const m = q.prompt.match(/:\s*(.+)$/);
      if (!m) err(`${where}: arrange prompt needs 'Arrange the words: a / b / c'`);
      else {
        const norm = (s) => s.toLowerCase().replace(/[.?!,]/g, "").split(/\s+/).filter(Boolean).sort().join(" ");
        const words = norm(m[1].split("/").join(" "));
        q.options.forEach((o, i) => {
          if (norm(o) !== words) err(`${where}: option ${i + 1} does not use exactly the given words: "${o}"`);
        });
      }
    }
    if (q.type === "complete_conversation" && !q.context) err(`${where}: conversation needs context`);
    const key = (q.prompt + "|" + (q.context || []).join("|") + "|" + [...q.options].sort().join("|")).toLowerCase();
    if (allPrompts.has(key)) err(`${where}: same question as ${allPrompts.get(key)}`);
    allPrompts.set(key, where);
  }
  for (const t of TYPES) if (!byType[t]) err(`${ch.id}: no questions of type ${t}`);
  if (byDiff.easy < 15 || byDiff.medium < 15 || byDiff.hard < 8) warn(`${ch.id}: difficulty mix is ${JSON.stringify(byDiff)}`);
  console.log(`${ch.id}  ${qs.length} questions  ${JSON.stringify(byDiff)}  types ${JSON.stringify(byType)}`);
}
console.log(`\nTotal: ${total} questions. ${errors} errors, ${warnings} warnings.`);
process.exit(errors ? 1 : 0);
