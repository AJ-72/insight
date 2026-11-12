export class ApiError extends Error { constructor(msg, status, details) { super(msg); this.status = status; this.details = details; } }

async function call(method, path, body) {
  const opt = { method, headers: { 'X-Requested-With': 'insight' }, credentials: 'same-origin' };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let res;
  try { res = await fetch('/api' + path, opt); } catch { throw new ApiError('No internet connection. Please check and try again.', 0); }
  const isJson = (res.headers.get('content-type') || '').includes('json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('insight:signed-out'));
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.details);
  }
  return data;
}
export const api = {
  get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b = {}) => call('PUT', p, b), patch: (p, b = {}) => call('PATCH', p, b), del: (p) => call('DELETE', p),
  upload: (p, file) => { const f = new FormData(); f.append('file', file); return call('POST', p, f); },
};
