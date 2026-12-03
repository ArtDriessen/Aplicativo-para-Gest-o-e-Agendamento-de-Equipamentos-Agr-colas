import { HttpError } from '../lib/errors.js';
import * as v from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { nowLocal, addDays } from '../lib/time.js';
import { shapeReservation } from './reservations.js';
import { METHODS, PROVIDERS } from '../payments/providers.js';

const PROOF_MAX = 2 * 1024 * 1024;
const UPLOAD_LIMIT = 3_000_000; // comprovante de 2 MB em base64, mais o resto do pedido
const KINDS = ['uso', 'mensal'];
const STATUS = ['analise', 'confirmado', 'recusado', 'cancelado'];

export async function paymentSettings(db, config) {
  const rows = await db.query("SELECT name, value FROM settings WHERE name IN ('pixKey', 'pixHolder')");
  const saved = Object.fromEntries(rows.map((r) => [r.name, r.value]));
  return { pixKey: saved.pixKey ?? config.pixKey ?? '', pixHolder: saved.pixHolder ?? '' };
}

// Aceita somente JPEG, PNG e PDF, conferindo o conteúdo real do arquivo (não o nome nem o tipo informado).
function parseProof(proof, required = false) {
  if (proof === undefined || proof === null) {
    if (required) throw new HttpError(400, 'Anexe o comprovante.');
    return null;
  }
  if (typeof proof !== 'object' || typeof proof.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(proof.data)) {
    throw new HttpError(400, 'Comprovante inválido.');
  }
  const data = Buffer.from(proof.data, 'base64');
  if (!data.length) throw new HttpError(400, 'Comprovante vazio.');
  if (data.length > PROOF_MAX) throw new HttpError(413, 'O comprovante deve ter no máximo 2 MB.');
  let type = null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) type = 'image/jpeg';
  else if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) type = 'image/png';
  else if (data.subarray(0, 5).toString('latin1') === '%PDF-') type = 'application/pdf';
  if (!type) throw new HttpError(400, 'O comprovante deve ser uma foto (JPG ou PNG) ou um PDF.');
  const name = v.text(typeof proof.name === 'string' ? proof.name : '', 'Nome do arquivo', { min: 0, max: 100 }).replace(/[\\/"<>:*?|]/g, '_') || 'comprovante';
  return { data, type, name };
}

const shapePayment = (p) => ({
  id: p.id, kind: p.kind, method: p.method, amountCents: p.amount_cents, status: p.status,
  month: p.reference_month, hasProof: !!p.proof_type, proofType: p.proof_type, reviewNote: p.review_note,
  createdAt: p.created_at, reviewedAt: p.reviewed_at, items: Number(p.items ?? 0),
  ...(p.user_name ? { userName: p.user_name, userPhone: p.user_phone } : {}),
});

const LIST_COLUMNS = `p.id, p.user_id, p.kind, p.method, p.amount_cents, p.status, p.reference_month, p.proof_type,
  p.review_note, p.created_at, p.reviewed_at, (SELECT COUNT(*) FROM reservations x WHERE x.payment_id = p.id) AS items`;

// Reservas já encerradas, ainda sem pagamento enviado.
const PAYABLE = `r.payment_status = 'pendente' AND r.payment_id IS NULL AND r.status IN ('confirmada','concluida')
  AND (r.status = 'concluida' OR r.end_at <= ?)`;

async function ownPayment(ctx, db, lock = false) {
  const id = v.id(ctx.params.id);
  if (lock) await db.lockRow('payments', id);
  const [p] = await db.query('SELECT * FROM payments WHERE id = ?', [id]);
  if (!p || (ctx.user.role !== 'admin' && p.user_id !== ctx.user.id)) throw new HttpError(404, 'Pagamento não encontrado.');
  return p;
}

const release = (tx, paymentId, now) =>
  tx.run("UPDATE reservations SET payment_status = 'pendente', payment_id = NULL, updated_at = ? WHERE payment_id = ?", [now, paymentId]);

export default [
  // O que o associado tem a pagar e o histórico de envios.
  ['GET', '/api/billing', 'user', async (ctx) => {
    const now = nowLocal();
    const select = `SELECT r.*, e.name AS equipment_name FROM reservations r JOIN equipment e ON e.id = r.equipment_id`;
    const payable = await ctx.db.query(`${select} WHERE r.user_id = ? AND ${PAYABLE} ORDER BY r.start_at`, [ctx.user.id, now]);
    const later = await ctx.db.query(
      `${select} WHERE r.user_id = ? AND r.payment_status = 'pendente' AND r.status IN ('pendente','confirmada') AND r.end_at > ? ORDER BY r.start_at`,
      [ctx.user.id, now]);
    const months = new Map();
    for (const r of payable.filter((x) => x.payment_plan === 'mensal')) {
      const month = r.start_at.slice(0, 7);
      const group = months.get(month) || { month, totalCents: 0, reservations: [] };
      group.totalCents += r.total_cents;
      group.reservations.push(shapeReservation(r));
      months.set(month, group);
    }
    const payments = await ctx.db.query(`SELECT ${LIST_COLUMNS} FROM payments p WHERE p.user_id = ? ORDER BY p.id DESC LIMIT 50`, [ctx.user.id]);
    return {
      perUse: payable.filter((x) => x.payment_plan === 'uso').map(shapeReservation),
      months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
      later: later.map(shapeReservation),
      payments: payments.map(shapePayment),
    };
  }],

  // Envia um pagamento para conferência: uma reserva (após o uso) ou todo um mês (fechamento mensal).
  ['POST', '/api/payments', 'user', async (ctx) => {
    ctx.limiter.consume(`pay:${ctx.user.id}`, 20, 60 * 60000);
    const kind = v.oneOf(ctx.body.kind, 'Tipo de pagamento', KINDS);
    const method = v.oneOf(ctx.body.method ?? 'pix', 'Forma de pagamento', Object.keys(METHODS));
    if (!METHODS[method].enabled) throw new HttpError(400, 'Esta forma de pagamento ainda não está disponível.');
    const proof = parseProof(ctx.body.proof);
    const now = nowLocal();
    let filter = 'AND r.id = ?';
    let target;
    let month = null;
    if (kind === 'uso') {
      target = v.id(ctx.body.reservationId);
    } else {
      month = String(ctx.body.month ?? '');
      v.date(`${month}-01`, 'Mês');
      target = `${month}-01 00:00`;
      filter = 'AND r.start_at >= ? AND r.start_at < ?';
    }
    const range = kind === 'uso' ? [target] : [target, `${addDays(`${month}-01`, 32).slice(0, 7)}-01 00:00`];

    return ctx.db.transaction(async (tx) => {
      await tx.lockRow('users', ctx.user.id);
      const rows = await tx.query(
        `SELECT r.id, r.total_cents FROM reservations r WHERE r.user_id = ? AND r.payment_plan = ? AND ${PAYABLE} ${filter}`,
        [ctx.user.id, kind, now, ...range]);
      const amount = rows.reduce((t, r) => t + r.total_cents, 0);
      if (!rows.length || amount <= 0) throw new HttpError(409, 'Não há valor a pagar para esta seleção. Atualize a tela.');
      const charge = await PROVIDERS[METHODS[method].provider].createCharge({ user: ctx.user, amount });
      const p = await tx.run(
        `INSERT INTO payments (user_id, kind, method, provider, provider_ref, amount_cents, status, reference_month, proof_name, proof_type, proof_data, review_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'analise', ?, ?, ?, ?, '', ?)`,
        [ctx.user.id, kind, method, METHODS[method].provider, charge.providerRef, amount, month, proof?.name ?? null, proof?.type ?? null, proof?.data ?? null, now]);
      const marks = rows.map(() => '?').join(',');
      const upd = await tx.run(
        `UPDATE reservations SET payment_status = 'analise', payment_id = ?, updated_at = ? WHERE id IN (${marks}) AND payment_status = 'pendente' AND payment_id IS NULL`,
        [p.insertId, now, ...rows.map((r) => r.id)]);
      if (upd.affected !== rows.length) throw new HttpError(409, 'A situação mudou. Atualize a tela e tente novamente.');
      await audit(ctx, 'pagamento_enviado', `pagamento ${p.insertId}: ${amount} centavos, ${rows.length} reserva(s)`, ctx.user.id, tx);
      return { id: p.insertId, amountCents: amount };
    });
  }, { maxBody: UPLOAD_LIMIT }],

  // Anexa (ou troca) o comprovante enquanto o pagamento está em análise.
  ['POST', '/api/payments/:id/proof', 'user', async (ctx) => {
    ctx.limiter.consume(`pay:${ctx.user.id}`, 20, 60 * 60000);
    const proof = parseProof(ctx.body.proof, true);
    const p = await ownPayment(ctx, ctx.db);
    if (p.user_id !== ctx.user.id) throw new HttpError(404, 'Pagamento não encontrado.');
    const r = await ctx.db.run("UPDATE payments SET proof_name = ?, proof_type = ?, proof_data = ? WHERE id = ? AND status = 'analise'", [proof.name, proof.type, proof.data, p.id]);
    if (!r.affected) throw new HttpError(409, 'Este pagamento já foi conferido.');
    await audit(ctx, 'comprovante_enviado', `pagamento ${p.id}`);
    return { ok: true };
  }, { maxBody: UPLOAD_LIMIT }],

  // Desiste do envio: as reservas voltam a ficar pendentes.
  ['POST', '/api/payments/:id/cancel', 'user', async (ctx) => ctx.db.transaction(async (tx) => {
    const p = await ownPayment(ctx, tx, true);
    if (p.user_id !== ctx.user.id) throw new HttpError(404, 'Pagamento não encontrado.');
    if (p.status !== 'analise') throw new HttpError(409, 'Este pagamento já foi conferido.');
    await tx.run("UPDATE payments SET status = 'cancelado', reviewed_at = ? WHERE id = ?", [nowLocal(), p.id]);
    await release(tx, p.id, nowLocal());
    await audit(ctx, 'pagamento_cancelado', `pagamento ${p.id}`, ctx.user.id, tx);
    return { ok: true };
  })],

  ['GET', '/api/payments/:id/proof', 'user', async (ctx) => {
    const p = await ownPayment(ctx, ctx.db);
    if (!p.proof_data) throw new HttpError(404, 'Sem comprovante.');
    await audit(ctx, 'comprovante_visto', `pagamento ${p.id}`);
    // Arquivo enviado por usuário: nunca interpretado como página (sandbox, nosniff).
    ctx.res.writeHead(200, {
      'Content-Type': p.proof_type,
      'Content-Disposition': `${p.proof_type === 'application/pdf' ? 'attachment' : 'inline'}; filename="comprovante-${p.id}.${p.proof_type === 'application/pdf' ? 'pdf' : p.proof_type === 'image/png' ? 'png' : 'jpg'}"`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    });
    ctx.res.end(Buffer.from(p.proof_data));
  }],

  // ---------- administração ----------
  ['GET', '/api/admin/payments', 'admin', async (ctx) => {
    const status = v.oneOf(ctx.query.get('status') || 'analise', 'Situação', [...STATUS, 'todos']);
    const rows = await ctx.db.query(
      `SELECT ${LIST_COLUMNS}, u.name AS user_name, u.phone AS user_phone FROM payments p JOIN users u ON u.id = p.user_id
       ${status === 'todos' ? '' : 'WHERE p.status = ?'} ORDER BY p.id DESC LIMIT 200`, status === 'todos' ? [] : [status]);
    const details = {};
    if (rows.length) {
      const marks = rows.map(() => '?').join(',');
      const items = await ctx.db.query(
        `SELECT r.payment_id, r.id, e.name AS equipment_name, r.start_at, r.end_at, r.total_cents FROM reservations r JOIN equipment e ON e.id = r.equipment_id WHERE r.payment_id IN (${marks}) ORDER BY r.start_at`,
        rows.map((p) => p.id));
      for (const i of items) (details[i.payment_id] ||= []).push({ id: i.id, equipmentName: i.equipment_name, start: i.start_at, end: i.end_at, totalCents: i.total_cents });
    }
    return { payments: rows.map((p) => ({ ...shapePayment(p), reservations: details[p.id] || [] })) };
  }],

  ['POST', '/api/admin/payments/:id', 'admin', async (ctx) => {
    const action = v.oneOf(ctx.body.action, 'Ação', ['confirm', 'reject']);
    const note = v.text(ctx.body.note, 'Motivo', { min: 0, max: 300 });
    return ctx.db.transaction(async (tx) => {
      const p = await ownPayment(ctx, tx, true);
      if (p.status !== 'analise') throw new HttpError(409, 'Este pagamento já foi conferido.');
      const now = nowLocal();
      if (action === 'confirm') {
        await tx.run("UPDATE payments SET status = 'confirmado', reviewed_at = ?, reviewed_by = ? WHERE id = ?", [now, ctx.user.id, p.id]);
        await tx.run("UPDATE reservations SET payment_status = 'pago', paid_method = ?, paid_at = ?, updated_at = ? WHERE payment_id = ?", [p.method, now, now, p.id]);
      } else {
        await tx.run("UPDATE payments SET status = 'recusado', review_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?", [note, now, ctx.user.id, p.id]);
        await release(tx, p.id, now);
      }
      await audit(ctx, `pagamento_${action === 'confirm' ? 'confirmado' : 'recusado'}`, `pagamento ${p.id}`, ctx.user.id, tx);
      return { ok: true };
    });
  }],

  ['GET', '/api/admin/settings', 'admin', async (ctx) => ({ settings: await paymentSettings(ctx.db, ctx.config) })],

  ['PUT', '/api/admin/settings', 'admin', async (ctx) => {
    const values = {
      pixKey: v.text(ctx.body.pixKey, 'Chave Pix', { min: 0, max: 140 }),
      pixHolder: v.text(ctx.body.pixHolder, 'Nome do titular', { min: 0, max: 80 }),
    };
    await ctx.db.transaction(async (tx) => {
      for (const [name, value] of Object.entries(values)) {
        const r = await tx.run('UPDATE settings SET value = ? WHERE name = ?', [value, name]);
        if (!r.affected) await tx.run('INSERT INTO settings (name, value) VALUES (?, ?)', [name, value]);
      }
    });
    await audit(ctx, 'configuracao_pix_alterada', 'chave Pix atualizada');
    return { ok: true };
  }],
];
