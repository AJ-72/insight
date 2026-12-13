// English in Action — game front end (no framework, no build step).
// Questions live in /data/*.json. Results go to /api/results (Cloudflare D1).
// Progress, mistakes and badges are also kept in localStorage for each student.

const COUNTS = [
  { n: 10, label: "Quick Practice" },
  { n: 15, label: "Short Practice" },
  { n: 20, label: "Regular Practice" },
  { n: 30, label: "Extended Practice" },
  { n: 40, label: "Intensive Practice" },
  { n: 50, label: "Complete Chapter Challenge" },
];
const DIFFICULTIES = [
  { id: "mixed", label: "Mixed", note: "Easy → Medium → Hard" },
  { id: "easy", label: "Easy", note: "Foundation" },
  { id: "medium", label: "Medium", note: "Application" },
  { id: "hard", label: "Hard", note: "Fluency" },
];
const UNLOCK_MIN_QUESTIONS = 10;
const UNLOCK_MIN_ACCURACY = 60;
const DIAGNOSTIC_SIZE = 15;
const DAILY_SIZE = 10;
const KEYS = ["A", "B", "C", "D"];

const app = document.getElementById("app");
const state = {
  meta: null,
  banks: {},          // chapterId -> questions[]
  session: null,      // { token, student }
  profile: null,
  quiz: null,
  setup: null,
  serverDays: null,   // { date: {quizzes, bestScore} } from server
  online: true,
};

// ---------------- utilities ----------------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
function shuffle(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function istDate(ms = Date.now()) { return new Date(ms + 330 * 60000).toISOString().slice(0, 10); }
function addDays(dateStr, n) { return istDate(Date.parse(dateStr + "T12:00:00+05:30") + n * 86400000); }
function fmtTime(sec) { const m = Math.floor(sec / 60), s = sec % 60; return `${m}:${String(s).padStart(2, "0")}`; }
function pct(c, n) { return n ? Math.round((c / n) * 100) : 0; }
function uid() { return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12)); }
function toast(msg, ms = 2600) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function topicName(id) { return state.meta?.topics?.[id] || id; }
function chapterById(id) { return state.meta.chapters.find((c) => c.id === id); }
function readyChapters() { return state.meta.chapters.filter((c) => c.status === "ready"); }

const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } },
  del(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

// ---------------- profile ----------------
function emptyProfile() {
  return {
    v: 1,
    stats: { attempted: 0, correct: 0, quizzes: 0, bestScore: 0, bestScoreOf: 0 },
    topics: {},        // topic -> [correct, total]
    chapters: {},      // chapterId -> { plays, best, bestAcc, completed, challenge }
    mistakes: {},      // qid -> { qid, chapter, topic, chosen, count, last, fixed }
    seen: {},          // qid -> last seen time (to vary questions across sessions)
    badges: {},        // id -> date
    days: [],          // IST dates with at least one finished quiz
    daily: {},         // date -> true (daily challenge done)
    diagnostic: null,  // { date, weak: [topic], score }
    inProgress: null,
    outbox: [],
  };
}
function profileKey() { return `eia.profile.${state.session.student.id}`; }
function loadProfile() { state.profile = Object.assign(emptyProfile(), store.get(profileKey(), {})); }
function saveProfile() { store.set(profileKey(), state.profile); }

// ---------------- API ----------------
async function api(path, opts = {}) {
  const headers = { "content-type": "application/json", ...(opts.headers || {}) };
  if (state.session?.token) headers.authorization = `Bearer ${state.session.token}`;
  const res = await fetch(`/api${path}`, { ...opts, headers });
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const e = new Error(data.error || `Request failed (${res.status})`);
    e.status = res.status;
    throw e;
  }
  return data;
}
async function flushOutbox() {
  const p = state.profile;
  if (!p || !p.outbox.length) return;
  if (state.flushing) return;
  state.flushing = true;
  const queue = [...p.outbox];
  const sent = new Set();
  try {
    for (const r of queue) {
      try { await api("/results", { method: "POST", body: JSON.stringify(r) }); sent.add(r.clientId); }
      catch (e) {
        if (e.status === 400) { sent.add(r.clientId); continue; } // invalid: drop it
        break; // offline or signed out: keep the rest for later
      }
    }
  } finally {
    // Keep anything not sent, including results added while we were sending.
    p.outbox = p.outbox.filter((r) => !sent.has(r.clientId));
    saveProfile();
    state.flushing = false;
  }
}
async function loadServerHistory() {
  try {
    const data = await api("/me/results");
    const days = {};
    for (const r of data.results) {
      const d = (days[r.date] ||= { quizzes: 0, bestScore: 0, questions: 0, correct: 0 });
      d.quizzes++; d.questions += r.total; d.correct += r.correct;
      d.bestScore = Math.max(d.bestScore, r.score);
    }
    state.serverDays = days;
    const p = state.profile;
    p.days = [...new Set([...p.days, ...Object.keys(days)])].sort();
    saveProfile();
    state.online = true;
  } catch (e) {
    if (e.status === 401) { signOut(true); return; }
    state.online = false;
  }
}

// ---------------- data ----------------
async function loadMeta() {
  const res = await fetch("data/chapters.json", { cache: "no-cache" });
  state.meta = await res.json();
}
async function loadBank(chId) {
  if (state.banks[chId]) return state.banks[chId];
  const ch = chapterById(chId);
  const res = await fetch(ch.file, { cache: "no-cache" });
  const data = await res.json();
  state.banks[chId] = data.questions;
  return data.questions;
}
async function loadAllBanks() {
  await Promise.all(readyChapters().map((c) => loadBank(c.id)));
  return readyChapters().flatMap((c) => state.banks[c.id]);
}

// ---------------- streak, level, unlock ----------------
function streakInfo() {
  const days = new Set(state.profile.days);
  const today = istDate();
  let cur = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(cur)) { n++; cur = addDays(cur, -1); }
  return { count: n, today: days.has(today) };
}
function levelInfo() {
  const s = state.profile.stats;
  const acc = pct(s.correct, s.attempted);
  if (s.attempted < 30 || acc < 60) return { name: "Foundation", icon: "🌱" };
  if (acc < 80) return { name: "Application", icon: "🌿" };
  return { name: "Fluency", icon: "🌳" };
}
function isUnlocked(ch) {
  if (ch.status !== "ready") return false;
  if (ch.number === 1) return true;
  const prev = state.meta.chapters.find((c) => c.number === ch.number - 1);
  return !!state.profile.chapters[prev?.id]?.completed;
}
function weakTopics(minTotal = 3) {
  return Object.entries(state.profile.topics)
    .filter(([, [c, n]]) => n >= minTotal && pct(c, n) < 70)
    .sort((a, b) => pct(a[1][0], a[1][1]) - pct(b[1][0], b[1][1]))
    .map(([t]) => t);
}
function openMistakes() { return Object.values(state.profile.mistakes).filter((m) => !m.fixed); }

const BADGES = {
  "first-quiz": { icon: "🎯", name: "First quiz" },
  "perfect": { icon: "💯", name: "Perfect score" },
  "streak-3": { icon: "🔥", name: "3-day streak" },
  "streak-7": { icon: "⚡", name: "7-day streak" },
  "diagnostic": { icon: "🧭", name: "Diagnostic done" },
  "comeback": { icon: "🔁", name: "Fixed 10 mistakes" },
};
function badgeMeta(id) {
  if (BADGES[id]) return BADGES[id];
  const m = id.match(/^(chapter|challenge)-(ch\d{2})$/);
  if (m) {
    const ch = chapterById(m[2]);
    return m[1] === "chapter"
      ? { icon: ch?.icon || "🏅", name: `Chapter ${ch?.number} complete` }
      : { icon: "🏆", name: `Chapter ${ch?.number} challenge` };
  }
  return { icon: "🏅", name: id };
}
function award(id, list) {
  if (!state.profile.badges[id]) { state.profile.badges[id] = istDate(); list.push(id); }
}

