// Ringtone for critical alerts (generated with Web Audio, no sound file needed) and web-push subscription.
import { api } from './api.js';

let ac = null;
export function unlockAudio() {
  try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch { /* audio not available */ }
}
function beep(freq, start, dur, vol = 0.35) {
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = 'sine'; o.frequency.value = freq; o.connect(g); g.connect(ac.destination);
  g.gain.setValueAtTime(0.0001, ac.currentTime + start);
  g.gain.exponentialRampToValueAtTime(vol, ac.currentTime + start + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + start + dur);
  o.start(ac.currentTime + start); o.stop(ac.currentTime + start + dur + 0.05);
}
/** Phone-style double ring, repeated. */
export function ring(times = 3) {
  try { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.([300, 150, 300, 150, 300]); } catch { /* ignore */ }
  document.body.dataset.lastRing = String(Date.now()); // lets tests and support staff confirm that a critical alert fired
  unlockAudio(); if (!ac || ac.state !== 'running') return false;
  for (let i = 0; i < times; i++) { const t = i * 1.4; beep(880, t, 0.28); beep(660, t + 0.32, 0.28); beep(880, t + 0.64, 0.28); beep(660, t + 0.96, 0.28); }
  return true;
}

const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map((c) => c.charCodeAt(0))); };
/** Ask permission and register this phone/browser for push alerts (needs VAPID keys on the server). */
export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('This browser does not support phone alerts. On iPhone, add the app to the Home Screen first.');
  const { key } = await api.get('/push/key');
  if (!key) throw new Error('Phone alerts are not set up on the server yet (VAPID keys missing).');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permission was not given. Allow notifications in the browser settings.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) }));
  await api.post('/push/subscribe', sub.toJSON());
  return true;
}
