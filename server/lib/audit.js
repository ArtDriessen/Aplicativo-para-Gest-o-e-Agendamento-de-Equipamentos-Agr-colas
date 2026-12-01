import { nowLocal } from './time.js';

export const audit = (ctx, action, detail = '', userId = ctx.user?.id ?? null, db = ctx.db) =>
  db.run('INSERT INTO audit_log (user_id, action, detail, ip, created_at) VALUES (?, ?, ?, ?, ?)',
    [userId, action, String(detail).slice(0, 500), ctx.ip.slice(0, 64), nowLocal()]);
