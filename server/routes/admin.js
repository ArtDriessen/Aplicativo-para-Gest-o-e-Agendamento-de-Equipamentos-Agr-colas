import { HttpError } from '../lib/errors.js';
import * as v from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { hashPassword, temporaryPassword } from '../lib/security.js';
import { nowLocal, addDays, daysBetween } from '../lib/time.js';

// Evita que o Excel interprete um texto digitado por alguém como fórmula.
export function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

async function usageReport(ctx) {
  const today = nowLocal().slice(0, 10);
  const from = v.date(ctx.query.get('from') || `${today.slice(0, 4)}-01-01`, 'Data inicial');
  const to = v.date(ctx.query.get('to') || `${today.slice(0, 4)}-12-31`, 'Data final');
  const range = [`${from} 00:00`, `${addDays(to, 1)} 00:00`];
  const equipment = await ctx.db.query('SELECT id, name FROM equipment ORDER BY name');
  const res = await ctx.db.query('SELECT * FROM reservations WHERE start_at >= ? AND start_at < ?', range);
  const mnt = await ctx.db.query("SELECT * FROM maintenance WHERE status = 'concluida' AND start_at >= ? AND start_at < ?", range);
  const rows = equipment.map((e) => {
    const mine = res.filter((r) => r.equipment_id === e.id);
    const used = mine.filter((r) => r.status === 'concluida');
    const sum = (list, fn) => list.reduce((t, r) => t + fn(r), 0);
    return {
      name: e.name,
      completed: used.length,
      hours: sum(used.filter((r) => r.mode === 'hora'), (r) => r.quantity),
      days: sum(used.filter((r) => r.mode === 'dia'), (r) => daysBetween(r.start_at.slice(0, 10), r.end_at.slice(0, 10))),
      usedHours: sum(used, (r) => r.used_hours_tenths || 0) / 10,
      paidCents: sum(mine.filter((r) => r.payment_status === 'pago'), (r) => r.total_cents),
      pendingCents: sum(mine.filter((r) => ['pendente', 'analise'].includes(r.payment_status) && ['confirmada', 'concluida'].includes(r.status)), (r) => r.total_cents),
      maintenanceCents: sum(mnt.filter((m) => m.equipment_id === e.id), (m) => m.cost_cents),
    };
  });
  return { from, to, rows };
}

