import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { HttpError } from './errors.js';

const PARAMS = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
// Cada cálculo usa cerca de 32 MB: poucos por vez, com fila limitada.
let running = 0;
const waiting = [];
async function derive(pwd, salt, params) {
  if (running >= 3) {
    if (waiting.length >= 40) throw new HttpError(503, 'Servidor ocupado. Tente novamente em instantes.');
    await new Promise((resolve) => waiting.push(resolve));
  } else running++;
  try {
    return await new Promise((resolve, reject) => scrypt(pwd.normalize('NFKC'), salt, 32, params, (e, k) => (e ? reject(e) : resolve(k))));
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

export async function hashPassword(pwd) {
  const salt = randomBytes(16);
  const key = await derive(pwd, salt, PARAMS);
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pwd, stored) {
  const [, N, r, p, salt, key] = stored.split('$');
  const expected = Buffer.from(key, 'base64');
  const actual = await derive(pwd, Buffer.from(salt, 'base64'), { N: +N, r: +r, p: +p, maxmem: PARAMS.maxmem });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (v) => createHash('sha256').update(v).digest('hex');
export const temporaryPassword = () => `Rural-${randomBytes(9).toString('base64url')}-7`;

// Limite de tentativas em memória (suficiente para uma única instância do app).
export function createLimiter() {
  const hits = new Map();
  const get = (key, now) => {
    const e = hits.get(key);
    return e && e.reset > now ? e : null;
  };
  const tooMany = () => new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
  return {
    check(key, max) {
      const e = get(key, Date.now());
      if (e && e.count >= max) throw tooMany();
    },
    add(key, windowMs) {
      const now = Date.now();
      const e = get(key, now);
      if (e) e.count++;
      else {
        if (hits.size > 20000) {
          for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
          while (hits.size > 20000) hits.delete(hits.keys().next().value);
        }
        hits.set(key, { count: 1, reset: now + windowMs });
      }
    },
    consume(key, max, windowMs) {
      this.check(key, max);
      this.add(key, windowMs);
    },
    clear: (key) => hits.delete(key),
  };
}

export function securityHeaders(production) {
  const headers = {
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (production) headers['Strict-Transport-Security'] = 'max-age=31536000';
  return headers;
}