// ---------------- speech ----------------
let voice = null;
function pickVoice() {
  if (!("speechSynthesis" in window)) return;
  const vs = speechSynthesis.getVoices();
  voice = vs.find((v) => v.lang === "en-IN") || vs.find((v) => v.lang === "en-GB") || vs.find((v) => v.lang?.startsWith("en")) || null;
}
if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text) {
  if (!("speechSynthesis" in window)) { toast("Your browser cannot read text aloud."); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  if (voice) u.voice = voice;
  u.lang = voice?.lang || "en-IN";
  u.rate = 0.92;
  speechSynthesis.speak(u);
}
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
function listen(target, onDone) {
  if (!Recognition) { onDone({ error: "Speech practice is not available in this browser. Try Chrome on Android or a computer." }); return; }
  const rec = new Recognition();
  rec.lang = "en-IN"; rec.interimResults = false; rec.maxAlternatives = 3;
  let done = false;
  rec.onresult = (ev) => {
    done = true;
    const alts = [...ev.results[0]].map((a) => a.transcript);
    const norm = (s) => s.toLowerCase().replace(/[^a-z0-9' ]/g, " ").replace(/\s+/g, " ").trim().split(" ");
    const want = norm(target);
    let best = { score: 0, heard: alts[0] };
    for (const heard of alts) {
      const got = norm(heard);
      const bag = [...got];
      let hit = 0;
      for (const w of want) { const i = bag.indexOf(w); if (i >= 0) { hit++; bag.splice(i, 1); } }
      const score = hit / Math.max(want.length, got.length);
      if (score > best.score) best = { score, heard };
    }
    onDone(best);
  };
  rec.onerror = (ev) => { if (!done) { done = true; onDone({ error: ev.error === "not-allowed" ? "Please allow the microphone to practise speaking." : "I could not hear you. Please try again." }); } };
  rec.onend = () => { if (!done) { done = true; onDone({ error: "I could not hear you. Please try again." }); } };
  rec.start();
}

// ---------------- navigation ----------------
const NAV = [
  { id: "home", icon: "🏠", label: "Home" },
  { id: "chapters", icon: "📘", label: "Chapters" },
  { id: "practice", icon: "🎲", label: "Practice" },
  { id: "notebook", icon: "📒", label: "Notebook" },
];
function renderNav(active) {
  const html = state.session
    ? NAV.map((n) => `<button data-nav="${n.id}" class="${n.id === active ? "active" : ""}"><span class="ico">${n.icon}</span><span>${n.label}</span></button>`).join("")
    : "";
  $("#topnav").innerHTML = html.replace(/<span class="ico">.*?<\/span>/g, "");
  $("#bottomnav").innerHTML = html;
  $("#bottomnav").classList.toggle("hidden", !state.session);
  $$("[data-nav]").forEach((b) => b.addEventListener("click", () => go(b.dataset.nav)));
  const chip = $("#streakChip");
  if (state.session && state.profile) {
    const s = streakInfo();
    chip.textContent = `🔥 ${s.count}`;
    chip.title = s.count === 1 ? "1 day in a row" : `${s.count} days in a row`;
    chip.classList.remove("hidden");
  } else chip.classList.add("hidden");
}
function go(view, arg) {
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  window.scrollTo(0, 0);
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  const views = { home: viewHome, chapters: viewChapters, chapter: viewChapter, lesson: viewLesson, quiz: viewQuiz, results: viewResults, practice: viewPractice, notebook: viewNotebook };
  if (!state.session) return viewWelcome();
  (views[view] || viewHome)(arg);
}
function setView(html, nav) {
  app.innerHTML = `<div class="view">${html}</div>`;
  renderNav(nav);
}

// ---------------- welcome / sign in ----------------
function viewWelcome() {
  setView(`
  <div class="welcome-grid">
    <section class="hero">
      <h1>Speak English with confidence.</h1>
      <p>Learn grammar through real college situations: talking to teachers, explaining homework, chatting with friends and more.</p>
      <div class="tags"><span>15 real-life chapters</span><span>750+ questions</span><span>Grammar explained</span><span>Hear and say it</span></div>
    </section>
    <section class="card">
      <h2>Start practising</h2>
      <div class="tabs" role="tablist" style="margin-top:8px">
        <button type="button" data-mode="returning" class="active">Returning student</button>
        <button type="button" data-mode="new">New student</button>
      </div>
      <p class="muted small" id="modeNote"></p>
      <form id="loginForm" autocomplete="on">
        <label class="field" id="nameField"><span>Full name</span><input name="name" maxlength="60" autocomplete="name" placeholder="e.g. Anjali Nair"></label>
        <div class="field"><span>Sign in with</span>
          <div class="tabs" style="margin:0">
            <button type="button" data-type="mobile" class="active">📱 Mobile number</button>
            <button type="button" data-type="email">✉️ Email</button>
          </div>
        </div>
        <label class="field"><span id="idLabel">Mobile number</span><input name="id" required autocomplete="tel" inputmode="tel" placeholder="10-digit mobile number"></label>
        <label class="field"><span id="pinLabel">4-digit PIN</span><input name="pin" class="pin-input" required inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="current-password" placeholder="••••"></label>
        <div id="loginMsg"></div>
        <button class="btn block" type="submit" id="loginBtn">Sign in</button>
      </form>
      <p style="text-align:center;margin:14px 0 0"><a href="#" id="forgotLink">Forgot your PIN?</a></p>
      <div id="forgotBox" class="hidden" style="margin-top:12px">
        <div class="alert info">
          <b>Forgot your PIN?</b><br>
          1. Type the mobile number or email that you registered with, and click <b>Request PIN reset</b>.<br>
          2. Your teacher sees the request and resets your PIN.<br>
          3. Then choose <b>Returning student</b> and sign in with a <b>new</b> 4-digit PIN. Your ID and results stay.
        </div>
        <form id="forgotForm" style="margin-top:10px">
          <label class="field"><span>Registered mobile number or email</span><input name="id" required maxlength="100" placeholder="Mobile number or email"></label>
          <div id="forgotMsg"></div>
          <button class="btn secondary block" type="submit" id="forgotBtn">Request PIN reset</button>
        </form>
      </div>
    </section>
  </div>
  <section class="section-title"><h2>How it works</h2></section>
  <div class="grid grid-2 stack-sm">
    <div class="card feature"><div class="fi">📖</div><div><h3>Learn the rule</h3><p class="muted small">Each chapter starts with a short grammar lesson and examples.</p></div></div>
    <div class="card feature"><div class="fi">🎯</div><div><h3>Choose your practice</h3><p class="muted small">Pick 10 to 50 questions and a difficulty level. Questions are new each time.</p></div></div>
    <div class="card feature"><div class="fi">💡</div><div><h3>Understand your mistakes</h3><p class="muted small">Every answer explains why. Your mistakes go into a notebook for revision.</p></div></div>
    <div class="card feature"><div class="fi">🔥</div><div><h3>Practise every day</h3><p class="muted small">Keep a daily streak with a 10-question challenge.</p></div></div>
  </div>
  <p class="footer"><a href="admin.html">Admin report</a></p>`, null);

  const login = { mode: "returning", type: "mobile" };
  const drawLogin = () => {
    $$("[data-mode]").forEach((b) => b.classList.toggle("active", b.dataset.mode === login.mode));
    $$("[data-type]").forEach((b) => b.classList.toggle("active", b.dataset.type === login.type));
    const isNew = login.mode === "new", isMobile = login.type === "mobile";
    $("#nameField").classList.toggle("hidden", !isNew);
    $("#loginForm input[name=name]").required = isNew;
    $("#modeNote").textContent = isNew
      ? "First time? Type your full name, your mobile number or email, and choose a 4-digit PIN. Do not use an easy PIN like 1234 or 0000."
      : "Sign in with the mobile number or email that you registered with, and your PIN.";
    $("#idLabel").textContent = isMobile ? "Mobile number" : "Email";
    const idInput = $("#loginForm input[name=id]");
    idInput.placeholder = isMobile ? "10-digit mobile number" : "you@example.com";
    idInput.inputMode = isMobile ? "tel" : "email";
    idInput.autocomplete = isMobile ? "tel" : "email";
    idInput.type = isMobile ? "tel" : "email";
    $("#pinLabel").textContent = isNew ? "Choose a 4-digit PIN" : "4-digit PIN";
    $("#loginBtn").textContent = isNew ? "Register and start" : "Sign in";
    $("#loginMsg").innerHTML = "";
  };
  $$("[data-mode]").forEach((b) => b.onclick = () => { login.mode = b.dataset.mode; drawLogin(); });
  $$("[data-type]").forEach((b) => b.onclick = () => { login.type = b.dataset.type; $("#loginForm input[name=id]").value = ""; drawLogin(); });
  drawLogin();

  $("#loginForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const msg = $("#loginMsg"), btn = $("#loginBtn"), label = btn.textContent;
    msg.innerHTML = ""; btn.disabled = true; btn.textContent = "Please wait…";
    try {
      const data = await api("/login", { method: "POST", body: JSON.stringify({ mode: login.mode, type: login.type, id: f.get("id"), name: f.get("name"), pin: f.get("pin") }) });
      state.session = { token: data.token, student: data.student };
      store.set("eia.session", state.session);
      loadProfile();
      if (data.created) state.notice = { kind: "ok", html: `🎉 Welcome, ${esc(data.student.name)}! You are student number <b>${esc(data.student.roll)}</b>. Next time, choose <b>Returning student</b> and sign in with the same ${login.type === "mobile" ? "mobile number" : "email"} and PIN.` };
      else if (data.pinReset) state.notice = { kind: "ok", html: `🔑 Your new PIN is saved. Use it next time.` };
      else toast(`Welcome back, ${data.student.name}!`);
      await afterSignIn();
    } catch (e) {
      msg.innerHTML = `<div class="alert error">${esc(e.status ? e.message : "Cannot connect. Check your internet and try again.")}</div><br>`;
      btn.disabled = false; btn.textContent = label;
    }
  });

  $("#forgotLink").onclick = (ev) => {
    ev.preventDefault();
    $("#forgotBox").classList.toggle("hidden");
    const typed = $("#loginForm input[name=id]").value;
    if (typed) $("#forgotForm input[name=id]").value = typed;
  };
  $("#forgotForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const raw = String(new FormData(ev.target).get("id") || "").trim();
    const type = raw.includes("@") ? "email" : "mobile";
    const msg = $("#forgotMsg"), btn = $("#forgotBtn");
    btn.disabled = true;
    try {
      const r = await api("/forgot-pin", { method: "POST", body: JSON.stringify({ type, id: raw }) });
      msg.innerHTML = r.found
        ? `<div class="alert ok">Request sent. Ask your teacher to reset your PIN. Then choose Returning student and sign in with a new PIN.</div><br>`
        : `<div class="alert error">No student is registered with this ${esc(r.label)}. Check it, or register as a new student.</div><br>`;
    } catch (e) {
      msg.innerHTML = `<div class="alert error">${esc(e.status ? e.message : "Cannot connect. Check your internet and try again.")}</div><br>`;
    }
    btn.disabled = false;
  });
}
async function afterSignIn() {
  await flushOutbox();
  await loadServerHistory();
  const hash = location.hash.slice(1);
  go(["chapters", "practice", "notebook"].includes(hash) ? hash : "home");
}
async function signOut(expired) {
  if (!expired) { try { await api("/logout", { method: "POST" }); } catch { /* ignore */ } }
  state.session = null; state.profile = null; state.quiz = null; state.serverDays = null;
  store.del("eia.session");
  if (expired) toast("Please sign in again.");
  viewWelcome();
}

// ---------------- home / dashboard ----------------
function viewHome() {
  const p = state.profile, s = p.stats, st = streakInfo(), lvl = levelInfo();
  const acc = pct(s.correct, s.attempted);
  const done = Object.values(p.chapters).filter((c) => c.completed).length;
  const weak = weakTopics();
  const today = istDate();
  const resume = p.inProgress && p.inProgress.questions?.length ? p.inProgress : null;
  const mistakes = openMistakes().length;

  const week = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(today, -i);
    const on = p.days.includes(d);
    const label = new Date(d + "T12:00:00+05:30").toLocaleDateString("en-IN", { weekday: "short" });
    week.push(`<div class="day ${on ? "on" : ""} ${d === today ? "today" : ""}"><b>${on ? "✓" : "·"}</b>${label}</div>`);
  }

  const topicRows = Object.entries(p.topics)
    .filter(([, [, n]]) => n >= 2)
    .sort((a, b) => pct(a[1][0], a[1][1]) - pct(b[1][0], b[1][1]))
    .slice(0, 6)
    .map(([t, [c, n]]) => {
      const a = pct(c, n);
      return `<div class="topic-row"><span>${esc(topicName(t))}</span><div class="bar ${a >= 80 ? "good" : a < 60 ? "bad" : ""}"><i style="width:${a}%"></i></div><b class="small">${a}%</b></div>`;
    }).join("");

  const notice = state.notice;
  state.notice = null;
  setView(`
  ${notice ? `<div class="alert ${notice.kind}" style="margin-bottom:14px">${notice.html}</div>` : ""}
  <div class="row" style="margin-bottom:14px">
    <div><h1>Hello, ${esc(p && state.session.student.name.split(" ")[0])} 👋</h1>
    <p class="muted" style="margin:0">Student no. ${esc(state.session.student.roll)} · Level: ${lvl.icon} ${lvl.name}</p></div>
    <span class="spacer"></span>
    <button class="btn ghost sm" id="signOut">Sign out</button>
  </div>

  <div class="card today-card">
    <div class="big">${st.today ? "🔥" : "⏳"}</div>
    <div style="flex:1;min-width:200px">
      <h2 style="margin:0">${st.count} day${st.count === 1 ? "" : "s"} in a row</h2>
      <p class="muted" style="margin:0">${st.today ? "You practised today. Well done!" : "Practise today to keep your streak."}</p>
    </div>
    <button class="btn accent" id="dailyBtn">${p.daily[today] ? "Daily challenge done ✓" : "Daily challenge · 10 questions"}</button>
  </div>
  <div class="days" style="margin-top:10px">${week.join("")}</div>
  ${!state.online ? `<p class="small muted" style="margin-top:8px">You are offline. Your results are saved on this device and sent later.</p>` : ""}
  ${p.outbox.length ? `<p class="small muted">${p.outbox.length} result(s) waiting to upload.</p>` : ""}

  ${resume ? `<div class="card" style="margin-top:14px"><div class="row"><div style="flex:1"><h3 style="margin:0">Continue where you stopped</h3><p class="muted small" style="margin:0">${esc(resume.title)} · question ${resume.i + 1} of ${resume.questions.length}</p></div><button class="btn" id="resumeBtn">Continue</button><button class="btn ghost sm" id="discardBtn">Discard</button></div></div>` : ""}

  <div class="section-title"><h2>Start learning</h2></div>
  <div class="grid grid-2 stack-sm">
    <button class="action-card" data-act="chapters"><div class="ai">📘</div><h3>Real situations</h3><p>15 practical chapters. Learn the rules, then practise.</p></button>
    <button class="action-card" data-act="practice"><div class="ai">🎲</div><h3>Random practice</h3><p>All chapters, one topic, or your past mistakes.</p></button>
    <button class="action-card" data-act="revise"><div class="ai">🔁</div><h3>Revise mistakes</h3><p>${mistakes ? `${mistakes} mistake${mistakes === 1 ? "" : "s"} to fix.` : "No mistakes yet. Keep going!"}</p></button>
    <button class="action-card" data-act="diagnostic"><div class="ai">🧭</div><h3>Diagnostic test</h3><p>${p.diagnostic ? `Taken on ${esc(p.diagnostic.date)}. Take it again.` : "15 questions. Find your weak areas."}</p></button>
  </div>

  <div class="section-title"><h2>Your progress</h2></div>
  <div class="grid grid-4">
    <div class="card stat"><div class="v">${s.attempted}</div><div class="l">Questions attempted</div></div>
    <div class="card stat"><div class="v">${s.correct}</div><div class="l">Correct answers</div></div>
    <div class="card stat"><div class="v">${acc}%</div><div class="l">Accuracy</div></div>
    <div class="card stat"><div class="v">${s.bestScore}</div><div class="l">Best score${s.bestScoreOf ? ` (of ${s.bestScoreOf})` : ""}</div></div>
    <div class="card stat"><div class="v">${done}/${readyChapters().length}</div><div class="l">Chapters completed</div></div>
    <div class="card stat"><div class="v">${s.quizzes}</div><div class="l">Quizzes finished</div></div>
    <div class="card stat"><div class="v">${lvl.icon}</div><div class="l">${lvl.name} level</div></div>
    <div class="card stat"><div class="v">${Object.keys(p.badges).length}</div><div class="l">Badges</div></div>
  </div>

  <div class="grid grid-2 stack-sm" style="margin-top:14px">
    <div class="card">
      <h3>Grammar topics</h3>
      ${topicRows || `<p class="muted small">Finish a quiz to see your strong and weak topics.</p>`}
      ${weak.length ? `<button class="btn secondary sm" style="margin-top:10px" id="weakBtn">Practise weak topics</button>` : ""}
    </div>
    <div class="card">
      <h3>Badges</h3>
      ${Object.keys(p.badges).length
        ? `<div class="badge-row">${Object.keys(p.badges).map((b) => { const m = badgeMeta(b); return `<span class="badge">${m.icon} ${esc(m.name)}</span>`; }).join("")}</div>`
        : `<p class="muted small">Complete quizzes, keep streaks and finish chapters to earn badges.</p>`}
    </div>
  </div>
  ${historyCard()}
  `, "home");

  $("#signOut").onclick = () => { if (confirm("Sign out of English in Action?")) signOut(false); };
  $("#dailyBtn").onclick = () => startDaily();
  $$("[data-act]").forEach((b) => b.onclick = () => {
    const a = b.dataset.act;
    if (a === "chapters") go("chapters");
    else if (a === "practice") go("practice");
    else if (a === "revise") startRevision();
    else if (a === "diagnostic") startDiagnostic();
  });
  if (resume) {
    $("#resumeBtn").onclick = () => { state.quiz = resume; go("quiz"); };
    $("#discardBtn").onclick = () => { p.inProgress = null; saveProfile(); viewHome(); };
  }
  const wb = $("#weakBtn");
  if (wb) wb.onclick = () => startTopicQuiz(weakTopics(), 10, "Weak topics");
}
function historyCard() {
  const days = state.serverDays;
  if (!days) return "";
  const list = Object.entries(days).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 10);
  if (!list.length) return "";
  return `<div class="card" style="margin-top:14px"><h3>My daily record</h3>
    <div class="table-wrap" style="max-height:none;border:0"><table class="report"><thead><tr><th class="name">Date</th><th>Quizzes</th><th>Questions</th><th>Accuracy</th><th>Best score</th></tr></thead><tbody>
    ${list.map(([d, v]) => `<tr><td class="name">${esc(d)}</td><td>${v.quizzes}</td><td>${v.questions}</td><td>${pct(v.correct, v.questions)}%</td><td>${v.bestScore}</td></tr>`).join("")}
    </tbody></table></div></div>`;
}

