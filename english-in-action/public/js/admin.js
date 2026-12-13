// Admin report: who played on each day, and their scores. Protected by the ADMIN_PIN secret.
const root = document.getElementById("admin");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const istDate = (ms = Date.now()) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => istDate(Date.parse(d + "T12:00:00+05:30") + n * 86400000);
const pct = (c, n) => (n ? Math.round((c / n) * 100) : 0);
let pin = sessionStorage.getItem("eia.adminPin") || "";
let range = { from: addDays(istDate(), -13), to: istDate() };
let data = null;
let sortBy = "roll";
let search = "";

async function call(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { "x-admin-pin": pin, "content-type": "application/json" }, cache: "no-store" });
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try { msg = (await res.json()).error || msg; } catch { /* not JSON */ }
    const e = new Error(msg); e.status = res.status; throw e;
  }
  return res;
}

function viewPin(error) {
  document.getElementById("lockBtn").classList.add("hidden");
  root.innerHTML = `
    <div class="card" style="max-width:420px;margin:40px auto">
      <h1>Admin report</h1>
      <p class="muted">Enter the admin PIN to see each student's daily practice and scores.</p>
      <form id="pinForm">
        <label class="field"><span>Admin PIN</span><input type="password" name="pin" required autocomplete="current-password"></label>
        ${error ? `<div class="alert error">${esc(error)}</div><br>` : ""}
        <button class="btn block">Open report</button>
      </form>
    </div>`;
  document.getElementById("pinForm").onsubmit = async (e) => {
    e.preventDefault();
    pin = new FormData(e.target).get("pin");
    await load();
  };
}

async function load() {
  root.innerHTML = `<div class="empty"><div class="big">📊</div><p>Loading report…</p></div>`;
  try {
    const res = await call(`/api/admin/report?from=${range.from}&to=${range.to}`);
    data = await res.json();
    range = { from: data.from, to: data.to };
    sessionStorage.setItem("eia.adminPin", pin);
    render();
  } catch (e) {
    if (e.status === 401 || e.status === 429 || e.status === 503) { sessionStorage.removeItem("eia.adminPin"); viewPin(e.message); }
    else {
      root.innerHTML = `<div class="card empty"><div class="big">⚠️</div><p>${esc(e.message || "Cannot load the report.")}</p><button class="btn" id="retry">Try again</button></div>`;
      document.getElementById("retry").addEventListener("click", load);
    }
  }
}

