import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, fmtDate, fmtShort, fmtTime, empty, cap, modal } from '../ui.js';

export default async function render(el, ctx) {
  let tab = ctx.query.get('tab') || 'mine';
  const isMgr = S.me.isManager;
  mount(el, html`<div class="page-head"><h1>Attendance</h1></div>
    <div class="tabs" role="tablist">
      <button role="tab" data-tab="mine" class="${tab === 'mine' ? 'on' : ''}">My attendance</button>
      ${isMgr ? html`<button role="tab" data-tab="staff" class="${tab === 'staff' ? 'on' : ''}">Staff today</button>` : ''}
    </div>
    <div id="tabbody"></div>`);
  let body = $('#tabbody', el);
  const show = () => {
    const f = body.cloneNode(false); body.replaceWith(f); body = f;
    return ({ mine, staff }[tab])(body, ctx);
  };
  on(el, 'click', '[data-tab]', (_e, b) => { tab = b.dataset.tab; $$('[data-tab]', el).forEach((x) => x.classList.toggle('on', x === b)); show(); });
  show();
}

// ---------------------------------------------------------------- my attendance
async function mine(body) {
  const me = await api.get('/attendance/me');
  const cfg = await api.get('/attendance/config').catch(() => ({ check_in_time: '09:30' }));
  const month = await api.get('/attendance/month');
  const isLate = me.check_in && me.check_in > cfg.check_in_time;
  // Group month entries by week
  const ym = me.date.slice(0, 7);
  const holidays = new Map((S.boot.holidays || []).filter((h) => String(h.date).startsWith(ym)).map((h) => [Number(String(h.date).slice(8, 10)), h.name]));
  const cal = [];
  for (let d = 1; d <= 31; d++) {
    const day = month.find((m) => Number(m.date.slice(8)) === d);
    cal.push(day || { date: null, status: null });
  }
  mount(body, html`<div class="stack">
    <div class="card" style="text-align:center">
      <h2>${fmtDate(me.date)}</h2>
      <div style="font-size:2rem;margin:.3rem 0">${me.check_in ? icon('check') : icon('x')}</div>
      <div style="font-size:1.2rem;font-weight:600">${me.status ? cap(me.status) : 'Not marked yet'}</div>
      ${me.check_in ? html`<div class="muted small">Check-in: <b class="${isLate ? 'late' : ''}">${fmtTime(me.check_in)}</b>${isLate ? html` <span class="chip warn">Late (after ${cfg.check_in_time})</span>` : ''}</div>` : ''}
      ${me.check_out ? html`<div class="muted small">Check-out: ${fmtTime(me.check_out)}</div>` : ''}
      <div class="row" style="justify-content:center;gap:.5rem;margin-top:.8rem">
        ${!me.check_in ? html`<button class="btn primary" id="checkin">${icon('check')} Check in</button>` : ''}
        ${me.check_in && !me.check_out ? html`<button class="btn" id="checkout">${icon('x')} Check out</button>` : ''}
      </div>
      <div class="row small muted" style="justify-content:center;margin-top:.5rem;gap:.3rem">
        <span class="dot ok"></span> On time &nbsp;
        <span class="dot warn"></span> Late (after ${cfg.check_in_time}) &nbsp;
        <span class="dot info"></span> On leave
      </div>
    </div>

    <div class="card"><h2>This month</h2>
      <div class="cal-grid">${cal.map((d, i) => {
        if (holidays.has(i + 1)) return html`<div class="cal-cell holiday" title="Public holiday: ${holidays.get(i + 1)}">${i + 1}</div>`;
        if (!d.date) return html`<div class="cal-cell muted">${i + 1}</div>`;
        const isLateDay = d.check_in && d.check_in > cfg.check_in_time;
        const cls = isLateDay ? 'warn' : d.status === 'present' ? 'ok' : d.status === 'absent' ? 'bad' : d.status === 'half_day' ? 'warn' : '';
        return html`<div class="cal-cell ${cls}" title="${fmtDate(d.date)}: ${isLateDay ? 'Late (' + fmtTime(d.check_in) + ')' : cap(d.status || '—')}">${Number(d.date.slice(8))}</div>`;
      })}</div>
      <div class="row small muted" style="margin-top:.5rem;gap:.3rem">
        <span class="dot ok"></span> On time &nbsp;
        <span class="dot warn"></span> Late &nbsp;
        <span class="dot bad"></span> Absent &nbsp;
        <span class="dot holiday"></span> Public holiday
      </div>
      ${holidays.size ? html`<div class="small" style="margin-top:.5rem"><b>Public holidays this month:</b> ${[...holidays].map(([day, name]) => `${day} – ${name}`).join(', ')}</div>` : ''}
    </div>
  </div>`);

  const openCheckModal = (kind, label) => {
    const now = new Date();
    const def = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    modal({
      title: label,
      submit: 'Save',
      body: html`<p class="small muted" style="margin-top:0">The current time is <b>${def}</b>. Change it only if you are logging for a different time.</p>
        <label class="field"><span class="label">Time (HH:MM)</span><input type="time" name="time" value="${def}" style="width:auto;min-width:160px"></label>`,
      onSubmit: async (data, _f, close) => {
        const time = data.time?.trim();
        if (!time || !/^\d{2}:\d{2}$/.test(time)) { toast('Please enter a valid time (HH:MM).', 'bad'); return; }
        try {
          const r = await api.post('/attendance/' + kind, { time });
          toast(label + ' at ' + r[kind === 'check-in' ? 'check_in' : 'check_out'].slice(0, 5), 'ok');
          close(); mine(body);
        } catch (ex) { toast(ex.message, 'bad'); }
      }
    });
  };
  $('#checkin', body)?.addEventListener('click', () => openCheckModal('check-in', 'Check in'));
  $('#checkout', body)?.addEventListener('click', () => openCheckModal('check-out', 'Check out'));
}