export default [
  ['GET', '/api/admin/summary', 'admin', async (ctx) => {
    const count = async (sql, p = []) => (await ctx.db.query(sql, p))[0].total;
    const now = nowLocal();
    return {
      pendingMembers: await count("SELECT COUNT(*) AS total FROM users WHERE status = 'pendente'"),
      pendingReservations: await count("SELECT COUNT(*) AS total FROM reservations WHERE status = 'pendente' AND end_at > ?", [now]),
      openMaintenance: await count("SELECT COUNT(*) AS total FROM maintenance WHERE status = 'agendada'"),
      refunds: await count("SELECT COUNT(*) AS total FROM reservations WHERE payment_status = 'estornar'"),
      receivableCents: await count("SELECT COALESCE(SUM(total_cents), 0) AS total FROM reservations WHERE payment_status IN ('pendente','analise') AND status IN ('confirmada','concluida')"),
      pendingPayments: await count("SELECT COUNT(*) AS total FROM payments WHERE status = 'analise'"),
    };
  }],

  ['GET', '/api/admin/members', 'admin', async (ctx) => {
    const rows = await ctx.db.query("SELECT id, name, cpf, email, phone, locality, role, status, created_at FROM users ORDER BY CASE status WHEN 'pendente' THEN 0 ELSE 1 END, name");
    return {
      members: rows.map((u) => ({
        id: u.id, name: u.name, email: u.email, phone: u.phone, locality: u.locality, role: u.role, status: u.status,
        cpf: u.cpf ? `***.${u.cpf.slice(3, 6)}.${u.cpf.slice(6, 9)}-**` : null, createdAt: u.created_at,
      })),
    };
  }],

  // CPF completo só sob pedido, com registro em auditoria.
  ['POST', '/api/admin/members/:id', 'admin', async (ctx) => {
    const memberId = v.id(ctx.params.id);
    const action = v.oneOf(ctx.body.action, 'Ação', ['approve', 'reject', 'block', 'unblock', 'promote', 'demote', 'resetPassword', 'showCpf']);
    if (memberId === ctx.user.id && action !== 'showCpf') throw new HttpError(409, 'Você não pode fazer essa ação na própria conta.');
    const deny = () => { throw new HttpError(409, 'Ação não permitida para a situação atual.'); };
    const result = { ok: true };
    if (action === 'resetPassword') result.temporaryPassword = temporaryPassword();
    const hash = result.temporaryPassword && (await hashPassword(result.temporaryPassword));
    await ctx.db.transaction(async (tx) => {
      // Trava as duas contas em ordem e relê: dois administradores não conseguem se remover ao mesmo tempo.
      for (const userId of [ctx.user.id, memberId].sort((x, y) => x - y)) await tx.lockRow('users', userId);
      const [actor] = await tx.query('SELECT role, status FROM users WHERE id = ?', [ctx.user.id]);
      if (actor?.role !== 'admin' || actor.status !== 'ativo') throw new HttpError(403, 'Acesso restrito à administração.');
      const [u] = await tx.query('SELECT * FROM users WHERE id = ?', [memberId]);
      if (!u) throw new HttpError(404, 'Associado não encontrado.');
      const update = (sql, p = []) => tx.run(`UPDATE users SET ${sql} WHERE id = ?`, [...p, u.id]);
      const logout = () => tx.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
      if (action === 'approve') { if (u.status !== 'pendente') deny(); await update("status = 'ativo'"); }
      else if (action === 'reject') { if (u.status !== 'pendente') deny(); await tx.run('DELETE FROM users WHERE id = ?', [u.id]); }
      else if (action === 'block') { if (u.status !== 'ativo') deny(); await update("status = 'bloqueado'"); await logout(); }
      else if (action === 'unblock') { if (u.status !== 'bloqueado') deny(); await update("status = 'ativo'"); }
      else if (action === 'promote') { if (u.status !== 'ativo' || u.role === 'admin') deny(); await update("role = 'admin'"); await logout(); }
      else if (action === 'demote') { if (u.role !== 'admin') deny(); await update("role = 'associado'"); await logout(); }
      else if (action === 'resetPassword') {
        if (u.status !== 'ativo') deny();
        await update('password_hash = ?, must_change_password = 1', [hash]);
        await logout();
      } else result.cpf = u.cpf;
      await audit(ctx, `associado_${action}`, `usuário ${u.id}`, ctx.user.id, tx);
    });
    return result;
  }],

  ['GET', '/api/admin/reports', 'admin', usageReport],

  ['GET', '/api/admin/reports.csv', 'admin', async (ctx) => {
    const { from, to, rows } = await usageReport(ctx);
    const money = (c) => (c / 100).toFixed(2).replace('.', ',');
    const head = ['Equipamento', 'Usos concluídos', 'Horas reservadas', 'Dias reservados', 'Horas trabalhadas', 'Recebido (R$)', 'A receber (R$)', 'Manutenção (R$)'];
    const lines = [head, ...rows.map((r) => [r.name, r.completed, r.hours, r.days, String(r.usedHours).replace('.', ','), money(r.paidCents), money(r.pendingCents), money(r.maintenanceCents)])];
    await audit(ctx, 'relatorio_exportado', `${from} a ${to}`);
    ctx.res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="apagroh-${from}-a-${to}.csv"`, 'Cache-Control': 'no-store' });
    ctx.res.end(`\ufeff${lines.map((l) => l.map(csvCell).join(';')).join('\r\n')}\r\n`);
  }],

  ['GET', '/api/admin/audit', 'admin', async (ctx) => {
    const rows = await ctx.db.query('SELECT a.*, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200');
    return { entries: rows.map((a) => ({ id: a.id, user: a.name, action: a.action, detail: a.detail, ip: a.ip, at: a.created_at })) };
  }],
];
