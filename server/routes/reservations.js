import { HttpError } from '../lib/errors.js';
import * as v from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { nowLocal, addDays, daysBetween, atHour } from '../lib/time.js';

export const ACTIVE = "('pendente','confirmada')";

// Trechos fixos de SQL: o pedido escolhe apenas o nome do filtro.
const FILTERS = {
  pendentes: "r.status = 'pendente'",
  confirmadas: "r.status = 'confirmada'",
  'a-receber': "r.payment_status = 'pendente' AND r.status IN ('confirmada','concluida')",
  'a-devolver': "r.payment_status = 'estornar'",
  todas: '',
};

export const shapeReservation = (r) => ({
  id: r.id, equipmentId: r.equipment_id, equipmentName: r.equipment_name, mode: r.mode,
  start: r.start_at, end: r.end_at, quantity: r.quantity, unitPriceCents: r.unit_price_cents, totalCents: r.total_cents,
  status: r.status, notes: r.notes, adminNote: r.admin_note,
  usedHours: r.used_hours_tenths === null ? null : r.used_hours_tenths / 10,
  paymentStatus: r.payment_status, paidMethod: r.paid_method, paidAt: r.paid_at,
  ...(r.user_name ? { userName: r.user_name, userPhone: r.user_phone } : {}),
});

// Período pedido, sempre calculado no servidor.
function period(body, config, today) {
  const mode = v.oneOf(body.mode, 'Tipo de reserva', ['hora', 'dia']);
  let start, end, quantity, firstDay;
  if (mode === 'hora') {
    firstDay = v.date(body.date, 'Data');
    const from = v.integer(body.startHour, 'Hora inicial', config.openHour, config.closeHour - 1);
    const to = v.integer(body.endHour, 'Hora final', from + 1, config.closeHour);
    [start, end, quantity] = [atHour(firstDay, from), atHour(firstDay, to), to - from];
  } else {
    firstDay = v.date(body.startDate, 'Data inicial');
    const last = v.date(body.endDate, 'Data final');
    quantity = daysBetween(firstDay, last) + 1;
    if (quantity < 1) throw new HttpError(400, 'A data final deve ser igual ou posterior à inicial.');
    if (quantity > config.maxReservationDays) throw new HttpError(400, `A reserva pode ter no máximo ${config.maxReservationDays} dias.`);
    [start, end] = [atHour(firstDay, 0), atHour(addDays(last, 1), 0)];
  }
  if (daysBetween(today, firstDay) > config.maxAdvanceDays) throw new HttpError(400, `Só é possível reservar com até ${config.maxAdvanceDays} dias de antecedência.`);
  return { mode, start, end, quantity };
}

export const cancelledPayment = (current) => (current === 'pago' ? 'estornar' : current === 'pendente' ? 'cancelado' : current);

async function findOwned(ctx, db) {
  const reservationId = v.id(ctx.params.id);
  const [r] = await db.query('SELECT * FROM reservations WHERE id = ?', [reservationId]);
  if (!r || (ctx.user.role !== 'admin' && r.user_id !== ctx.user.id)) throw new HttpError(404, 'Reserva não encontrada.');
  return r;
}

// Lê, trava o equipamento e relê, para que duas ações simultâneas não se sobrescrevam.
async function lockedReservation(ctx, tx, equipmentId) {
  await tx.lockRow('equipment', equipmentId);
  return findOwned(ctx, tx);
}

async function change(ctx, fn) {
  const before = await findOwned(ctx, ctx.db);
  return ctx.db.transaction(async (tx) => fn(await lockedReservation(ctx, tx, before.equipment_id), tx));
}

