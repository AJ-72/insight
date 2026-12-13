// English in Action — Cloudflare Pages Function for every /api/* request.
// Bindings (set in the Cloudflare dashboard or wrangler.toml):
//   DB         → the D1 database "english-in-action"
//   ADMIN_PIN  → secret text: the PIN for the admin report (use 6 or more characters)

const STUDENT_MAX_FAILS = 5;
const ADMIN_MAX_FAILS = 10;
const LOCK_MINUTES = 15;
const SESSION_DAYS = 180;
const RESET_HOURS = 24;
const PBKDF2_ITERATIONS = 5000; // small on purpose: free-plan CPU limit. The lock-out protects the 4-digit PIN.
const MODES = new Set(["chapter", "practice", "revision", "mistakes", "diagnostic", "daily", "topic"]);
const DIFFS = new Set(["easy", "medium", "hard", "mixed"]);

export async function onRequest(context) {
  const { request, env, params } = context;
  const path = "/" + [].concat(params.path || []).join("/");
  const method = request.method.toUpperCase();
  try {
    if (!env.DB) return json({ error: "Database is not connected. Add the D1 binding named DB." }, 503);
    if (method === "GET" && path === "/health") return json({ ok: true, date: istDate() });
    if (method === "POST" && path === "/login") return await login(request, env);
    if (method === "POST" && path === "/logout") return await logout(request, env);
    if (method === "POST" && path === "/forgot-pin") return await forgotPin(request, env);
    if (method === "POST" && path === "/results") return await saveResult(request, env);
    if (method === "GET" && path === "/me/results") return await myResults(request, env);
    if (method === "GET" && path === "/admin/report") return await adminReport(request, env);
    if (method === "GET" && path === "/admin/export") return await adminExport(request, env);
    if (method === "POST" && path === "/admin/reset-pin") return await adminResetPin(request, env);
    return json({ error: "Not found" }, 404);
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
    return json({ error: "Server error. Please try again." }, 500);
  }
}

// ---------- helpers ----------
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}
function istDate(ms = Date.now()) {
  return new Date(ms + 330 * 60 * 1000).toISOString().slice(0, 10);
}
function cleanName(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}
async function body(request) {
  try { return await request.json(); } catch { return {}; }
}
function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return hex(a);
}
async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: PBKDF2_ITERATIONS }, key, 256);
  return hex(bits);
}
function safeEqual(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
async function lockState(env, key) {
  const row = await env.DB.prepare("SELECT failed, locked_until FROM lockouts WHERE key = ?").bind(key).first();
  return row || { failed: 0, locked_until: 0 };
}
async function registerFail(env, key, max) {
  const now = Date.now();
  const st = await lockState(env, key);
  const failed = (st.locked_until && st.locked_until < now ? 0 : st.failed) + 1;
  const lockedUntil = failed >= max ? now + LOCK_MINUTES * 60000 : 0;
  await env.DB.prepare(
    "INSERT INTO lockouts (key, failed, locked_until) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET failed = excluded.failed, locked_until = excluded.locked_until"
  ).bind(key, failed >= max ? 0 : failed, lockedUntil).run();
  return { failed, left: Math.max(0, max - failed), locked: lockedUntil > 0 };
}
async function clearFails(env, key) {
  await env.DB.prepare("DELETE FROM lockouts WHERE key = ?").bind(key).run();
}
async function studentFromToken(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || token.length > 100) return null;
  return await env.DB.prepare(
    "SELECT s.id, s.name, s.roll_no AS roll FROM sessions t JOIN students s ON s.id = t.student_id WHERE t.token = ? AND t.expires_at > ?"
  ).bind(token, Date.now()).first();
}
async function checkAdmin(request, env) {
  if (!env.ADMIN_PIN) return json({ error: "The admin PIN is not set up. Add the ADMIN_PIN secret in Cloudflare." }, 503);
  const key = "admin";
  const st = await lockState(env, key);
  if (st.locked_until > Date.now()) {
    return json({ error: `Too many wrong PINs. Try again after ${Math.ceil((st.locked_until - Date.now()) / 60000)} minutes.` }, 429);
  }
  const pin = request.headers.get("x-admin-pin") || "";
  if (!safeEqual(pin, env.ADMIN_PIN)) {
    const r = await registerFail(env, key, ADMIN_MAX_FAILS);
    return json({ error: r.locked ? `Too many wrong PINs. Locked for ${LOCK_MINUTES} minutes.` : "Wrong admin PIN." }, 401);
  }
  if (st.failed) await clearFails(env, key);
  return null;
}
function dateRange(url) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  let to = url.searchParams.get("to");
  let from = url.searchParams.get("from");
  if (!to || !re.test(to)) to = istDate();
  if (!from || !re.test(from)) from = istDate(Date.parse(to + "T00:00:00Z") - 13 * 86400000);
  if (from > to) [from, to] = [to, from];
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (days > 92) from = istDate(Date.parse(to + "T00:00:00Z") - 92 * 86400000);
  return { from, to };
}

