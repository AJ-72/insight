import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, confirmBox, field, formHtml, fmtDate, empty, avatar, personOptions, projectOptions, qs, cap, debounce, raw } from '../ui.js';

const TYPES = [['volunteer', 'Volunteer'], ['parent', 'Parent'], ['beneficiary', 'Beneficiary / child'], ['partner', 'Partner'], ['community', 'Community member'], ['donor', 'Donor'], ['other', 'Other']];

export default async function render(el, ctx) {
  const f = { project: '', person_type: '', employee: '', from: '', to: '', q: '' };
  mount(el, html`<div class="page-head"><div><h1>Stories</h1><div class="muted small">Stories from volunteers, parents, children and partners</div></div><button class="btn primary" id="new">${icon('plus')} Record a story</button></div>
    <div class="toolbar"><input type="search" id="q" placeholder="Search stories" aria-label="Search"><select id="project" aria-label="Project"><option value="">All projects</option>${projectOptions().map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select>
      <select id="person_type" aria-label="Person type"><option value="">All people</option>${TYPES.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select>
      ${S.me.isManager ? html`<select id="employee" aria-label="Recorded by"><option value="">Anyone</option>${personOptions().map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select>` : ''}<input type="date" id="from" aria-label="From"><input type="date" id="to" aria-label="To"><a class="btn sm" href="#/reports/stories?back=stories">${icon('reports')} Report</a></div>
    <div id="res"><div class="spinner"></div></div>`);
  const load = async () => { try { const rows = await api.get('/stories' + qs(f)); mount($('#res', el), rows.length ? html`<div class="grid g2">${rows.map((s) => html`<div class="card click" data-open="${s.id}" style="cursor:pointer" tabindex="0" role="button"><div class="row between"><span class="chip primary">${TYPES.find((t) => t[0] === s.person_type)?.[1]}</span><span class="small muted">${fmtDate(s.story_date)}</span></div>
      <h3 style="margin-top:.5rem">${s.title}</h3><p style="margin:.2rem 0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${s.story}</p>${s.quote ? html`<p class="small" style="font-style:italic;color:var(--primary)">“${s.quote}”</p>` : ''}
      <div class="meta small muted row">${s.project_name ? html`<span>${s.project_name}</span>` : ''}${s.place ? html`<span>${s.place}</span>` : ''}<span>by ${s.recorded_by_name}</span>${s.photos > 0 ? html`<span>${icon('clip')} ${s.photos}</span>` : ''}${s.consent ? html`<span class="chip ok">Consent</span>` : html`<span class="chip warn">No consent</span>`}</div></div>`)}</div>` : empty('No stories yet', 'Record a story after you meet volunteers, parents or children.')); } catch (e) { mount($('#res', el), html`<div class="card empty">${e.message}</div>`); } };
  el.addEventListener('input', debounce((e) => { if (e.target.id === 'q') { f.q = e.target.value; load(); } }));
  el.addEventListener('change', (e) => { if (e.target.id in f && e.target.id !== 'q') { f[e.target.id] = e.target.value; load(); } });
  on(el, 'click', '[data-open]', (_e, c) => openStory(Number(c.dataset.open), ctx));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.open) openStory(Number(e.target.dataset.open), ctx); });
  $('#new', el).onclick = () => storyForm(null, ctx);
  load();
  if (ctx.query.get('open')) openStory(Number(ctx.query.get('open')), ctx);
}

export async function storyForm(s, ctx, preset = {}) {
  const meetings = await api.get('/meetings');
  modal({ title: s ? 'Edit story' : 'Record a story', wide: true, submit: 'Save story', body: html`${formHtml([
    { name: 'title', label: 'Short title', required: true, full: true, placeholder: 'e.g. A mother asks for evening classes' },
    { name: 'story_date', label: 'Date', type: 'date', required: true }, { name: 'person_type', label: 'Who is the story about?', type: 'select', required: true, options: TYPES.map(([v, l]) => ({ v, l })) },
    { name: 'person_name', label: 'Name (optional)', help: 'Use a changed name if there is no consent.' }, { name: 'place', label: 'Place / village' },
    { name: 'project_id', label: 'Project', type: 'select', options: projectOptions() }, { name: 'meeting_id', label: 'Linked meeting (optional)', type: 'select', options: meetings.map((m) => ({ v: m.id, l: `${m.title} (${fmtDate(m.meeting_date)})` })) },
    { name: 'story', label: 'The story', type: 'textarea', rows: 6, required: true, full: true, max: 10000 }, { name: 'quote', label: 'A memorable quote', full: true }, { name: 'outcome', label: 'Outcome / change seen', type: 'textarea', rows: 2, full: true }, { name: 'follow_up', label: 'Follow-up needed', type: 'textarea', rows: 2, full: true },
    { name: 'consent', label: 'The person (or guardian) agreed that we may use this story', type: 'check', full: true }], s || { story_date: new Date().toISOString().slice(0, 10), ...preset }, 2)}<div class="banner warn">Without consent, the name is hidden in reports and exports. Never record children’s full names.</div>`,
  onSubmit: async (d, _f, close) => { if (s) await api.patch(`/stories/${s.id}`, d); else { const r = await api.post('/stories', d); toast('Story saved. You can add photos now.', 'ok'); close(); (ctx?.refresh || (() => {}))(); return openStory(r.id, ctx); } close(); toast('Story saved', 'ok'); ctx?.refresh?.(); } });
}