// ---------------- chapters ----------------
function viewChapters() {
  const card = (ch) => {
    const info = state.profile.chapters[ch.id] || {};
    const unlocked = isUnlocked(ch);
    let status;
    if (ch.status !== "ready") status = `<span class="pill grey">Coming soon</span>`;
    else if (!unlocked) status = `<span class="pill grey">🔒 Finish Chapter ${ch.number - 1} first</span>`;
    else if (info.completed) status = `<span class="pill easy">✓ Completed · best ${info.bestAcc}%</span>`;
    else status = `<span class="pill">${ch.questionCount} questions</span>`;
    return `<button class="chapter-card" data-ch="${ch.id}" ${unlocked ? "" : "disabled"}>
      <div class="ci">${ch.icon}</div>
      <div><div class="cn">Chapter ${ch.number}</div><h3>${esc(ch.title)}</h3><p>${esc(ch.summary)}</p><div style="margin-top:8px">${status}</div></div>
    </button>`;
  };
  const partA = state.meta.chapters.filter((c) => c.part === "A");
  const partB = state.meta.chapters.filter((c) => c.part === "B");
  setView(`
    <h1>Chapters</h1>
    <p class="muted">Finish a chapter quiz of ${UNLOCK_MIN_QUESTIONS} or more questions with ${UNLOCK_MIN_ACCURACY}% accuracy to open the next chapter.</p>
    <div class="section-title"><h2>Part A · Everyday college conversations</h2></div>
    <div class="grid grid-2 stack-sm">${partA.map(card).join("")}</div>
    <div class="section-title"><h2>Part B · Sentence construction and tense mastery</h2></div>
    <div class="grid grid-2 stack-sm">${partB.map(card).join("")}</div>
  `, "chapters");
  $$("[data-ch]").forEach((b) => b.onclick = () => go("chapter", b.dataset.ch));
}

