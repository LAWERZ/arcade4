const API = 'https://rtc.live.cloudflare.com/v1/turn/keys/';
const TTL = 6 * 3600;
const URL_RE = /^(stun|turns?):[a-z0-9.-]{1,253}(:\d{1,5})?(\?transport=(udp|tcp))?$/i;
const KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
}

function reply(status, body, origin) {
  const h = new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    Vary: 'Origin',
  });
  if (origin) {
    h.set('Access-Control-Allow-Origin', origin);
    h.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    h.set('Access-Control-Max-Age', '600');
  }
  return new Response(body == null ? null : JSON.stringify(body), { status, headers: h });
}

export function sanitizeIce(data) {
  const raw = data && data.iceServers;
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const out = [];
  for (const s of list.slice(0, 8)) {
    if (!s || typeof s !== 'object') continue;
    const urls = (Array.isArray(s.urls) ? s.urls : [s.urls])
      .filter(u => typeof u === 'string' && URL_RE.test(u) && !/:53(\?|$)/.test(u))
      .slice(0, 12);
    if (!urls.length) continue;
    const o = { urls };
    if (typeof s.username === 'string' && typeof s.credential === 'string' && s.username.length < 1024 && s.credential.length < 1024) {
      o.username = s.username;
      o.credential = s.credential;
    }
    out.push(o);
  }
  return out;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin');
    const ok = origin && allowedOrigins(env).includes(origin) ? origin : null;

    if (url.pathname !== '/ice') return reply(404, { error: 'not_found' }, ok);
    if (req.method === 'OPTIONS') return ok ? reply(204, null, ok) : reply(403, null, null);
    if (req.method !== 'GET') return reply(405, { error: 'method_not_allowed' }, ok);
    if (!ok) return reply(403, { error: 'forbidden' }, null);

    if (env.LIMITER) {
      const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.LIMITER.limit({ key: ip });
      if (!success) return reply(429, { error: 'too_many_requests' }, ok);
    }

    if (!KEY_RE.test(env.TURN_KEY_ID || '') || !env.TURN_KEY_API_TOKEN) return reply(500, { error: 'unavailable' }, ok);

    let data;
    try {
      const r = await fetch(`${API}${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TTL }),
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) return reply(502, { error: 'unavailable' }, ok);
      data = await r.json();
    } catch {
      return reply(502, { error: 'unavailable' }, ok);
    }

    const iceServers = sanitizeIce(data);
    if (!iceServers.length) return reply(502, { error: 'unavailable' }, ok);
    return reply(200, { iceServers, ttl: TTL }, ok);
  },
};