// ---------- student endpoints ----------
// ---------- identity helpers ----------
function normaliseLogin(type, raw) {
  const v = String(raw || "").trim();
  if (type === "mobile") {
    let d = v.replace(/\D/g, "");
    if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
    else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
    if (!/^[6-9]\d{9}$/.test(d)) return { error: "Please enter a valid 10-digit Indian mobile number." };
    return { key: `m:${d}`, contact: d, label: "mobile number" };
  }
  if (type === "email") {
    const e = v.toLowerCase();
    if (e.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return { error: "Please enter a valid email address." };
    return { key: `e:${e}`, contact: e, label: "email" };
  }
  return { error: "Choose mobile number or email." };
}
function weakPin(pin) {
  if (/^(\d)\1{3}$/.test(pin)) return true;                       // 0000, 1111 …
  if ("0123456789".includes(pin) || "9876543210".includes(pin)) return true; // 1234, 4321 …
  return ["1212", "2580", "1004", "2000", "6969", "1122", "1313", "0852"].includes(pin);
}

async function login(request, env) {
  const b = await body(request);
  const mode = b.mode === "new" ? "new" : "returning";
  const id = normaliseLogin(b.type, b.id);
  if (id.error) return json({ error: id.error }, 400);
  const pin = String(b.pin || "");
  if (!/^\d{4}$/.test(pin)) return json({ error: "The PIN must be exactly 4 digits." }, 400);

  const lockKey = `student:${id.key}`;
  const st = await lockState(env, lockKey);
  if (st.locked_until > Date.now()) {
    return json({ error: `Too many wrong PINs. Try again after ${Math.ceil((st.locked_until - Date.now()) / 60000)} minutes, or use "Forgot your PIN?".` }, 429);
  }
  const findStudent = () => env.DB.prepare(
    "SELECT id, roll_no, name, pin_salt, pin_hash, pin_reset_until FROM students WHERE login_key = ?"
  ).bind(id.key).first();
  let student = await findStudent();
  let created = false, pinReset = false;

  if (mode === "new") {
    const name = cleanName(b.name);
    if (name.length < 2 || name.length > 60) return json({ error: "Please enter your full name (2 to 60 letters)." }, 400);
    if (student) return json({ error: `This ${id.label} is already registered. Choose "Returning student" and sign in with your PIN.` }, 409);
    if (weakPin(pin)) return json({ error: "This PIN is too easy to guess (for example 1234 or 0000). Please choose a different 4-digit PIN." }, 400);
    const salt = randomHex(16);
    const hash = await hashPin(pin, salt);
    // The next ID number is given in the same statement, so two new students never get the same number.
    const res = await env.DB.prepare(
      `INSERT INTO students (roll_no, name, login_type, login_key, contact, pin_salt, pin_hash, created_at)
       SELECT COALESCE(MAX(roll_no), 0) + 1, ?, ?, ?, ?, ?, ?, ? FROM students WHERE true
       ON CONFLICT(login_key) DO NOTHING`
    ).bind(name, b.type, id.key, id.contact, salt, hash, new Date().toISOString()).run();
    if (!(res.meta && res.meta.changes === 1)) {
      return json({ error: `This ${id.label} is already registered. Choose "Returning student" and sign in with your PIN.` }, 409);
    }
    student = await findStudent();
    created = true;
  } else {
    if (!student) return json({ error: `No student is registered with this ${id.label}. Check it, or choose "New student".` }, 404);
    if (student.pin_reset_until > Date.now()) {
      if (weakPin(pin)) return json({ error: "Your PIN reset is open. Please choose a new PIN that is not easy to guess (not 1234, 0000 …)." }, 400);
      const salt = randomHex(16);
      const hash = await hashPin(pin, salt);
      await env.DB.prepare("UPDATE students SET pin_salt = ?, pin_hash = ?, pin_reset_until = 0 WHERE id = ?")
        .bind(salt, hash, student.id).run();
      await clearFails(env, lockKey);
      await ensureRequests(env);
      await env.DB.prepare("DELETE FROM pin_requests WHERE login_key = ?").bind(id.key).run();
      pinReset = true;
    } else {
      const hash = await hashPin(pin, student.pin_salt);
      if (!safeEqual(hash, student.pin_hash)) {
        const r = await registerFail(env, lockKey, STUDENT_MAX_FAILS);
        return json({
          error: r.locked
            ? `Wrong PIN. This profile is locked for ${LOCK_MINUTES} minutes. If you forgot your PIN, use "Forgot your PIN?".`
            : `Wrong PIN. ${r.left} ${r.left === 1 ? "try" : "tries"} left. If you forgot your PIN, use "Forgot your PIN?".`,
        }, 401);
      }
      if (st.failed) await clearFails(env, lockKey);
    }
  }

  const token = randomHex(24);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO sessions (token, student_id, expires_at) VALUES (?, ?, ?)")
      .bind(token, student.id, Date.now() + SESSION_DAYS * 86400000),
  ]);
  return json({ token, created, pinReset, student: { id: student.id, name: student.name, roll: student.roll_no } });
}