// ---------------- chapter: difficulty + count ----------------
async function viewChapter(chId) {
  chId = chId || state.setup?.chapter;
  const ch = chId && chapterById(chId);
  if (!ch || !isUnlocked(ch)) return go("chapters");
  const bank = await loadBank(ch.id);
  state.setup = { chapter: ch.id, difficulty: state.setup?.chapter === ch.id ? state.setup.difficulty : "mixed", count: state.setup?.count || 10 };
  const info = state.profile.chapters[ch.id] || {};

  const draw = () => {
    const pool = state.setup.difficulty === "mixed" ? bank : bank.filter((q) => q.difficulty === state.setup.difficulty);
    if (state.setup.count > pool.length) state.setup.count = COUNTS.filter((c) => c.n <= pool.length).pop()?.n || pool.length;
    $("#diffGrid").innerHTML = DIFFICULTIES.map((d) => {
      const n = d.id === "mixed" ? bank.length : bank.filter((q) => q.difficulty === d.id).length;
      return `<button class="choice ${state.setup.difficulty === d.id ? "sel" : ""}" data-diff="${d.id}"><b style="font-size:1.1rem">${d.label}</b><span>${d.note} · ${n}</span></button>`;
    }).join("");
    $("#countGrid").innerHTML = COUNTS.map((c) => `<button class="choice ${state.setup.count === c.n ? "sel" : ""}" data-count="${c.n}" ${c.n > pool.length ? "disabled" : ""}><b>${c.n}</b><span>${c.label}</span></button>`).join("");
    $("#poolNote").textContent = `${pool.length} questions available at this level.`;
    $$("[data-diff]").forEach((b) => b.onclick = () => { state.setup.difficulty = b.dataset.diff; draw(); });
    $$("[data-count]").forEach((b) => b.onclick = () => { state.setup.count = +b.dataset.count; draw(); });
  };

  setView(`
    <button class="btn ghost sm back" id="backBtn">← Chapters</button>
    <div class="card">
      <div class="row"><div class="ci" style="font-size:2rem">${ch.icon}</div><div style="flex:1"><div class="muted small">Chapter ${ch.number}</div><h1 style="margin:0">${esc(ch.title)}</h1></div></div>
      <p class="muted" style="margin-top:10px">${esc(ch.summary)}</p>
      <div class="row">${ch.grammar.map((g) => `<span class="pill">${esc(g)}</span>`).join("")}</div>
      ${info.plays ? `<p class="small muted" style="margin:12px 0 0">Played ${info.plays} time(s) · best ${info.best} points · best accuracy ${info.bestAcc}%</p>` : ""}
      <div class="row" style="margin-top:14px"><button class="btn secondary" id="lessonBtn">📖 Learn the grammar first</button></div>
    </div>
    <div class="section-title"><h2>1. Choose the difficulty</h2></div>
    <div class="choice-grid" id="diffGrid" style="grid-template-columns:repeat(4,1fr)"></div>
    <div class="section-title"><h2>2. Choose the number of questions</h2></div>
    <div class="choice-grid" id="countGrid"></div>
    <p class="small muted" id="poolNote" style="margin-top:8px"></p>
    <button class="btn block accent" id="startBtn" style="margin-top:10px">Start quiz</button>
  `, "chapters");
  $("#backBtn").onclick = () => go("chapters");
  $("#lessonBtn").onclick = () => go("lesson", ch.id);
  $("#startBtn").onclick = () => startChapterQuiz();
  draw();
  if (window.innerWidth < 560) $("#diffGrid").style.gridTemplateColumns = "repeat(2,1fr)";
}