export default [
  ['GET', '/api/reservations', 'user', async (ctx) => {
    const all = ctx.user.role === 'admin' && ctx.query.get('all') === '1';
    const filters = [];
    const params = [];
    if (!all) { filters.push('r.user_id = ?'); params.push(ctx.user.id); }
    const filter = ctx.query.get('filter');
    if (filter) {
      v.oneOf(filter, 'Filtro', Object.keys(FILTERS));
      if (FILTERS[filter]) filters.push(FILTERS[filter]);
    }
    if (ctx.query.get('equipmentId')) { filters.push('r.equipment_id = ?'); params.push(v.id(ctx.query.get('equipmentId'))); }
    const rows = await ctx.db.query(
      `SELECT r.*, e.name AS equipment_name ${all ? ', u.name AS user_name, u.phone AS user_phone' : ''}
       FROM reservations r JOIN equipment e ON e.id = r.equipment_id JOIN users u ON u.id = r.user_id
       ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''} ORDER BY r.start_at ${filter && filter !== 'todas' ? 'ASC' : 'DESC'}, r.id DESC LIMIT 500`, params);
    return { reservations: rows.map(shapeReservation) };
  }],

  ['POST', '/api/reservations', 'user', async (ctx) => {
    ctx.limiter.consume(`res:${ctx.user.id}`, 30, 60 * 60000);
    const equipmentId = v.id(ctx.body.equipmentId);
    const now = nowLocal();
    const p = period(ctx.body, ctx.config, now.slice(0, 10));
    if (p.start <= now) {
      throw new HttpError(400, p.mode === 'dia' ? 'Reservas por dia começam a partir de amanhã.' : 'Escolha um horário futuro.');
    }
    const notes = v.text(ctx.body.notes, 'Observação', { min: 0, max: 300 });

    return ctx.db.transaction(async (tx) => {
      // Ordem das travas: usuário e depois equipamento.
      await tx.lockRow('users', ctx.user.id);
      await tx.lockRow('equipment', equipmentId);
      const [e] = await tx.query('SELECT * FROM equipment WHERE id = ? AND active = 1', [equipmentId]);
      if (!e) throw new HttpError(404, 'Equipamento indisponível.');
      const unit = p.mode === 'hora' ? e.price_hour_cents : e.price_day_cents;
      if (unit === null) throw new HttpError(400, `Este equipamento não é reservado por ${p.mode}.`);

      if (ctx.user.role !== 'admin') {
        const [{ total }] = await tx.query(`SELECT COUNT(*) AS total FROM reservations WHERE user_id = ? AND status IN ${ACTIVE} AND end_at > ?`, [ctx.user.id, now]);
        if (total >= ctx.config.maxOpenReservations) throw new HttpError(409, `Limite de ${ctx.config.maxOpenReservations} reservas em aberto atingido.`);
      }

      const overlap = [equipmentId, p.end, p.start];
      const [taken] = await tx.query(`SELECT id FROM reservations WHERE equipment_id = ? AND status IN ${ACTIVE} AND start_at < ? AND end_at > ? LIMIT 1`, overlap);
      if (taken) throw new HttpError(409, 'Já existe uma reserva nesse período. Escolha outro horário.');
      const [stopped] = await tx.query("SELECT id FROM maintenance WHERE equipment_id = ? AND status = 'agendada' AND start_at < ? AND end_at > ? LIMIT 1", overlap);
      if (stopped) throw new HttpError(409, 'O equipamento estará em manutenção nesse período.');

      const status = ctx.config.requireReservationApproval && ctx.user.role !== 'admin' ? 'pendente' : 'confirmada';
      const total = unit * p.quantity;
      const r = await tx.run(
        `INSERT INTO reservations (user_id, equipment_id, mode, start_at, end_at, quantity, unit_price_cents, total_cents, status, notes, admin_note, payment_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`,
        [ctx.user.id, equipmentId, p.mode, p.start, p.end, p.quantity, unit, total, status, notes, total > 0 ? 'pendente' : 'isento', now, now]);
      await audit(ctx, 'reserva_criada', `reserva ${r.insertId}`, ctx.user.id, tx);
      return { id: r.insertId, status, totalCents: total };
    });
  }],

  ['POST', '/api/reservations/:id/cancel', 'user', async (ctx) => change(ctx, async (r, tx) => {
    const now = nowLocal();
    if (!['pendente', 'confirmada'].includes(r.status)) throw new HttpError(409, 'Esta reserva não pode mais ser cancelada.');
    if (ctx.user.role !== 'admin' && r.start_at <= now) throw new HttpError(409, 'A reserva já começou. Fale com a diretoria.');
    await tx.run("UPDATE reservations SET status = 'cancelada', payment_status = ?, updated_at = ? WHERE id = ?",
      [cancelledPayment(r.payment_status), now, r.id]);
    await audit(ctx, 'reserva_cancelada', `reserva ${r.id}`, ctx.user.id, tx);
    return { ok: true };
  })],

  ['POST', '/api/admin/reservations/:id', 'admin', async (ctx) => change(ctx, async (r, tx) => {
    const action = v.oneOf(ctx.body.action, 'Ação', ['approve', 'reject', 'complete', 'pay', 'unpay', 'refund']);
    const now = nowLocal();
    const set = {};
    const deny = () => { throw new HttpError(409, 'Ação não permitida para a situação atual da reserva.'); };
    if (action === 'approve') {
      if (r.status !== 'pendente' || r.end_at <= now) deny();
      set.status = 'confirmada';
    } else if (action === 'reject') {
      if (r.status !== 'pendente') deny();
      set.status = 'recusada';
      set.payment_status = cancelledPayment(r.payment_status);
      set.admin_note = v.text(ctx.body.note, 'Motivo', { min: 0, max: 300 });
    } else if (action === 'complete') {
      if (r.status !== 'confirmada' || r.start_at > now) deny();
      set.status = 'concluida';
      if (ctx.body.usedHours !== undefined && ctx.body.usedHours !== null) {
        const h = ctx.body.usedHours;
        if (typeof h !== 'number' || !(h >= 0 && h <= 2000)) throw new HttpError(400, 'Horas utilizadas inválidas.');
        set.used_hours_tenths = Math.round(h * 10);
      }
    } else if (action === 'pay') {
      if (r.payment_status !== 'pendente' || !['confirmada', 'concluida'].includes(r.status)) deny();
      set.payment_status = 'pago';
      set.paid_method = v.oneOf(ctx.body.method, 'Forma de pagamento', ['pix', 'dinheiro', 'transferencia', 'outro']);
      set.paid_at = now;
    } else if (action === 'unpay') {
      if (r.payment_status !== 'pago') deny();
      Object.assign(set, { payment_status: 'pendente', paid_method: null, paid_at: null });
    } else {
      if (r.payment_status !== 'estornar') deny();
      set.payment_status = 'estornado';
    }
    set.updated_at = now;
    // Os nomes das colunas vêm apenas deste arquivo; os valores são parâmetros.
    const cols = Object.keys(set);
    await tx.run(`UPDATE reservations SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => set[c]), r.id]);
    await audit(ctx, `reserva_${action}`, `reserva ${r.id}`, ctx.user.id, tx);
    return { ok: true };
  })],

  ['GET', '/api/reports/me', 'user', async (ctx) => {
    const rows = await ctx.db.query(
      `SELECT r.*, e.name AS equipment_name FROM reservations r JOIN equipment e ON e.id = r.equipment_id WHERE r.user_id = ?`, [ctx.user.id]);
    const used = rows.filter((r) => r.status === 'concluida');
    const sum = (list, key) => list.reduce((t, r) => t + r[key], 0);
    const byEquipment = {};
    for (const r of used) byEquipment[r.equipment_name] = (byEquipment[r.equipment_name] || 0) + 1;
    return {
      completed: used.length,
      hours: sum(used.filter((r) => r.mode === 'hora'), 'quantity'),
      days: sum(used.filter((r) => r.mode === 'dia'), 'quantity'),
      paidCents: sum(rows.filter((r) => r.payment_status === 'pago'), 'total_cents'),
      pendingCents: sum(rows.filter((r) => r.payment_status === 'pendente' && ['confirmada', 'concluida'].includes(r.status)), 'total_cents'),
      byEquipment: Object.entries(byEquipment).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    };
  }],
];