function render() {
  document.getElementById("lockBtn").classList.remove("hidden");
  const dates = [];
  for (let d = data.from; d <= data.to; d = addDays(d, 1)) dates.push(d);
  const cell = {};
  for (const r of data.days) cell[`${r.studentId}|${r.date}`] = r;

  let rows = data.students.map((s) => {
    const days = dates.map((d) => cell[`${s.id}|${d}`]).filter(Boolean);
    const q = days.reduce((a, r) => a + r.questions, 0);
    const c = days.reduce((a, r) => a + r.correct, 0);
    return {
      s, daysPlayed: days.length, quizzes: days.reduce((a, r) => a + r.quizzes, 0), questions: q, accuracy: pct(c, q),
      score: days.reduce((a, r) => a + r.score, 0),
    };
  });
  if (search) {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    rows = rows.filter((r) => r.s.name.toLowerCase().includes(q) || String(r.s.roll) === q
      || (r.s.contact || "").toLowerCase().includes(q) || (digits.length >= 4 && (r.s.contact || "").includes(digits)));
  }
  const sorters = {
    roll: (a, b) => a.s.roll - b.s.roll,
    name: (a, b) => a.s.name.localeCompare(b.s.name),
    days: (a, b) => b.daysPlayed - a.daysPlayed || a.s.name.localeCompare(b.s.name),
    accuracy: (a, b) => b.accuracy - a.accuracy,
    score: (a, b) => b.score - a.score,
  };
  rows.sort(sorters[sortBy]);
  const today = data.today;
  const playedToday = data.days.filter((r) => r.date === today).length;
  const activeStudents = new Set(data.days.map((r) => r.studentId)).size;
  const totalQuizzes = data.days.reduce((a, r) => a + r.quizzes, 0);
  const totalQ = data.days.reduce((a, r) => a + r.questions, 0);
  const totalC = data.days.reduce((a, r) => a + r.correct, 0);
  const label = (d) => { const x = new Date(d + "T12:00:00+05:30"); return `${x.toLocaleDateString("en-IN", { weekday: "short" })}<br>${x.getDate()}/${x.getMonth() + 1}`; };

  const requests = data.students.filter((s) => s.resetRequestedAt && !(s.pinResetUntil > Date.now()));
  root.innerHTML = `
    ${requests.length ? `<div class="alert error" style="margin-bottom:12px">🔑 ${requests.length} student${requests.length === 1 ? " asks" : "s ask"} for a PIN reset: ${requests.map((s) => `<button class="btn ghost sm" data-student="${s.id}" style="min-height:0;padding:2px 6px">ID ${esc(s.roll)} · ${esc(s.name)} · ${esc(s.contact)}</button>`).join(" ")}</div>` : ""}
    <div class="row" style="margin-bottom:12px">
      <h1 style="margin:0">Daily practice report</h1><span class="spacer"></span>
      <button class="btn secondary sm" id="csvBtn">⬇ CSV</button>
      <button class="btn secondary sm" id="jsonBtn">⬇ JSON</button>
    </div>
    <div class="grid grid-4">
      <div class="card stat"><div class="v">${data.students.length}</div><div class="l">Registered students</div></div>
      <div class="card stat"><div class="v">${playedToday}</div><div class="l">Played today (${esc(today)})</div></div>
      <div class="card stat"><div class="v">${activeStudents}</div><div class="l">Active in this period</div></div>
      <div class="card stat"><div class="v">${pct(totalC, totalQ)}%</div><div class="l">Average accuracy · ${totalQuizzes} quizzes</div></div>
    </div>
    <div class="card" style="margin-top:14px">
      <form class="row" id="filters">
        <label class="field" style="margin:0"><span>From</span><input type="date" name="from" value="${range.from}"></label>
        <label class="field" style="margin:0"><span>To</span><input type="date" name="to" value="${range.to}"></label>
        <label class="field" style="margin:0;flex:1;min-width:180px"><span>Search name, ID, mobile or email</span><input name="q" value="${esc(search)}" placeholder="Type to filter"></label>
        <label class="field" style="margin:0"><span>Sort by</span><select name="sort">
          <option value="roll" ${sortBy === "roll" ? "selected" : ""}>Student ID</option>
          <option value="name" ${sortBy === "name" ? "selected" : ""}>Name</option>
          <option value="days" ${sortBy === "days" ? "selected" : ""}>Days played</option>
          <option value="accuracy" ${sortBy === "accuracy" ? "selected" : ""}>Accuracy</option>
          <option value="score" ${sortBy === "score" ? "selected" : ""}>Total score</option>
        </select></label>
        <button class="btn sm" style="align-self:flex-end">Apply</button>
      </form>
      <p class="small muted" style="margin:10px 0 0">Each green cell shows the total score that day and the accuracy. Tap a green cell for details. Tap a student name to reset a forgotten PIN. “—” means the student did not play that day. Dates use India time. Maximum range: 93 days.</p>
    </div>
    <div class="table-wrap" style="margin-top:14px">
      <table class="report">
        <thead><tr><th>ID</th><th class="name">Student</th><th>Days<br>played</th><th>Quizzes</th><th>Accuracy</th><th>Score</th>${dates.map((d) => `<th${d === today ? ' style="color:var(--brand)"' : ""}>${label(d)}</th>`).join("")}</tr></thead>
        <tbody>
          ${rows.length ? rows.map((r) => `<tr>
            <td><b>${esc(r.s.roll)}</b></td>
            <td class="name"><button class="btn ghost sm" data-student="${r.s.id}" style="padding:4px 6px;min-height:0;font-weight:700;color:var(--ink)">${esc(r.s.name)}</button><br><span class="small muted">${r.s.loginType === "email" ? "✉️" : "📱"} ${esc(r.s.contact)}</span>${r.s.pinResetUntil > Date.now() ? `<br><span class="pill medium">PIN reset open</span>` : r.s.resetRequestedAt ? `<br><span class="pill hard">Asks for PIN reset</span>` : ""}</td>
            <td>${r.daysPlayed}/${dates.length}</td><td>${r.quizzes}</td><td>${r.questions ? r.accuracy + "%" : "—"}</td><td>${r.score}</td>
            ${dates.map((d) => {
              const c = cell[`${r.s.id}|${d}`];
              return c ? `<td class="played" data-s="${r.s.id}" data-d="${d}">${c.score}<br><span class="small">${pct(c.correct, c.questions)}%</span></td>` : `<td class="not">—</td>`;
            }).join("")}
          </tr>`).join("") : `<tr><td class="name" colspan="${6 + dates.length}">No students yet.</td></tr>`}
        </tbody>
      </table>
    </div>
    <div id="detail"></div>`;

  document.getElementById("filters").onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    search = f.get("q") || "";
    sortBy = f.get("sort");
    const from = f.get("from"), to = f.get("to");
    if (from !== range.from || to !== range.to) { range = { from, to }; load(); } else render();
  };
  document.getElementById("csvBtn").onclick = () => download("csv");
  document.getElementById("jsonBtn").onclick = () => download("json");
  document.querySelectorAll("[data-student]").forEach((b) => b.onclick = () => studentPanel(+b.dataset.student));
  document.querySelectorAll("td.played").forEach((td) => td.onclick = () => {
    const s = data.students.find((x) => x.id === +td.dataset.s);
    const c = cell[`${td.dataset.s}|${td.dataset.d}`];
    document.getElementById("detail").innerHTML = `<div class="card" style="margin-top:14px">
      <h3>ID ${esc(s.roll)} · ${esc(s.name)} · ${esc(td.dataset.d)}</h3>
      <p>Quizzes: <b>${c.quizzes}</b> · Questions: <b>${c.questions}</b> · Correct: <b>${c.correct}</b> (${pct(c.correct, c.questions)}%)<br>
      Total score: <b>${c.score}</b> of ${c.maxScore} · Best quiz score: <b>${c.bestScore}</b> · Time: <b>${Math.round(c.seconds / 60)} min</b></p>
      <p class="small muted">Download the CSV for each quiz: chapter, mode, difficulty and time.</p></div>`;
    document.getElementById("detail").scrollIntoView({ behavior: "smooth" });
  });
}