async function logout(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
  return json({ ok: true });
}

function int(v, min, max) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

async function saveResult(request, env) {
  const student = await studentFromToken(request, env);
  if (!student) return json({ error: "Please sign in again." }, 401);
  const b = await body(request);
  const total = int(b.total, 1, 100);
  const correct = int(b.correct, 0, 100);
  const score = int(b.score, 0, 5000);
  const maxScore = int(b.maxScore, 1, 5000);
  const duration = int(b.durationSec, 0, 6 * 3600);
  if (total === null || correct === null || score === null || maxScore === null || duration === null || correct > total || score > maxScore) {
    return json({ error: "Invalid result." }, 400);
  }
  const mode = MODES.has(b.mode) ? b.mode : "practice";
  const chapter = /^(ch\d{2}|mixed)$/.test(b.chapter || "") ? b.chapter : "mixed";
  const difficulty = DIFFS.has(b.difficulty) ? b.difficulty : "mixed";
  let topics = null;
  if (b.topics && typeof b.topics === "object") {
    const t = {};
    for (const [k, v] of Object.entries(b.topics).slice(0, 40)) {
      if (/^[a-z-]{2,30}$/.test(k) && Array.isArray(v)) t[k] = [int(v[0], 0, 100) || 0, int(v[1], 0, 100) || 0];
    }
    topics = JSON.stringify(t);
  }
  const clientId = typeof b.clientId === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(b.clientId) ? b.clientId : randomHex(12);
  // Use the time the quiz finished (if sent and believable) so offline results keep their real day.
  let finishedMs = Date.now();
  const sent = Date.parse(b.finishedAt || "");
  if (Number.isFinite(sent) && sent <= Date.now() + 5 * 60000 && sent >= Date.now() - 7 * 86400000) finishedMs = sent;

  await env.DB.prepare(
    `INSERT INTO results (client_id, student_id, play_date, created_at, mode, chapter, difficulty, total, correct, score, max_score, accuracy, duration_sec, topics)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(student_id, client_id) DO NOTHING`
  ).bind(clientId, student.id, istDate(finishedMs), new Date(finishedMs).toISOString(), mode, chapter, difficulty,
    total, correct, score, maxScore, Math.round((correct / total) * 1000) / 10, duration, topics).run();
  return json({ ok: true, playDate: istDate(finishedMs) });
}

async function myResults(request, env) {
  const student = await studentFromToken(request, env);
  if (!student) return json({ error: "Please sign in again." }, 401);
  const { results } = await env.DB.prepare(
    `SELECT play_date AS date, created_at AS at, mode, chapter, difficulty, total, correct, score, max_score AS maxScore,
            accuracy, duration_sec AS durationSec
     FROM results WHERE student_id = ? ORDER BY created_at DESC LIMIT 1000`
  ).bind(student.id).all();
  return json({ student, today: istDate(), results });
}