function viewLesson(chId) {
  chId = chId || state.setup?.chapter;
  const ch = chId && chapterById(chId);
  if (!ch) return go("chapters");
  setView(`
    <button class="btn ghost sm back" id="backBtn">← ${esc(ch.title)}</button>
    <h1>${ch.icon} Learn before you play</h1>
    <p class="muted">Read these rules (2–3 minutes). Tap 🔊 to hear each example.</p>
    <div class="stack">
    ${ch.lesson.map((c, i) => `
      <div class="card lesson-card">
        <h3><span class="pill">${i + 1}</span> ${esc(c.title)}</h3>
        <p class="rule">${esc(c.rule)}</p>
        ${c.examples.map((e) => `<div class="example"><button class="icon-btn" data-say="${esc(e)}" aria-label="Hear this sentence">🔊</button><span>${esc(e)}</span></div>`).join("")}
        ${c.mistake ? `<div class="mistake-pair"><span class="small muted">Common mistake</span><span class="wrong-line">✗ ${esc(c.mistake[0])}</span><span class="right-line">✓ ${esc(c.mistake[1])}</span></div>` : ""}
      </div>`).join("")}
    </div>
    <button class="btn block accent" id="toQuiz" style="margin-top:16px">I'm ready · Choose my quiz</button>
  `, "chapters");
  $("#backBtn").onclick = () => go("chapter", ch.id);
  $("#toQuiz").onclick = () => go("chapter", ch.id);
  $$("[data-say]").forEach((b) => b.onclick = () => speak(b.dataset.say));
}

// ---------------- question selection ----------------
function freshnessSort(list) {
  // Unseen first, then the questions seen longest ago. Random order inside each group.
  const seen = state.profile.seen;
  return shuffle(list).sort((a, b) => (seen[a.id] || 0) - (seen[b.id] || 0));
}
function pickQuestions(pool, count, difficulty) {
  if (difficulty !== "mixed") {
    return shuffle(freshnessSort(pool.filter((q) => q.difficulty === difficulty)).slice(0, count));
  }
  const by = { easy: freshnessSort(pool.filter((q) => q.difficulty === "easy")), medium: freshnessSort(pool.filter((q) => q.difficulty === "medium")), hard: freshnessSort(pool.filter((q) => q.difficulty === "hard")) };
  const want = { easy: Math.round(count * 0.4), medium: Math.round(count * 0.4) };
  want.hard = count - want.easy - want.medium;
  const take = {};
  let short = 0;
  for (const d of ["hard", "medium", "easy"]) {
    take[d] = by[d].slice(0, want[d]);
    short += want[d] - take[d].length;
  }
  for (const d of ["medium", "easy", "hard"]) {
    if (short <= 0) break;
    const extra = by[d].slice(take[d].length, take[d].length + short);
    take[d] = take[d].concat(extra);
    short -= extra.length;
  }
  // Adaptive order: easy first, then medium, then hard.
  return [...shuffle(take.easy), ...shuffle(take.medium), ...shuffle(take.hard)];
}
function buildQuiz({ mode, chapter, difficulty, title, questions }) {
  return {
    id: uid(), mode, chapter, difficulty, title,
    questions: questions.map((q) => ({ q, order: q.shuffle === false ? [0, 1, 2, 3] : shuffle([0, 1, 2, 3]) })),
    i: 0, answers: [], score: 0, streak: 0, bestStreak: 0,
    startedAt: Date.now(), elapsed: 0,
  };
}
async function startChapterQuiz() {
  const { chapter, difficulty, count } = state.setup;
  const bank = await loadBank(chapter);
  const qs = pickQuestions(bank, count, difficulty);
  const ch = chapterById(chapter);
  state.quiz = buildQuiz({ mode: "chapter", chapter, difficulty, title: `Chapter ${ch.number}: ${ch.title}`, questions: qs });
  go("quiz");
}
async function unlockedPool() {
  await loadAllBanks();
  return readyChapters().filter(isUnlocked).flatMap((c) => state.banks[c.id]);
}
async function startDaily() {
  const pool = await unlockedPool();
  state.quiz = buildQuiz({ mode: "daily", chapter: "mixed", difficulty: "mixed", title: "Daily challenge", questions: pickQuestions(pool, DAILY_SIZE, "mixed") });
  go("quiz");
}
async function startDiagnostic() {
  const all = await loadAllBanks();
  // One question for each topic (easy or medium), then fill up to the size.
  const byTopic = {};
  for (const q of shuffle(all.filter((q) => q.difficulty !== "hard"))) (byTopic[q.topic] ||= []).push(q);
  let picked = Object.values(byTopic).map((l) => l[0]);
  picked = shuffle(picked).slice(0, DIAGNOSTIC_SIZE);
  const rest = shuffle(all.filter((q) => !picked.includes(q) && q.difficulty !== "easy"));
  while (picked.length < DIAGNOSTIC_SIZE && rest.length) picked.push(rest.pop());
  const order = { easy: 0, medium: 1, hard: 2 };
  picked.sort((a, b) => order[a.difficulty] - order[b.difficulty]);
  state.quiz = buildQuiz({ mode: "diagnostic", chapter: "mixed", difficulty: "mixed", title: "Diagnostic test", questions: picked });
  go("quiz");
}
async function startRevision(count = 10) {
  const topics = [...new Set(openMistakes().map((m) => m.topic))];
  if (!topics.length) { toast("No mistakes to revise yet. Play a quiz first!"); return go("practice"); }
  const all = await loadAllBanks();
  const wrongIds = new Set(openMistakes().map((m) => m.qid));
  const wrong = shuffle(all.filter((q) => wrongIds.has(q.id)));
  const related = freshnessSort(all.filter((q) => topics.includes(q.topic) && !wrongIds.has(q.id)));
  const qs = shuffle([...wrong.slice(0, Math.ceil(count / 2)), ...related].slice(0, count));
  state.quiz = buildQuiz({ mode: "revision", chapter: "mixed", difficulty: "mixed", title: "Revision quiz", questions: qs });
  go("quiz");
}
async function startMistakesQuiz(count) {
  const all = await loadAllBanks();
  const ids = new Set(openMistakes().map((m) => m.qid));
  const qs = shuffle(all.filter((q) => ids.has(q.id))).slice(0, count);
  if (!qs.length) { toast("You have no open mistakes. Great work!"); return; }
  state.quiz = buildQuiz({ mode: "mistakes", chapter: "mixed", difficulty: "mixed", title: "My incorrect questions", questions: qs });
  go("quiz");
}
async function startTopicQuiz(topics, count, title) {
  const all = await loadAllBanks();
  const pool = all.filter((q) => topics.includes(q.topic));
  if (!pool.length) { toast("No questions for this topic yet."); return; }
  state.quiz = buildQuiz({ mode: "topic", chapter: "mixed", difficulty: "mixed", title, questions: pickQuestions(pool, Math.min(count, pool.length), "mixed") });
  go("quiz");
}
async function startMixedQuiz(count, difficulty) {
  const pool = await unlockedPool();
  const avail = difficulty === "mixed" ? pool.length : pool.filter((q) => q.difficulty === difficulty).length;
  state.quiz = buildQuiz({ mode: "practice", chapter: "mixed", difficulty, title: "Mixed practice", questions: pickQuestions(pool, Math.min(count, avail), difficulty) });
  go("quiz");
}

