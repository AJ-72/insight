import { api } from '../api.js';
import { S, html, mount, $, toast, formHtml, field, fmtDate, readForm, avatar } from '../ui.js';
import { ring, unlockAudio, enablePush } from '../alerts.js';

export default async function render(el) {
  const me = S.me; const ch = S.boot.channels;
  mount(el, html`<div class="page-head"><div class="row">${avatar(me.name)}<div><h1 style="margin:0">${me.name}</h1><div class="muted">${me.designation || ''}${me.department ? ' · ' + me.department : ''}</div></div></div><a class="btn" href="#/people/me">See my work summary</a></div>
  <div class="grid g2" style="align-items:start"><form id="pf" class="card stack"><h2>My contact details</h2>
    <dl class="kv"><dt>Email</dt><dd>${me.email}</dd><dt>Joined</dt><dd>${fmtDate(me.joining_date)}</dd></dl>
    ${formHtml([{ name: 'phone', label: 'Phone', type: 'tel' }, { name: 'whatsapp', label: 'WhatsApp number', type: 'tel', help: 'Reminders are sent to this number.' }, { name: 'emergency_contact', label: 'Emergency contact' }, { name: 'address', label: 'Address' }], me)}
    <h3>How should we remind you?</h3>
    ${field({ name: 'notify_inapp', label: 'In-app and phone alerts (ringtone for critical items)', type: 'check' }, me.notify_inapp)}${field({ name: 'notify_whatsapp', label: 'WhatsApp messages', type: 'check' }, me.notify_whatsapp)}${field({ name: 'notify_email', label: 'Email', type: 'check' }, me.notify_email)}
    <div id="err" class="banner bad hide"></div><button class="btn primary" type="submit">Save</button></form>
  <div class="stack"><div class="card stack"><h2>Phone alerts and ringtone</h2>
    <p class="muted" style="margin:0">Critical alerts (for example a very late task or an urgent approval) play a ringtone while this app is open. Install the app and allow phone alerts to be notified when it is closed.</p>
    <div class="row"><button class="btn" id="snd">🔔 Test ringtone</button><button class="btn primary" id="push" ${ch.push ? '' : 'disabled'}>Turn on phone alerts</button></div>
    ${ch.push ? '' : html`<div class="banner warn">Phone push is not set up on the server yet. In-app alerts and the ringtone still work while the app is open.</div>`}
    <div class="small muted"><b>Install on your phone:</b> Android – menu ⋮ → “Install app”. iPhone – Share → “Add to Home Screen”. Then open it from the home screen.</div></div></div></div>`);
  $('#snd', el).onclick = () => { unlockAudio(); if (!ring(1)) toast('Sound is blocked. Tap the page once and try again, and check your phone is not on silent.', 'bad'); };
  $('#push', el).onclick = async () => { try { await enablePush(); toast('Phone alerts are on for this device', 'ok'); } catch (e) { toast(e.message, 'bad'); } };
  $('#pf', el).onsubmit = async (e) => { e.preventDefault(); const d = readForm(e.target); const err = $('#err', el); err.classList.add('hide'); try { await api.patch('/me', d); toast('Saved', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); } catch (ex) { err.textContent = ex.message; err.classList.remove('hide'); } };
}