// A student who forgot the PIN asks for a reset. The admin sees the request in the report.
async function ensureRequests(env) {
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS pin_requests (login_key TEXT PRIMARY KEY, requested_at INTEGER NOT NULL)").run();
}
async function forgotPin(request, env) {
  const b = await body(request);
  const id = normaliseLogin(b.type, b.id);
  if (id.error) return json({ error: id.error }, 400);
  await ensureRequests(env);
  const s = await env.DB.prepare("SELECT id FROM students WHERE login_key = ?").bind(id.key).first();
  if (s) {
    await env.DB.prepare("INSERT INTO pin_requests (login_key, requested_at) VALUES (?, ?) ON CONFLICT(login_key) DO UPDATE SET requested_at = excluded.requested_at")
      .bind(id.key, Date.now()).run();
  }
  return json({ ok: true, found: !!s, label: id.label });
}

// ---------- admin endpoints ----------
async function adminReport(request, env) {
  const bad = await checkAdmin(request, env);
  if (bad) return bad;
  const url = new URL(request.url);
  const { from, to } = dateRange(url);
  await ensureRequests(env);
  const students = (await env.DB.prepare(
    `SELECT s.id, s.roll_no AS roll, s.name, s.login_type AS loginType, s.contact, s.created_at AS createdAt,
            s.pin_reset_until AS pinResetUntil, p.requested_at AS resetRequestedAt
     FROM students s LEFT JOIN pin_requests p ON p.login_key = s.login_key ORDER BY s.roll_no`
  ).all()).results;
  const days = (await env.DB.prepare(
    `SELECT student_id AS studentId, play_date AS date, COUNT(*) AS quizzes, SUM(total) AS questions, SUM(correct) AS correct,
            SUM(score) AS score, SUM(max_score) AS maxScore, MAX(score) AS bestScore, SUM(duration_sec) AS seconds
     FROM results WHERE play_date BETWEEN ? AND ? GROUP BY student_id, play_date`
  ).bind(from, to).all()).results;
  return json({ from, to, today: istDate(), students, days });
}

async function adminExport(request, env) {
  const bad = await checkAdmin(request, env);
  if (bad) return bad;
  const url = new URL(request.url);
  const { from, to } = dateRange(url);
  const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
  const rows = (await env.DB.prepare(
    `SELECT r.play_date AS date, s.roll_no AS studentId, s.name, s.contact, r.created_at AS finishedAt, r.mode, r.chapter, r.difficulty,
            r.total, r.correct, r.accuracy, r.score, r.max_score AS maxScore, r.duration_sec AS durationSec, r.topics
     FROM results r JOIN students s ON s.id = r.student_id
     WHERE r.play_date BETWEEN ? AND ? ORDER BY r.play_date, s.roll_no, r.created_at`
  ).bind(from, to).all()).results;
  const filename = `english-in-action-results-${from}-to-${to}.${format}`;
  const disp = { "content-disposition": `attachment; filename="${filename}"` };
  if (format === "json") {
    return new Response(JSON.stringify({ from, to, results: rows.map((r) => ({ ...r, topics: r.topics ? JSON.parse(r.topics) : {} })) }, null, 1), {
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...disp },
    });
  }
  const cols = ["date", "studentId", "name", "contact", "finishedAt", "mode", "chapter", "difficulty", "total", "correct", "accuracy", "score", "maxScore", "durationSec"];
  const esc = (v) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheet formulas
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  return new Response("﻿" + csv + "\n", { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store", ...disp } });
}

async function adminResetPin(request, env) {
  const bad = await checkAdmin(request, env);
  if (bad) return bad;
  const b = await body(request);
  const id = int(b.studentId, 1, 1e9);
  const until = Date.now() + RESET_HOURS * 3600000;
  const res = await env.DB.prepare("UPDATE students SET pin_reset_until = ? WHERE id = ?").bind(until, id).run();
  if (!res.meta || res.meta.changes !== 1) return json({ error: "Student not found." }, 404);
  const s = await env.DB.prepare("SELECT name, login_key, roll_no FROM students WHERE id = ?").bind(id).first();
  await clearFails(env, `student:${s.login_key}`);
  await env.DB.prepare("DELETE FROM sessions WHERE student_id = ?").bind(id).run();
  await ensureRequests(env);
  await env.DB.prepare("DELETE FROM pin_requests WHERE login_key = ?").bind(s.login_key).run();
  return json({ ok: true, name: s.name, roll: s.roll_no, until });
}
