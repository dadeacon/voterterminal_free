let onSignedOut = null;
export const setSignedOut = fn => { onSignedOut = fn; };

async function send(method, path, body, token) {
  let r;
  try {
    r = await fetch('/api' + path, { method, body: body && JSON.stringify(body),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch { throw new Error('We could not reach the server. Check your connection and try again.'); }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && path.startsWith('/admin/') && path !== '/admin/login') onSignedOut?.();
    throw Object.assign(new Error(j.error || 'Something went wrong. Please try again.'), { code: j.code });
  }
  return r;
}
export const api = async (method, path, body, token) => (await send(method, path, body, token)).json();
const KEY = 'vtFreeAdmin';
export const session = { get: () => localStorage.getItem(KEY), set: t => localStorage.setItem(KEY, t), clear: () => localStorage.removeItem(KEY) };
export const admin = (method, path, body) => api(method, '/admin' + path, body, session.get());
export async function download(path, filename) {
  const url = URL.createObjectURL(await (await send('GET', '/admin' + path, null, session.get())).blob());
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export const when = t => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