async function openStory(id, ctx) {
  const s = await api.get(`/stories/${id}`);
  const imgs = s.attachments.filter((a) => a.mime.startsWith('image/'));
  const m = modal({ title: s.title, wide: true, body: html`<div class="row"><span class="chip primary">${TYPES.find((t) => t[0] === s.person_type)?.[1]}</span><span class="muted">${fmtDate(s.story_date)}</span>${s.project_name ? html`<span>${s.project_name}</span>` : ''}${s.place ? html`<span>· ${s.place}</span>` : ''}${s.consent ? html`<span class="chip ok">Consent given</span>` : html`<span class="chip warn">No consent recorded</span>`}</div>
    ${s.person_name ? html`<p class="small muted" style="margin-bottom:0">${s.consent ? s.person_name : 'Name hidden (no consent)'}</p>` : ''}
    <p style="white-space:pre-wrap">${s.story}</p>${s.quote ? html`<blockquote style="border-left:4px solid var(--primary);margin:1rem 0;padding:.2rem 1rem;color:var(--primary);font-style:italic">“${s.quote}”</blockquote>` : ''}
    <dl class="kv">${s.outcome ? html`<dt>Outcome</dt><dd style="white-space:pre-wrap">${s.outcome}</dd>` : ''}${s.follow_up ? html`<dt>Follow-up</dt><dd style="white-space:pre-wrap">${s.follow_up}</dd>` : ''}${s.meeting_title ? html`<dt>Meeting</dt><dd><a href="#/meetings/${s.meeting_id}" data-close>${s.meeting_title}</a></dd>` : ''}<dt>Recorded by</dt><dd>${s.recorded_by_name}</dd></dl>
    ${imgs.length ? html`<div class="grid g3" style="margin-top:.8rem">${imgs.map((a) => html`<a href="/api/files/${a.id}" target="_blank" rel="noopener"><img src="/api/files/${a.id}" alt="${a.filename}" style="width:100%;height:150px;object-fit:cover;border-radius:10px"></a>`)}</div>` : ''}
    ${s.attachments.filter((a) => !a.mime.startsWith('image/')).map((a) => html`<div><a href="/api/files/${a.id}" target="_blank" rel="noopener">${icon('clip')} ${a.filename}</a></div>`)}
    ${s.can_edit ? html`<hr><div class="row"><button class="btn sm" id="photo">${icon('clip')} Add photo / file</button><input type="file" id="file" class="hide" accept="image/*,.pdf"><button class="btn sm" id="edit">Edit</button><button class="btn sm danger" id="del">Delete</button></div><p class="small muted">Add photos only if the person agreed.</p>` : ''}` });
  $('#photo', m.el)?.addEventListener('click', () => $('#file', m.el).click());
  $('#file', m.el)?.addEventListener('change', async (e) => { const f = e.target.files[0]; if (!f) return; try { await api.upload(`/files/story/${id}`, f); toast('Added', 'ok'); m.close(); openStory(id, ctx); } catch (ex) { toast(ex.message, 'bad'); } });
  $('#edit', m.el)?.addEventListener('click', () => { m.close(); storyForm(s, ctx); });
  $('#del', m.el)?.addEventListener('click', async () => { if (await confirmBox('Delete this story and its photos?', { yes: 'Delete', danger: true })) { try { await api.del(`/stories/${id}`); m.close(); toast('Deleted'); ctx.refresh(); } catch (ex) { toast(ex.message, 'bad'); } } });
}
