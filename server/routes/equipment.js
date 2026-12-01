import { HttpError } from '../lib/errors.js';
import * as v from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { nowLocal, addDays } from '../lib/time.js';

const MAX_CENTS = 10_000_000;

const shape = (e) => ({
  id: e.id, name: e.name, kind: e.kind, description: e.description,
  priceHourCents: e.price_hour_cents, priceDayCents: e.price_day_cents, active: !!e.active,
});

function parse(b) {
  const price = (value, label) => (value === null ? null : v.integer(value, label, 0, MAX_CENTS));
  const data = [
    v.text(b.name, 'Nome', { min: 2 }),
    v.oneOf(b.kind, 'Tipo', ['maquina', 'implemento']),
    v.text(b.description, 'Descrição', { min: 0, max: 500 }),
    price(b.priceHourCents, 'Valor por hora'),
    price(b.priceDayCents, 'Valor por dia'),
    b.active === false ? 0 : 1,
  ];
  if (data[3] === null && data[4] === null) throw new HttpError(400, 'Informe o valor por hora, por dia ou ambos.');
  return data;
}

async function find(ctx) {
  const [e] = await ctx.db.query('SELECT * FROM equipment WHERE id = ?', [v.id(ctx.params.id)]);
  if (!e || (!e.active && ctx.user.role !== 'admin')) throw new HttpError(404, 'Equipamento não encontrado.');
  return e;
}

export default [
  ['GET', '/api/equipment', 'user', async (ctx) => {
    const where = ctx.user.role === 'admin' ? '' : 'WHERE active = 1';
    const rows = await ctx.db.query(`SELECT * FROM equipment ${where} ORDER BY name`);
    return { equipment: rows.map(shape) };
  }],

  ['POST', '/api/equipment', 'admin', async (ctx) => {
    const r = await ctx.db.run(
      `INSERT INTO equipment (name, kind, description, price_hour_cents, price_day_cents, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`, [...parse(ctx.body), nowLocal()]);
    await audit(ctx, 'equipamento_criado', `equipamento ${r.insertId}`);
    return { id: r.insertId };
  }],

  ['PUT', '/api/equipment/:id', 'admin', async (ctx) => {
    const e = await find(ctx);
    await ctx.db.run(
      `UPDATE equipment SET name = ?, kind = ?, description = ?, price_hour_cents = ?, price_day_cents = ?, active = ? WHERE id = ?`,
      [...parse(ctx.body), e.id]);
    await audit(ctx, 'equipamento_alterado', `equipamento ${e.id}: hora ${ctx.body.priceHourCents}, dia ${ctx.body.priceDayCents}`);
    return { ok: true };
  }],

  // Disponibilidade do mês. Associados não veem quem fez as outras reservas.
  ['GET', '/api/equipment/:id/calendar', 'user', async (ctx) => {
    const e = await find(ctx);
    const month = ctx.query.get('month') || '';
    const first = v.date(`${month}-01`, 'Mês');
    const next = `${addDays(first, 32).slice(0, 7)}-01`;
    const range = [e.id, `${next} 00:00`, `${first} 00:00`];
    const res = await ctx.db.query(
      `SELECT r.user_id, r.start_at, r.end_at, r.status, u.name FROM reservations r JOIN users u ON u.id = r.user_id
       WHERE r.equipment_id = ? AND r.status IN ('pendente','confirmada') AND r.start_at < ? AND r.end_at > ?`, range);
    const mnt = await ctx.db.query(
      `SELECT start_at, end_at FROM maintenance WHERE equipment_id = ? AND status = 'agendada' AND start_at < ? AND end_at > ?`, range);
    const admin = ctx.user.role === 'admin';
    const busy = [
      ...res.map((r) => {
        const mine = r.user_id === ctx.user.id;
        return { start: r.start_at, end: r.end_at, type: 'reserva', mine, ...(admin || mine ? { status: r.status } : {}), ...(admin ? { userName: r.name } : {}) };
      }),
      ...mnt.map((m) => ({ start: m.start_at, end: m.end_at, type: 'manutencao', mine: false })),
    ].sort((a, b) => a.start.localeCompare(b.start));
    return { equipment: shape(e), busy };
  }],
];