// ---------------- quiz ----------------
const TYPE_ICON = { choose_sentence: "✅", fill_blank: "✏️", complete_conversation: "💬", find_error: "🔍", arrange_words: "🧩", choose_tense: "⏱️", appropriate_response: "🤝" };
function correctSentence(q) {
  if (q.full) return q.full;
  const ans = q.options[q.answer];
  if (q.type === "fill_blank" || q.type === "choose_tense") {
    let s = q.prompt.replace(/_{3,}/, ans);
    if (/^_/.test(q.prompt.trim())) s = s.charAt(0).toUpperCase() + s.slice(1);
    return s;
  }
  return ans;
}
function promptHtml(q) {
  if (q.type === "fill_blank" || q.type === "choose_tense") {
    return esc(q.prompt).replace(/_{3,}/g, '<span class="blank">&nbsp;</span>');
  }
  if (q.type === "arrange_words") {
    const [head, words] = q.prompt.split(/:\s*/);
    return `${esc(head)}:<br><span style="color:var(--brand)">${esc(words)}</span>`;
  }
  return esc(q.prompt);
}
function maxScoreFor(n) {
  let s = 0;
  for (let k = 1; k <= n; k++) s += 10 + (k % 5 === 3 ? 5 : k % 5 === 0 ? 10 : 0);
  return s;
}
function persistQuiz() {
  const z = state.quiz;
  if (!z) return;
  z.elapsed = z.elapsed + (Date.now() - z.startedAt);
  z.startedAt = Date.now();
  state.profile.inProgress = z.i < z.questions.length ? z : null;
  saveProfile();
}
function viewQuiz() {
  const z = state.quiz;
  if (!z || !z.questions.length) return go("home");
  if (z.i >= z.questions.length) return finishQuiz();
  z.startedAt = Date.now();
  state.profile.inProgress = z; // so the student can continue later
  saveProfile();
  const { q, order } = z.questions[z.i];
  const answered = z.answers[z.i];
  const progress = Math.round((z.i / z.questions.length) * 100);

  let body = "";
  if (q.context) body += `<div class="convo">${q.context.map((l) => {
    const m = l.match(/^([^:]{1,20}):\s*(.*)$/);
    return `<div class="line">${m ? `<span class="who">${esc(m[1])}:</span> ${m[2] === "___" ? `<span class="blank" style="display:inline-block;min-width:80px;border-bottom:3px solid var(--brand)">&nbsp;</span>` : esc(m[2])}` : esc(l)}</div>`;
  }).join("")}</div>`;
  if (q.type === "find_error") {
    body += `<div class="err-sentence">${q.options.map((part, k) => `<span class="part"><sup>${KEYS[k]}</sup>${esc(part)}</span>`).join(" ")}</div>`;
  }

  setView(`
    <div class="quiz-head">
      <button class="btn ghost sm" id="quitBtn" aria-label="Leave the quiz">✕</button>
      <div class="bar"><i style="width:${progress}%"></i></div>
      <span class="small muted">${z.i + 1}/${z.questions.length}</span>
    </div>
    <div class="quiz-meta">
      <span class="pill ${q.difficulty}">${q.difficulty}</span>
      <span class="pill grey">${esc(topicName(q.topic))}</span>
      <span class="spacer"></span>
      ${z.streak >= 2 ? `<span class="small" title="Correct answers in a row">🔥 ${z.streak}</span>` : ""}
      <span class="score-chip" id="scoreChip">⭐ ${z.score}</span>
    </div>
    <div class="card qcard">
      <div class="qtype">${TYPE_ICON[q.type] || ""} ${esc(state.meta.types[q.type] || "")}</div>
      <div class="qprompt">${promptHtml(q)}</div>
      ${body}
      <div class="options" id="opts">
        ${order.map((oi, k) => `<button class="opt" data-oi="${oi}"><span class="key">${KEYS[k]}</span><span>${esc(q.options[oi])}</span></button>`).join("")}
      </div>
      <div id="fb"></div>
    </div>
    <p class="small muted" style="text-align:center;margin-top:10px">${esc(z.title)}</p>
  `, null);

  $("#quitBtn").onclick = () => {
    if (confirm("Leave this quiz? You can continue it later from Home.")) { persistQuiz(); go("home"); }
  };
  $$(".opt").forEach((b) => b.onclick = () => answer(+b.dataset.oi));
  if (answered) showFeedback(answered.chosen, true);
}
function answer(chosen) {
  const z = state.quiz;
  if (z.answers[z.i]) return;
  const { q } = z.questions[z.i];
  const ok = chosen === q.answer;
  let bonus = 0;
  if (ok) {
    z.streak++;
    z.bestStreak = Math.max(z.bestStreak, z.streak);
    if (z.streak % 5 === 3) bonus = 5;
    else if (z.streak % 5 === 0) bonus = 10;
    z.score += 10 + bonus;
  } else z.streak = 0;
  z.answers[z.i] = { qid: q.id, chosen, ok, bonus, topic: q.topic };
  // Mistake notebook
  const p = state.profile;
  p.seen[q.id] = Date.now();
  if (!ok) {
    const m = p.mistakes[q.id] || { qid: q.id, chapter: q.chapter, topic: q.topic, count: 0, fixedCount: 0 };
    m.chosen = q.options[chosen]; m.count++; m.last = istDate(); m.fixed = false;
    p.mistakes[q.id] = m;
  } else if (p.mistakes[q.id] && !p.mistakes[q.id].fixed) {
    p.mistakes[q.id].fixed = true;
    p.mistakes[q.id].fixedOn = istDate();
  }
  persistQuiz();
  showFeedback(chosen, false);
}
function showFeedback(chosen, restoring) {
  const z = state.quiz;
  const { q } = z.questions[z.i];
  const a = z.answers[z.i];
  $$(".opt").forEach((b) => {
    const oi = +b.dataset.oi;
    b.disabled = true;
    if (oi === q.answer) b.classList.add("correct");
    else if (oi === chosen) b.classList.add("wrong");
    else b.classList.add("dim");
  });
  const chip = $("#scoreChip");
  if (chip) chip.textContent = `⭐ ${z.score}`;
  const sentence = correctSentence(q);
  const praise = ["Correct!", "Well done!", "Excellent!", "Great!", "Right answer!"][Math.floor(Math.random() * 5)];
  const chosenText = q.options[chosen];
  const last = z.i === z.questions.length - 1;
  $("#fb").innerHTML = `
    <div class="feedback ${a.ok ? "good" : "bad"}">
      <h3>${a.ok ? `✅ ${praise} +10${a.bonus ? `<span class="bonus-pop">+${a.bonus} streak bonus</span>` : ""}` : "❌ Not quite. Let's learn from it."}</h3>
      ${!a.ok ? `<p class="fb-line"><span class="label">You chose</span>${q.type === "find_error" ? `Part ${KEYS[chosen]}: “${esc(chosenText)}”` : esc(chosenText)}</p>` : ""}
      <p class="fb-line"><span class="label">${a.ok ? "Correct sentence" : "The correct sentence is"}</span><span class="correct-sentence">${esc(sentence)}</span></p>
      <p class="fb-line"><span class="label">Why</span>${esc(q.explanation)}</p>
      <p class="fb-line"><span class="label">One more example</span>${esc(q.example)}</p>
      <div class="speak-row">
        <button class="btn secondary sm" id="hearBtn">🔊 Hear it</button>
        <button class="btn secondary sm" id="sayBtn">🎤 Say it aloud</button>
        <span class="spacer"></span>
        <button class="btn sm" id="nextBtn">${last ? "See my results →" : "Next question →"}</button>
      </div>
      <div id="sayMsg" class="small" style="margin-top:8px"></div>
    </div>`;
  $("#hearBtn").onclick = () => speak(sentence);
  $("#sayBtn").onclick = () => {
    const msg = $("#sayMsg");
    msg.textContent = "🎙️ Listening… say the correct sentence now.";
    listen(sentence, (r) => {
      if (r.error) { msg.textContent = r.error; return; }
      msg.innerHTML = r.score >= 0.8
        ? `🌟 Well said! I heard: “${esc(r.heard)}”`
        : `I heard: “${esc(r.heard)}”. Tap 🔊, listen, and try again.`;
    });
  };
  $("#nextBtn").onclick = () => { z.i++; persistQuiz(); z.i >= z.questions.length ? finishQuiz() : viewQuiz(); };
  if (!restoring) $("#fb").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ---------------- finish + results ----------------
function finishQuiz() {
  const z = state.quiz;
  if (!z) return go("home");
  if (z.result) return go("results");
  const p = state.profile;
  const total = z.answers.filter(Boolean).length;
  const correct = z.answers.filter((a) => a && a.ok).length;
  const accuracy = pct(correct, total);
  const durationSec = Math.round((z.elapsed + (Date.now() - z.startedAt)) / 1000);
  const maxScore = maxScoreFor(total);
  const topics = {};
  for (const a of z.answers) { if (!a) continue; const t = (topics[a.topic] ||= [0, 0]); t[1]++; if (a.ok) t[0]++; }

  // update profile
  p.stats.attempted += total; p.stats.correct += correct; p.stats.quizzes++;
  if (z.score > p.stats.bestScore) { p.stats.bestScore = z.score; p.stats.bestScoreOf = maxScore; }
  for (const [t, [c, n]] of Object.entries(topics)) { const x = (p.topics[t] ||= [0, 0]); x[0] += c; x[1] += n; }
  const today = istDate();
  if (!p.days.includes(today)) p.days.push(today);
  if (z.mode === "daily") p.daily[today] = true;
  const newBadges = [];
  award("first-quiz", newBadges);
  if (total >= 10 && correct === total) award("perfect", newBadges);
  const st = streakInfo();
  if (st.count >= 3) award("streak-3", newBadges);
  if (st.count >= 7) award("streak-7", newBadges);
  if (Object.values(p.mistakes).filter((m) => m.fixed).length >= 10) award("comeback", newBadges);
  let unlockedNext = null;
  if (z.mode === "chapter") {
    const c = (p.chapters[z.chapter] ||= { plays: 0, best: 0, bestAcc: 0, completed: false });
    c.plays++; c.best = Math.max(c.best, z.score); c.bestAcc = Math.max(c.bestAcc, accuracy);
    if (total >= UNLOCK_MIN_QUESTIONS && accuracy >= UNLOCK_MIN_ACCURACY && !c.completed) {
      c.completed = true;
      award(`chapter-${z.chapter}`, newBadges);
      const ch = chapterById(z.chapter);
      unlockedNext = state.meta.chapters.find((x) => x.number === ch.number + 1) || null;
    }
    if (total >= 50 && accuracy >= UNLOCK_MIN_ACCURACY) award(`challenge-${z.chapter}`, newBadges);
  }
  if (z.mode === "diagnostic") {
    const weak = Object.entries(topics).filter(([, [c, n]]) => c < n).map(([t]) => t);
    p.diagnostic = { date: today, weak, score: accuracy };
    award("diagnostic", newBadges);
  }
  p.inProgress = null;

  const record = {
    clientId: z.id, mode: z.mode, chapter: z.chapter, difficulty: z.difficulty,
    total, correct, score: z.score, maxScore, durationSec, topics, finishedAt: new Date().toISOString(),
  };
  p.outbox.push(record);
  saveProfile();
  z.result = { total, correct, accuracy, durationSec, maxScore, topics, newBadges, unlockedNext: unlockedNext?.id || null };
  flushOutbox().then(() => loadServerHistory());
  go("results");
}
function viewResults() {
  const z = state.quiz;
  if (!z || !z.result) return go("home");
  const r = z.result;
  const topicList = Object.entries(r.topics).map(([t, [c, n]]) => ({ t, c, n, a: pct(c, n) }));
  const strongest = [...topicList].sort((a, b) => b.a - a.a || b.n - a.n)[0];
  const practise = topicList.filter((x) => x.a < 70).sort((a, b) => a.a - b.a);
  let emoji, title, message;
  if (r.accuracy >= 90) { emoji = "🏆"; title = "Outstanding!"; message = "Your grammar is strong here. Try a harder level or a longer quiz."; }
  else if (r.accuracy >= 75) { emoji = "🌟"; title = "Very good!"; message = "You know most of these rules. Read the explanations for the few you missed."; }
  else if (r.accuracy >= 50) { emoji = "💪"; title = "Good effort!"; message = "You are improving. Revise the topics below and play again. Each try makes the rules easier."; }
  else { emoji = "🌱"; title = "Every expert starts here."; message = "Mistakes are how we learn. Read the grammar lesson, then try a 10-question quiz again."; }
  const color = r.accuracy >= 75 ? "var(--good)" : r.accuracy >= 50 ? "var(--accent)" : "var(--bad)";
  const diag = z.mode === "diagnostic";
  const recommend = diag && practise.length
    ? readyChapters().filter(isUnlocked).map((ch) => ({ ch, hits: practise.filter((x) => (state.banks[ch.id] || []).some((q) => q.topic === x.t)).length })).sort((a, b) => b.hits - a.hits)[0]
    : null;

  setView(`
    <div class="card result-hero">
      <div class="emoji">${emoji}</div>
      <h1>${title}</h1>
      <p class="muted">${esc(z.title)}</p>
      <div class="ring" style="background:conic-gradient(${color} ${r.accuracy * 3.6}deg, #eceaf6 0)"><div class="inner"><div><div class="pct">${r.accuracy}%</div><div class="small muted">accuracy</div></div></div></div>
      <p>${message}</p>
    </div>
    <div class="grid grid-4" style="margin-top:14px">
      <div class="card stat"><div class="v">${z.score}<span class="small muted"> / ${r.maxScore}</span></div><div class="l">Score</div></div>
      <div class="card stat"><div class="v">${r.correct}/${r.total}</div><div class="l">Correct answers</div></div>
      <div class="card stat"><div class="v">${fmtTime(r.durationSec)}</div><div class="l">Time taken</div></div>
      <div class="card stat"><div class="v">🔥 ${z.bestStreak}</div><div class="l">Best run</div></div>
    </div>
    ${r.unlockedNext ? `<div class="alert ok" style="margin-top:14px">🎉 Chapter complete! ${chapterById(r.unlockedNext).status === "ready" ? `Chapter ${chapterById(r.unlockedNext).number} is now open.` : "The next chapter comes soon."}</div>` : ""}
    ${z.mode === "chapter" && !r.unlockedNext && !state.profile.chapters[z.chapter]?.completed ? `<div class="alert info" style="margin-top:14px">To complete this chapter, finish a quiz of ${UNLOCK_MIN_QUESTIONS}+ questions with ${UNLOCK_MIN_ACCURACY}% or more.</div>` : ""}
    ${r.newBadges.length ? `<div class="card" style="margin-top:14px"><h3>New badges</h3><div class="badge-row">${r.newBadges.map((b) => { const m = badgeMeta(b); return `<span class="badge">${m.icon} ${esc(m.name)}</span>`; }).join("")}</div></div>` : ""}
    <div class="grid grid-2 stack-sm" style="margin-top:14px">
      <div class="card"><h3>💪 Strongest area</h3>${strongest && strongest.c > 0 ? `<p><b>${esc(topicName(strongest.t))}</b> · ${strongest.c}/${strongest.n} correct</p>` : `<p class="muted">No strong area yet. Keep practising: it comes quickly.</p>`}</div>
      <div class="card"><h3>🎯 Practise more</h3>${practise.length ? practise.map((x) => `<p style="margin:.2em 0">${esc(topicName(x.t))} · ${x.c}/${x.n}</p>`).join("") : `<p class="muted">Nothing! All topics were 70% or more.</p>`}
        ${recommend ? `<p class="small" style="margin-top:8px">Suggested start: <b>Chapter ${recommend.ch.number}: ${esc(recommend.ch.title)}</b></p>` : ""}
      </div>
    </div>
    <div class="row" style="margin-top:16px">
      <button class="btn" id="againBtn">Play again</button>
      ${practise.length ? `<button class="btn secondary" id="practiseBtn">Practise weak topics</button>` : ""}
      <button class="btn secondary" id="reviewBtn">Review answers</button>
      <button class="btn ghost" id="homeBtn">Home</button>
    </div>
    <div id="review"></div>
  `, null);
  $("#homeBtn").onclick = () => { state.quiz = null; go("home"); };
  $("#againBtn").onclick = () => {
    const m = z.mode;
    state.quiz = null;
    if (m === "chapter") go("chapter", z.chapter);
    else if (m === "daily") startDaily();
    else if (m === "diagnostic") startDiagnostic();
    else if (m === "revision") startRevision();
    else go("practice");
  };
  const pb = $("#practiseBtn");
  if (pb) pb.onclick = () => startTopicQuiz(practise.map((x) => x.t), 10, "Weak topics");
  $("#reviewBtn").onclick = () => {
    $("#review").innerHTML = `<div class="section-title"><h2>Review</h2></div>` + z.questions.map(({ q }, i) => {
      const a = z.answers[i];
      if (!a) return "";
      return `<div class="review-item ${a.ok ? "good" : "bad"}"><div class="small muted">${i + 1}. ${esc(topicName(q.topic))}</div>
        ${!a.ok ? `<div class="wrong-line">✗ ${esc(q.options[a.chosen])}</div>` : ""}
        <div class="right-line">✓ ${esc(correctSentence(q))}</div>
        <div class="small">${esc(q.explanation)}</div></div>`;
    }).join("");
    $("#reviewBtn").disabled = true;
  };
}

// ---------------- practice ----------------
function viewPractice() {
  const p = state.profile;
  const usedTopics = [...new Set(readyChapters().flatMap((c) => (state.banks[c.id] || []).map((q) => q.topic)))];
  const topicIds = usedTopics.length ? usedTopics : Object.keys(state.meta.topics);
  const ps = (state.practiceSetup ||= { count: 10, difficulty: "mixed", topic: topicIds[0] });
  const mistakes = openMistakes().length;
  setView(`
    <h1>Practice</h1>
    <p class="muted">Choose how many questions, then choose a practice type.</p>
    <div class="section-title"><h2>Number of questions</h2></div>
    <div class="choice-grid" id="pCount"></div>
    <div class="section-title"><h2>Practice type</h2></div>
    <div class="grid grid-2 stack-sm">
      <div class="card stack">
        <h3>🎲 All chapters</h3>
        <p class="muted small">Random questions from every chapter you have opened.</p>
        <label class="field"><span>Difficulty</span><select id="pDiff">${DIFFICULTIES.map((d) => `<option value="${d.id}" ${ps.difficulty === d.id ? "selected" : ""}>${d.label} (${d.note})</option>`).join("")}</select></label>
        <button class="btn block" id="pMixed">Start mixed quiz</button>
      </div>
      <div class="card stack">
        <h3>🧩 One grammar topic</h3>
        <p class="muted small">Focus on one rule from all chapters.</p>
        <label class="field"><span>Topic</span><select id="pTopic">${topicIds.map((t) => `<option value="${t}" ${ps.topic === t ? "selected" : ""}>${esc(topicName(t))}</option>`).join("")}</select></label>
        <button class="btn block" id="pTopicBtn">Start topic quiz</button>
      </div>
      <div class="card stack">
        <h3>🔁 Revision quiz</h3>
        <p class="muted small">Questions from the topics where you made mistakes.</p>
        <button class="btn block secondary" id="pRev" ${mistakes ? "" : "disabled"}>Start revision</button>
      </div>
      <div class="card stack">
        <h3>❌ My incorrect questions</h3>
        <p class="muted small">${mistakes ? `Try your ${mistakes} open mistake${mistakes === 1 ? "" : "s"} again.` : "No open mistakes right now."}</p>
        <button class="btn block secondary" id="pMis" ${mistakes ? "" : "disabled"}>Start</button>
      </div>
      <div class="card stack">
        <h3>⚡ Daily challenge</h3>
        <p class="muted small">10 mixed questions. ${p.daily[istDate()] ? "Done today ✓" : "Keep your streak!"}</p>
        <button class="btn block accent" id="pDaily">Start daily challenge</button>
      </div>
      <div class="card stack">
        <h3>🧭 Diagnostic test</h3>
        <p class="muted small">${p.diagnostic ? `Last result: ${p.diagnostic.score}% on ${esc(p.diagnostic.date)}.` : "15 questions across topics. Find your weak areas."}</p>
        <button class="btn block secondary" id="pDiag">Start diagnostic</button>
      </div>
    </div>
  `, "practice");
  const drawCount = () => {
    $("#pCount").innerHTML = COUNTS.map((c) => `<button class="choice ${ps.count === c.n ? "sel" : ""}" data-pc="${c.n}"><b>${c.n}</b><span>${c.label}</span></button>`).join("");
    $$("[data-pc]").forEach((b) => b.onclick = () => { ps.count = +b.dataset.pc; drawCount(); });
  };
  drawCount();
  $("#pDiff").onchange = (e) => ps.difficulty = e.target.value;
  $("#pTopic").onchange = (e) => ps.topic = e.target.value;
  $("#pMixed").onclick = () => startMixedQuiz(ps.count, ps.difficulty);
  $("#pTopicBtn").onclick = () => startTopicQuiz([ps.topic], ps.count, `Topic: ${topicName(ps.topic)}`);
  $("#pRev").onclick = () => startRevision(ps.count);
  $("#pMis").onclick = () => startMistakesQuiz(ps.count);
  $("#pDaily").onclick = () => startDaily();
  $("#pDiag").onclick = () => startDiagnostic();
  if (!usedTopics.length) loadAllBanks().then(() => { if (location.hash === "#practice") viewPractice(); });
}

// ---------------- mistake notebook ----------------
async function viewNotebook(filter) {
  await loadAllBanks();
  const all = Object.fromEntries(readyChapters().flatMap((c) => state.banks[c.id]).map((q) => [q.id, q]));
  const nb = (state.nbFilter = filter || state.nbFilter || "open");
  const list = Object.values(state.profile.mistakes)
    .filter((m) => all[m.qid] && (nb === "all" || (nb === "open" ? !m.fixed : m.fixed)))
    .sort((a, b) => (b.last || "").localeCompare(a.last || ""));
  const byTopic = {};
  for (const m of list) (byTopic[m.topic] ||= []).push(m);
  const counts = { open: openMistakes().length, fixed: Object.values(state.profile.mistakes).filter((m) => m.fixed).length };
  setView(`
    <h1>📒 Mistake notebook</h1>
    <p class="muted">Every wrong answer is saved here with its grammar topic. Answer it correctly later, and it moves to “Fixed”.</p>
    <div class="tabs">
      <button data-f="open" class="${nb === "open" ? "active" : ""}">To fix (${counts.open})</button>
      <button data-f="fixed" class="${nb === "fixed" ? "active" : ""}">Fixed (${counts.fixed})</button>
      <button data-f="all" class="${nb === "all" ? "active" : ""}">All</button>
      <span class="spacer"></span>
      ${counts.open ? `<button class="btn sm" id="nbRevise">Revise these</button>` : ""}
    </div>
    ${list.length ? Object.entries(byTopic).map(([t, ms]) => `
      <div class="section-title"><h2 style="font-size:1.05rem">${esc(topicName(t))}</h2><span class="pill grey">${ms.length}</span></div>
      <div class="stack">${ms.map((m) => {
        const q = all[m.qid];
        return `<div class="card mistake">
          <div class="row small muted"><span>${esc(chapterById(q.chapter)?.title || "")}</span><span class="spacer"></span><span>${m.count}× wrong · ${esc(m.last || "")}${m.fixed ? " · ✓ fixed" : ""}</span></div>
          ${q.context ? `<div class="small muted" style="margin-top:6px">${q.context.map(esc).join(" · ")}</div>` : ""}
          <span class="wrong-line" style="margin-top:6px">✗ ${esc(m.chosen)}</span>
          <span class="right-line">✓ ${esc(correctSentence(q))}</span>
          <p class="small" style="margin:6px 0 0">${esc(q.explanation)}</p>
          <div class="row" style="margin-top:6px"><button class="icon-btn" data-say="${esc(correctSentence(q))}" aria-label="Hear it">🔊</button></div>
        </div>`;
      }).join("")}</div>`).join("") : `<div class="card empty"><div class="big">${nb === "fixed" ? "🛠️" : "🎉"}</div><p>${nb === "fixed" ? "Mistakes you fix will appear here." : "No mistakes here. Play a quiz to test yourself!"}</p></div>`}
  `, "notebook");
  $$("[data-f]").forEach((b) => b.onclick = () => viewNotebook(b.dataset.f));
  $$("[data-say]").forEach((b) => b.onclick = () => speak(b.dataset.say));
  const rv = $("#nbRevise");
  if (rv) rv.onclick = () => startRevision();
}

// ---------------- start ----------------
async function init() {
  app.innerHTML = `<div class="empty"><div class="big">📘</div><p>Loading…</p></div>`;
  try { await loadMeta(); }
  catch { app.innerHTML = `<div class="card empty"><div class="big">⚠️</div><p>Cannot load the game. Check your internet and reload.</p></div>`; return; }
  state.session = store.get("eia.session", null);
  if (!state.session?.token) return viewWelcome();
  loadProfile();
  const hash = location.hash.slice(1);
  go(["chapters", "practice", "notebook"].includes(hash) ? hash : "home");
  flushOutbox().then(loadServerHistory).then(() => { if (location.hash === "#home" || !location.hash) { if (state.session && !state.quiz) viewHome(); } });
}
window.addEventListener("hashchange", () => {
  const v = location.hash.slice(1);
  if (!state.session || !["home", "chapters", "practice", "notebook"].includes(v)) return;
  if (state.quiz && !state.quiz.result) persistQuiz();
  go(v);
});
window.addEventListener("online", () => { if (state.profile) flushOutbox(); });
init();