function studentPanel(id) {
  const s = data.students.find((x) => x.id === id);
  const open = s.pinResetUntil > Date.now();
  const box = document.getElementById("detail");
  box.innerHTML = `<div class="card" style="margin-top:14px">
    <h3>ID ${esc(s.roll)} · ${esc(s.name)}</h3>
    <p class="small muted">${s.loginType === "email" ? "Email" : "Mobile"}: <b>${esc(s.contact)}</b> · Registered on ${esc(String(s.createdAt).slice(0, 10))}.</p>
    ${s.resetRequestedAt && !open ? `<div class="alert error">This student asked for a PIN reset on ${esc(new Date(s.resetRequestedAt).toLocaleString("en-IN"))}.</div><br>` : ""}
    ${open ? `<div class="alert info">PIN reset is open until ${esc(new Date(s.pinResetUntil).toLocaleString("en-IN"))}. Tell the student to choose <b>Returning student</b> and sign in with <b>${esc(s.contact)}</b> and a new 4-digit PIN.</div>` : ""}
    <p class="small">Forgot PIN? Click <b>Reset PIN</b>. For the next 24 hours, the student signs in with the same mobile number or email and a new PIN, and that PIN is saved. The ID and all results stay.</p>
    <button class="btn accent sm" id="resetBtn">${open ? "Reset PIN again" : "Reset PIN"}</button>
    <span id="resetMsg" class="small" style="margin-left:8px"></span>
  </div>`;
  document.getElementById("resetBtn").onclick = async () => {
    if (!confirm(`Reset the PIN for ID ${s.roll}, ${s.name} (${s.contact})?`)) return;
    try {
      const res = await call("/api/admin/reset-pin", { method: "POST", body: JSON.stringify({ studentId: s.id }) });
      const out = await res.json();
      s.pinResetUntil = out.until;
      render();
      studentPanel(s.id);
    } catch (e) { document.getElementById("resetMsg").textContent = e.message; }
  };
  box.scrollIntoView({ behavior: "smooth" });
}

async function download(format) {
  try {
    const res = await call(`/api/admin/export?format=${format}&from=${range.from}&to=${range.to}`);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `english-in-action-results-${range.from}-to-${range.to}.${format}`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch (e) { alert(e.message); }
}

document.getElementById("lockBtn").onclick = () => { sessionStorage.removeItem("eia.adminPin"); pin = ""; viewPin(); };
if (pin) load(); else viewPin();