// ---------------------------------------------------------------- staff today
async function staff(body) {
  const rows = await api.get('/attendance/staff');
  const cfg = await api.get('/attendance/config').catch(() => ({ check_in_time: '09:30' }));
  const checkInTime = cfg.check_in_time;
  mount(body, html`<div class="card flush">
    <div class="table-wrap" style="border:0"><table><thead><tr><th>Staff</th><th>Status</th><th>Check-in</th><th>Check-out</th><th>Hours</th></tr></thead><tbody>
    ${rows.map((r) => {
      const isLate = r.check_in && r.check_in > checkInTime;
      const status = isLate ? 'Late' : r.att_status === 'present' && r.check_in ? 'Present' : r.att_status === 'half_day' ? 'Half day' : r.leave_status === 'approved' ? 'On leave' : r.wfh_status === 'approved' ? 'WFH' : r.att_status === 'absent' ? 'Absent' : 'Not marked';
      const statusCls = isLate ? 'warn' : r.leave_status === 'approved' ? 'info' : r.wfh_status === 'approved' ? 'primary' : r.att_status === 'present' ? 'ok' : r.att_status === 'half_day' ? 'warn' : 'warn';
      const hours = r.check_in && r.check_out ? (() => {
        const [hi, mi] = r.check_in.split(':').map(Number);
        const [ho, mo] = r.check_out.split(':').map(Number);
        return ((ho * 60 + mo) - (hi * 60 + mi)) / 60;
      })() : null;
      return html`<tr><td><b>${r.name}</b>${r.designation ? html`<div class="tiny muted">${r.designation}</div>` : ''}</td>
        <td><span class="chip ${statusCls}">${status}</span></td>
        <td>${r.check_in ? html`<span class="${isLate ? 'late' : ''}">${fmtTime(r.check_in)}</span>` : '—'}</td>
        <td>${r.check_out ? fmtTime(r.check_out) : '—'}</td>
        <td>${hours !== null ? hours.toFixed(1) + 'h' : '—'}</td></tr>`;
    })}</tbody></table></div></div>
    <div class="row small muted" style="padding:.5rem 1rem;gap:.3rem">
      <span class="dot ok"></span> On time &nbsp;
      <span class="dot warn"></span> Late (after ${checkInTime}) &nbsp;
      <span class="dot info"></span> On leave &nbsp;
      <span>${fmtDate(rows[0]?.date || S.boot.today)} · ${rows.filter((r) => r.check_in).length} of ${rows.length} checked in</span>
    </div>`);
}