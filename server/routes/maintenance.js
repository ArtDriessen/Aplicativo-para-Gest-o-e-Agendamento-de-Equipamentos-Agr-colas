import { HttpError } from '../lib/errors.js';
import * as v from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { nowLocal, addDays, daysBetween, atHour } from '../lib/time.js';
import { ACTIVE, cancelledPayment } from './reservations.js';

export default [
  ['GET', '/api/admin/maintenance', 'admin', async (ctx) => {
    const rows = await ctx.db.query(
      `SELECT m.*, e.name AS equipment_name FROM maintenance m JOIN equipment e ON e.id = m.equipment_id ORDER BY m.start_at DESC LIMIT 500`);
    return {
      maintenance: rows.map((m) => ({
        id: m.id, equipmentName: m.equipment_name, kind: m.kind, description: m.description,
        start: m.start_at, end: m.end_at, costCents: m.cost_cents, status: m.status,
      })),
    };
  }],

  ['POST', '/api/admin/maintenance', 'admin', async (ctx) => {
    const b = ctx.body;
    const equipmentId = v.id(b.equipmentId);
    const kind = v.oneOf(b.kind, 'Tipo', ['preventiva', 'corretiva']);
    const description = v.text(b.description, 'Descrição', { min: 3, max: 500 });
    const first = v.date(b.startDate, 'Data inicial');
    const last = v.date(b.endDate, 'Data final');
    const length = daysBetween(first, last);
    if (length < 0 || length > 365) throw new HttpError(400, 'Período de manutenção inválido.');
    const start = atHour(first, 0);
    const end = atHour(addDays(last, 1), 0);
    return ctx.db.transaction(async (tx) => {
      await tx.lockRow('equipment', equipmentId);
      const [e] = await tx.query('SELECT id FROM equipment WHERE id = ?', [equipmentId]);
      if (!e) throw new HttpError(404, 'Equipamento não encontrado.');
      const now = nowLocal();
      const conflicts = await tx.query(
        `SELECT r.id, r.start_at, r.end_at, r.payment_status, u.name FROM reservations r JOIN users u ON u.id = r.user_id
         WHERE r.equipment_id = ? AND r.status IN ${ACTIVE} AND r.start_at < ? AND r.end_at > ? AND r.end_at > ?`,
        [equipmentId, end, start, now]);
      // Uso em andamento não é cancelado automaticamente, para não apagar uma cobrança devida.
      if (conflicts.some((c) => c.start_at <= now)) {
        throw new HttpError(409, 'Há uma reserva em andamento nesse período. Conclua ou cancele essa reserva antes de agendar a manutenção.');
      }
      if (conflicts.length && b.cancelConflicts !== true) {
        throw new HttpError(409, 'Há reservas nesse período.', {
          conflicts: conflicts.map((c) => ({ id: c.id, userName: c.name, start: c.start_at, end: c.end_at })),
        });
      }
      for (const c of conflicts) {
        await tx.run("UPDATE reservations SET status = 'cancelada', payment_status = ?, admin_note = 'Cancelada por manutenção do equipamento', updated_at = ? WHERE id = ?",
          [cancelledPayment(c.payment_status), now, c.id]);
      }
      const r = await tx.run(
        `INSERT INTO maintenance (equipment_id, kind, description, start_at, end_at, cost_cents, status, created_at) VALUES (?, ?, ?, ?, ?, 0, 'agendada', ?)`,
        [equipmentId, kind, description, start, end, now]);
      await audit(ctx, 'manutencao_criada', `manutenção ${r.insertId}; reservas canceladas: ${conflicts.map((c) => c.id).join(',') || 'nenhuma'}`, ctx.user.id, tx);
      return { id: r.insertId, cancelled: conflicts.length };
    });
  }],

  ['POST', '/api/admin/maintenance/:id', 'admin', async (ctx) => {
    const maintenanceId = v.id(ctx.params.id);
    const status = v.oneOf(ctx.body.status, 'Situação', ['concluida', 'cancelada']);
    const cost = v.integer(ctx.body.costCents ?? 0, 'Custo', 0, 100_000_000);
    const r = await ctx.db.run("UPDATE maintenance SET status = ?, cost_cents = ? WHERE id = ? AND status = 'agendada'", [status, cost, maintenanceId]);
    if (!r.affected) throw new HttpError(409, 'Manutenção não encontrada ou já encerrada.');
    await audit(ctx, `manutencao_${status}`, `manutenção ${maintenanceId}`);
    return { ok: true };
  }],
];
