import { newToken, sha256 } from './security.js';

const IDLE_MS = 7 * 86400000;
const MAX_MS = 30 * 86400000;

const cookieName = (config) => (config.production ? '__Host-sid' : 'sid');
const cookie = (config, value, maxAge) =>
  `${cookieName(config)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.production ? '; Secure' : ''}`;

function readToken(req, config) {
  const name = `${cookieName(config)}=`;
  const part = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(name));
  const value = part?.slice(name.length);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

export async function startSession(ctx, userId) {
  const token = newToken();
  const now = Date.now();
  await endSession(ctx);
  await ctx.db.run('DELETE FROM sessions WHERE expires_at < ?', [now]);
  await ctx.db.run('INSERT INTO sessions (token_hash, user_id, last_seen, expires_at) VALUES (?, ?, ?, ?)', [sha256(token), userId, now, now + MAX_MS]);
  ctx.res.setHeader('Set-Cookie', cookie(ctx.config, token, MAX_MS / 1000));
}

export async function endSession(ctx) {
  const token = readToken(ctx.req, ctx.config);
  if (token) await ctx.db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
  ctx.res.setHeader('Set-Cookie', cookie(ctx.config, '', 0));
}

export async function currentUser(ctx) {
  const token = readToken(ctx.req, ctx.config);
  if (!token) return null;
  const hash = sha256(token);
  const now = Date.now();
  const [row] = await ctx.db.query(
    `SELECT u.id, u.name, u.email, u.role, u.status, u.must_change_password, s.last_seen, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, [hash]);
  if (!row) return null;
  if (row.status !== 'ativo' || Number(row.expires_at) < now || now - Number(row.last_seen) > IDLE_MS) {
    await ctx.db.run('DELETE FROM sessions WHERE token_hash = ?', [hash]);
    return null;
  }
  if (now - Number(row.last_seen) > 60000) await ctx.db.run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', [now, hash]);
  return { id: row.id, name: row.name, email: row.email, role: row.role, mustChangePassword: !!row.must_change_password, tokenHash: hash };
}
