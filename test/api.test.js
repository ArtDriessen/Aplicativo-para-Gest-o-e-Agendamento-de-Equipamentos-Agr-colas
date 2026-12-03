import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadConfig } from '../server/config.js';
import { openDatabase } from '../server/db/index.js';
import { createApp, rateKey } from '../server/app.js';
import { ensureAdmin } from '../server/bootstrap.js';
import { nowLocal, addDays } from '../server/lib/time.js';
import { csvCell } from '../server/routes/admin.js';
import { cpf } from '../server/lib/validate.js';
import { openSqlite } from '../server/db/sqlite.js';
import { migrate } from '../server/db/schema.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const proof = (data = PNG, name = 'comprovante.png') => ({ name, data });

// Por padrão usa SQLite em memória; no GitHub Actions o mesmo teste roda também no MySQL.
const env = {
  DB_CLIENT: 'sqlite', SQLITE_PATH: ':memory:', ...process.env,
  ADMIN_EMAIL: 'admin@exemplo.test', ADMIN_PASSWORD: 'Provisoria-Admin-2026', TRUSTED_PROXY_HOPS: '1',
};

let db, server, base, config;
const today = nowLocal().slice(0, 10);
const D = (n) => addDays(today, n);

function client(ip) {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'x-forwarded-for': ip, cookie,
        ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json', 'x-requested-with': 'apagroh' }),
        ...headers,
      },
      body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body ?? {}),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : await res.text() };
  };
  return { get: (p, h) => call('GET', p, undefined, h), post: (p, b, h) => call('POST', p, b, h), put: (p, b) => call('PUT', p, b), cookie: () => cookie };
}

const person = (n, document) => ({
  name: `Associado ${n} da Silva`, cpf: document, email: `assoc${n}@exemplo.test`, phone: '51900000000',
  locality: 'Harmonia', password: `Colheita-Segura-${n}`, consent: true,
});

describe('APAGROH Agenda Rural', () => {
  const admin = client('10.0.0.1');
  const ana = client('10.0.0.2');
  const bia = client('10.0.0.3');
  let tractor, first;

  before(async () => {
    config = loadConfig(env);
    db = await openDatabase(config.db);
    if (db.client === 'mysql') {
      for (const t of ['audit_log', 'maintenance', 'reservations', 'sessions', 'equipment', 'users']) await db.run(`DELETE FROM ${t}`);
    }
    await ensureAdmin(db, config, () => {});
    server = createServer(createApp({ db, config, staticDir: new URL('../web/public', import.meta.url).pathname }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => { server.close(); server.closeAllConnections(); await db.close(); });

  test('cabeçalhos de segurança e arquivos fora da lista', async () => {
    const res = await ana.get('/');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    for (const path of ['/../package.json', '/%2e%2e/package.json', '/..%2fserver%2fconfig.js', '/.env', '//etc/passwd']) {
      assert.equal((await ana.get(path)).status, 404, path);
    }
  });

  test('rotas protegidas exigem login', async () => {
    for (const path of ['/api/equipment', '/api/reservations', '/api/admin/members', '/api/config']) {
      assert.equal((await ana.get(path)).status, 401, path);
    }
  });

  test('administrador troca a senha provisória antes de usar', async () => {
    assert.equal((await admin.post('/api/auth/login', { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD })).status, 200);
    assert.equal((await admin.get('/api/admin/members')).status, 403);
    const res = await admin.post('/api/auth/password', { current: env.ADMIN_PASSWORD, password: 'Definitiva-Gestor-2026' });
    assert.equal(res.status, 200);
    assert.equal((await admin.get('/api/admin/members')).status, 200);
  });

  test('CSRF e pedidos malformados são recusados', async () => {
    const body = { name: 'Intruso', kind: 'maquina', description: '', priceHourCents: 1, priceDayCents: 1 };
    assert.equal((await admin.post('/api/equipment', body, { origin: 'https://malicioso.example' })).status, 403);
    assert.equal((await admin.post('/api/equipment', body, { 'x-requested-with': '' })).status, 403);
    assert.equal((await admin.post('/api/equipment', body, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await ana.post('/api/auth/login', '{quebrado')).status, 400);
    assert.equal((await ana.post('/api/auth/login', 'null')).status, 400);
    assert.equal((await ana.post('/api/auth/login', JSON.stringify({ x: 'a'.repeat(20000) }))).status, 413);
  });

  test('autocadastro fica pendente e não revela contas existentes', async () => {
    const a = await ana.post('/api/auth/register', { ...person(1, '529.982.247-25'), role: 'admin', status: 'ativo' });
    const b = await bia.post('/api/auth/register', person(2, '111.444.777-35'));
    const repeated = await bia.post('/api/auth/register', person(1, '529.982.247-25'));
    assert.deepEqual([a.status, b.status, repeated.status], [200, 200, 200]);
    assert.equal(repeated.data.message, a.data.message);
    const pending = await ana.post('/api/auth/login', { email: 'assoc1@exemplo.test', password: 'Colheita-Segura-1' });
    assert.equal(pending.status, 401);
    const wrong = await ana.post('/api/auth/login', { email: 'ninguem@exemplo.test', password: 'Colheita-Segura-1' });
    assert.equal(pending.data.error, wrong.data.error, 'cadastro pendente não se distingue de senha errada');
    const { members } = (await admin.get('/api/admin/members')).data;
    const waiting = members.filter((m) => m.status === 'pendente');
    assert.equal(waiting.length, 2);
    assert.ok(waiting.every((m) => m.role === 'associado' && m.cpf.startsWith('***')));
    for (const m of waiting) assert.equal((await admin.post(`/api/admin/members/${m.id}`, { action: 'approve' })).status, 200);
    assert.equal((await ana.post('/api/auth/login', { email: 'assoc1@exemplo.test', password: 'Colheita-Segura-1' })).status, 200);
    assert.equal((await bia.post('/api/auth/login', { email: 'assoc2@exemplo.test', password: 'Colheita-Segura-2' })).status, 200);
  });

  test('validação de CPF e senha fraca', async () => {
    assert.throws(() => cpf('123.456.789-00'));
    assert.throws(() => cpf('11111111111'));
    const weak = await client('10.0.0.9').post('/api/auth/register', { ...person(3, '390.533.447-05'), password: '1234567890' });
    assert.equal(weak.status, 400);
  });

  test('associado não acessa a administração', async () => {
    assert.equal((await ana.get('/api/admin/members')).status, 403);
    assert.equal((await ana.post('/api/equipment', {})).status, 403);
    assert.equal((await ana.post('/api/admin/reservations/1', { action: 'approve' })).status, 403);
  });

  test('cadastro de equipamento', async () => {
    const res = await admin.post('/api/equipment', { name: 'Trator 75cv', kind: 'maquina', description: 'Teste', priceHourCents: 12000 });
    assert.equal(res.status, 200);
    tractor = res.data.id;
  });

  test('reserva por hora: preço calculado no servidor e sem sobreposição', async () => {
    const res = await ana.post('/api/reservations', { equipmentId: tractor, mode: 'hora', date: D(5), startHour: 8, endHour: 11, totalCents: 1, status: 'confirmada' });
    assert.equal(res.status, 200);
    assert.equal(res.data.totalCents, 36000);
    assert.equal(res.data.status, 'pendente');
    first = res.data.id;
    const clash = await bia.post('/api/reservations', { equipmentId: tractor, mode: 'hora', date: D(5), startHour: 10, endHour: 12 });
    assert.equal(clash.status, 409);
    const next = await bia.post('/api/reservations', { equipmentId: tractor, mode: 'hora', date: D(5), startHour: 11, endHour: 12 });
    assert.equal(next.status, 200);
    const daily = await bia.post('/api/reservations', { equipmentId: tractor, mode: 'dia', startDate: D(4), endDate: D(6) });
    assert.equal(daily.status, 409);
  });

  test('pedidos simultâneos geram uma única reserva', async () => {
    const attempts = await Promise.all([ana, bia, ana, bia, ana, bia].map((c) =>
      c.post('/api/reservations', { equipmentId: tractor, mode: 'dia', startDate: D(10), endDate: D(11) })));
    assert.deepEqual(attempts.map((a) => a.status).sort(), [200, 409, 409, 409, 409, 409]);
    assert.equal(attempts.find((a) => a.status === 200).data.totalCents, 2 * 14 * 12000, 'dia inteiro = horas de funcionamento x valor da hora');
  });

  test('datas e horários inválidos', async () => {
    const bad = [
      { mode: 'hora', date: D(-1), startHour: 8, endHour: 9 },
      { mode: 'hora', date: D(5), startHour: 2, endHour: 9 },
      { mode: 'hora', date: D(5), startHour: 12, endHour: 12 },
      { mode: 'hora', date: '2027-02-30', startHour: 8, endHour: 9 },
      { mode: 'hora', date: D(5), startHour: '8', endHour: 9 },
      { mode: 'dia', startDate: today, endDate: today },
      { mode: 'dia', startDate: D(20), endDate: D(19) },
      { mode: 'dia', startDate: D(20), endDate: D(60) },
      { mode: 'dia', startDate: D(900), endDate: D(900) },
    ];
    for (const body of bad) {
      assert.equal((await ana.post('/api/reservations', { equipmentId: tractor, ...body })).status, 400, JSON.stringify(body));
    }
  });

  test('um associado não vê nem cancela a reserva de outro', async () => {
    assert.equal((await bia.post(`/api/reservations/${first}/cancel`)).status, 404);
    const list = (await bia.get('/api/reservations?all=1')).data.reservations;
    assert.ok(list.every((r) => r.id !== first && !r.userName));
    const calendar = (await bia.get(`/api/equipment/${tractor}/calendar?month=${D(5).slice(0, 7)}`)).data.busy;
    assert.ok(calendar.some((b) => !b.mine));
    assert.ok(calendar.every((b) => !b.userName && (b.mine || !b.status)));
  });

  test('aprovação, cobrança, cancelamento e devolução', async () => {
    const act = (body) => admin.post(`/api/admin/reservations/${first}`, body);
    assert.equal((await act({ action: 'pay', method: 'pix' })).status, 409);
    assert.equal((await act({ action: 'approve' })).status, 200);
    assert.equal((await act({ action: 'complete' })).status, 409);
    assert.equal((await act({ action: 'pay', method: 'pix' })).status, 200);
    assert.equal((await act({ action: 'pay', method: 'pix' })).status, 409);
    assert.equal((await ana.post(`/api/reservations/${first}/cancel`)).status, 200);
    const mine = (await ana.get('/api/reservations')).data.reservations.find((r) => r.id === first);
    assert.equal(mine.paymentStatus, 'estornar');
    assert.equal((await act({ action: 'refund' })).status, 200);
    const again = await bia.post('/api/reservations', { equipmentId: tractor, mode: 'hora', date: D(5), startHour: 8, endHour: 11 });
    assert.equal(again.status, 200, 'horário cancelado volta a ficar livre');
  });

  test('manutenção bloqueia o período e exige confirmação para cancelar reservas', async () => {
    const body = { equipmentId: tractor, kind: 'preventiva', description: 'Troca de óleo', startDate: D(10), endDate: D(10) };
    const warn = await admin.post('/api/admin/maintenance', body);
    assert.equal(warn.status, 409);
    assert.equal(warn.data.conflicts.length, 1);
    const done = await admin.post('/api/admin/maintenance', { ...body, cancelConflicts: true });
    assert.equal(done.data.cancelled, 1);
    const blocked = await ana.post('/api/reservations', { equipmentId: tractor, mode: 'hora', date: D(10), startHour: 8, endHour: 9 });
    assert.equal(blocked.status, 409);
    assert.equal((await admin.post(`/api/admin/maintenance/${done.data.id}`, { status: 'concluida', costCents: 35000 })).status, 200);
    const report = (await admin.get(`/api/admin/reports?from=${today}&to=${D(30)}`)).data;
    assert.equal(report.rows[0].maintenanceCents, 35000);
  });

  test('relatórios e planilha', async () => {
    assert.equal((await ana.get('/api/reports/me')).status, 200);
    assert.equal((await admin.get('/api/admin/summary')).status, 200);
    assert.equal((await admin.get('/api/admin/audit')).status, 200);
    const csv = await admin.get('/api/admin/reports.csv');
    assert.equal(csv.status, 200);
    assert.match(csv.data, /Trator 75cv/);
    assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  });

  test('entradas com aparência de injeção são tratadas como texto', async () => {
    const res = await ana.post('/api/auth/login', { email: "a'or'1'--@x.com", password: "' OR 1=1 --" });
    assert.equal(res.status, 401);
    assert.equal((await ana.get('/api/reservations?equipmentId=1%20OR%201=1')).status, 400);
  });

  test('e-mail com caracteres especiais e tipos inesperados são recusados', async () => {
    const c = client('10.0.0.20');
    for (const email of ['ádmin@exemplo.test', 'ad\u00admin@exemplo.test', { toString: 1 }]) {
      assert.equal((await c.post('/api/auth/login', { email, password: 'qualquer-coisa-1' })).status, 400);
    }
    const odd = await c.post('/api/auth/register', { ...person(5, '390.533.447-05'), cpf: { toString: 1 } });
    assert.equal(odd.status, 400);
  });

  test('manutenção não cancela uso em andamento', async () => {
    const [m] = await db.query("SELECT id FROM users WHERE email = 'assoc1@exemplo.test'");
    const r = await db.run(`INSERT INTO reservations (user_id, equipment_id, mode, start_at, end_at, quantity, unit_price_cents, total_cents, status, notes, admin_note, payment_status, created_at, updated_at)
      VALUES (?, ?, 'dia', ?, ?, 3, 100, 300, 'confirmada', '', '', 'pendente', ?, ?)`, [m.id, tractor, `${D(-1)} 00:00`, `${D(2)} 00:00`, nowLocal(), nowLocal()]);
    const res = await admin.post('/api/admin/maintenance', { equipmentId: tractor, kind: 'corretiva', description: 'Quebra', startDate: today, endDate: today, cancelConflicts: true });
    assert.equal(res.status, 409);
    const [row] = await db.query('SELECT status, payment_status FROM reservations WHERE id = ?', [r.insertId]);
    assert.deepEqual([row.status, row.payment_status], ['confirmada', 'pendente']);
    const due = (await admin.get('/api/reservations?all=1&filter=a-receber')).data.reservations;
    assert.ok(due.some((x) => x.id === r.insertId));
    assert.equal((await admin.get('/api/reservations?all=1&filter=x')).status, 400);
  });

  test('muitos endereços não furam o limite por conta, e o dono continua entrando', async () => {
    const results = [];
    for (let i = 0; i < 40; i++) {
      results.push((await client(`172.16.0.${i + 1}`).post('/api/auth/login', { email: env.ADMIN_EMAIL, password: 'errada-123456' })).status);
    }
    assert.ok(results.includes(429));
    const owner = await admin.post('/api/auth/login', { email: env.ADMIN_EMAIL, password: 'Definitiva-Gestor-2026' });
    assert.equal(owner.status, 200);
  });

  test('limite por bloco IPv6', () => {
    assert.equal(rateKey('2001:db8:1:2:aaaa::1'), rateKey('2001:db8:1:2:bbbb:cccc:dddd:eeee'));
    assert.notEqual(rateKey('2001:db8:1:2::1'), rateKey('2001:db8:1:3::1'));
    assert.equal(rateKey('::ffff:10.0.0.1'), '10.0.0.1');
  });


  // Reserva já encerrada, criada direto no banco (o uso real só acontece no futuro).
  async function seed(email, plan, start, hours = 2, status = 'concluida') {
    const [u] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    const [day, time] = start.split(' ');
    const from = Number(time.slice(0, 2));
    const r = await db.run(`INSERT INTO reservations (user_id, equipment_id, mode, start_at, end_at, quantity, unit_price_cents, total_cents, status, notes, admin_note, payment_status, payment_plan, created_at, updated_at)
      VALUES (?, ?, 'hora', ?, ?, ?, 12000, ?, ?, '', '', 'pendente', ?, ?, ?)`,
    [u.id, tractor, start, `${day} ${String(from + hours).padStart(2, '0')}:00`, hours, hours * 12000, status, plan, nowLocal(), nowLocal()]);
    return r.insertId;
  }
  const status = async (id) => (await db.query('SELECT payment_status, payment_id FROM reservations WHERE id = ?', [id]))[0];

  test('o valor do equipamento é obrigatório e só por hora', async () => {
    const body = { name: 'Sem preço', kind: 'maquina', description: '' };
    assert.equal((await admin.post('/api/equipment', body)).status, 400);
    assert.equal((await admin.post('/api/equipment', { ...body, priceHourCents: 0 })).status, 400);
    const list = (await admin.get('/api/equipment')).data.equipment;
    assert.ok(list.every((e) => 'priceHourCents' in e && !('priceDayCents' in e)));
  });

  test('pagamento após o uso: comprovante, conferência e acesso restrito', async () => {
    const id = await seed('assoc1@exemplo.test', 'uso', `${D(-3)} 08:00`, 2);
    const billing = (await ana.get('/api/billing')).data;
    assert.ok(billing.perUse.some((r) => r.id === id));
    assert.equal((await ana.post('/api/payments', { kind: 'uso', reservationId: id, method: 'boleto' })).status, 400, 'boleto ainda desligado');
    assert.equal((await ana.post('/api/payments', { kind: 'uso', reservationId: id, proof: proof(Buffer.from('<script>alert(1)</script>').toString('base64'), 'x.html') })).status, 400);
    assert.equal((await ana.post('/api/payments', { kind: 'uso', reservationId: id, proof: proof(Buffer.alloc(2.1 * 1024 * 1024, 0xff).toString('base64')) })).status, 413);
    assert.equal((await bia.post('/api/payments', { kind: 'uso', reservationId: id, method: 'pix' })).status, 409, 'reserva de outro associado');
    const sent = await ana.post('/api/payments', { kind: 'uso', reservationId: id, method: 'pix', proof: proof() });
    assert.equal(sent.status, 200);
    assert.equal(sent.data.amountCents, 24000);
    assert.equal((await ana.post('/api/payments', { kind: 'uso', reservationId: id, method: 'pix' })).status, 409, 'não paga duas vezes');
    assert.equal((await status(id)).payment_status, 'analise');
    assert.equal((await ana.post(`/api/reservations/${id}/cancel`)).status, 409);
    assert.equal((await ana.post(`/api/reservations/${id}/plan`, { paymentPlan: 'mensal' })).status, 409);
    const file = await ana.get(`/api/payments/${sent.data.id}/proof`);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.match(file.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await bia.get(`/api/payments/${sent.data.id}/proof`)).status, 404);
    assert.equal((await ana.get('/api/admin/payments')).status, 403);
    const queue = (await admin.get('/api/admin/payments')).data.payments;
    assert.equal(queue.length, 1);
    assert.ok(queue[0].hasProof && queue[0].userName && queue[0].reservations[0].id === id);
    assert.equal((await admin.get(`/api/payments/${sent.data.id}/proof`)).status, 200);
    assert.equal((await ana.post(`/api/admin/payments/${sent.data.id}`, { action: 'confirm' })).status, 403);
    assert.equal((await admin.post(`/api/admin/payments/${sent.data.id}`, { action: 'confirm' })).status, 200);
    assert.equal((await status(id)).payment_status, 'pago');
    assert.equal((await admin.post(`/api/admin/payments/${sent.data.id}`, { action: 'confirm' })).status, 409);
    assert.equal((await admin.post(`/api/admin/reservations/${id}`, { action: 'unpay' })).status, 409, 'pago por comprovante não se desfaz aqui');
  });

  test('fechamento mensal: um pagamento para todo o mês, recusa e desistência', async () => {
    const month = D(-70).slice(0, 7);
    const a = await seed('assoc1@exemplo.test', 'mensal', `${month}-10 08:00`, 2);
    const b = await seed('assoc1@exemplo.test', 'mensal', `${month}-12 08:00`, 3);
    const other = await seed('assoc1@exemplo.test', 'uso', `${month}-14 08:00`, 1);
    const group = (await ana.get('/api/billing')).data.months.find((m) => m.month === month);
    assert.equal(group.totalCents, 5 * 12000);
    assert.equal(group.reservations.length, 2);
    assert.equal((await ana.post('/api/payments', { kind: 'mensal', month: '2026-13' })).status, 400);
    assert.equal((await bia.post('/api/payments', { kind: 'mensal', month })).status, 409, 'outro associado não tem nada neste mês');
    const first = await ana.post('/api/payments', { kind: 'mensal', month, method: 'pix' });
    assert.equal(first.data.amountCents, 60000);
    assert.deepEqual([(await status(a)).payment_status, (await status(b)).payment_status, (await status(other)).payment_status], ['analise', 'analise', 'pendente']);
    assert.equal((await ana.post(`/api/payments/${first.data.id}/cancel`)).status, 200);
    assert.deepEqual([(await status(a)).payment_status, (await status(a)).payment_id], ['pendente', null]);
    assert.equal((await ana.post(`/api/payments/${first.data.id}/cancel`)).status, 409);
    const second = await ana.post('/api/payments', { kind: 'mensal', month, method: 'pix' });
    assert.equal((await ana.post(`/api/payments/${second.data.id}/proof`, { proof: proof() })).status, 200);
    assert.equal((await ana.post(`/api/payments/${second.data.id}/proof`, {})).status, 400);
    assert.equal((await bia.post(`/api/payments/${second.data.id}/proof`, { proof: proof() })).status, 404);
    assert.equal((await admin.post(`/api/admin/payments/${second.data.id}`, { action: 'reject', note: 'Valor diferente' })).status, 200);
    assert.deepEqual([(await status(a)).payment_status, (await status(b)).payment_status], ['pendente', 'pendente']);
    const history = (await ana.get('/api/billing')).data.payments;
    assert.equal(history.find((p) => p.id === second.data.id).reviewNote, 'Valor diferente');
    assert.equal((await ana.get('/api/billing')).data.months.find((m) => m.month === month).totalCents, 60000);
  });

  test('forma de pagamento da reserva e valor pelas horas trabalhadas', async () => {
    const future = await ana.post('/api/reservations', { equipmentId: tractor, mode: 'hora', date: D(40), startHour: 8, endHour: 10, paymentPlan: 'mensal' });
    assert.equal(future.status, 200);
    const mine = (await ana.get('/api/reservations')).data.reservations.find((r) => r.id === future.data.id);
    assert.equal(mine.paymentPlan, 'mensal');
    assert.equal((await ana.post('/api/reservations', { equipmentId: tractor, mode: 'hora', date: D(41), startHour: 8, endHour: 9, paymentPlan: 'cartao' })).status, 400);
    assert.equal((await ana.post(`/api/reservations/${future.data.id}/plan`, { paymentPlan: 'uso' })).status, 200);
    assert.equal((await bia.post(`/api/reservations/${future.data.id}/plan`, { paymentPlan: 'mensal' })).status, 404);
    const id = await seed('assoc1@exemplo.test', 'uso', `${D(-1)} 08:00`, 2, 'confirmada');
    assert.equal((await admin.post(`/api/admin/reservations/${id}`, { action: 'complete', usedHours: 2.5 })).status, 200);
    const [row] = await db.query('SELECT total_cents, used_hours_tenths FROM reservations WHERE id = ?', [id]);
    assert.deepEqual([row.total_cents, row.used_hours_tenths], [30000, 25]);
    await admin.post(`/api/reservations/${future.data.id}/cancel`);
  });

  test('chave Pix definida pelo administrador', async () => {
    assert.equal((await ana.put('/api/admin/settings', { pixKey: 'x', pixHolder: 'y' })).status, 403);
    assert.equal((await admin.put('/api/admin/settings', { pixKey: '12.345.678/0001-90', pixHolder: 'APAGROH' })).status, 200);
    const cfg = (await ana.get('/api/config')).data;
    assert.equal(cfg.pixKey, '12.345.678/0001-90');
    assert.equal(cfg.pixHolder, 'APAGROH');
    assert.deepEqual(cfg.methods.map((m) => [m.id, m.enabled]), [['pix', true], ['boleto', false], ['cartao', false]]);
    assert.equal((await admin.put('/api/admin/settings', { pixKey: 'a'.repeat(200) })).status, 400);
  });

  test('banco da primeira versão recebe as colunas novas', async () => {
    const old = await openSqlite(':memory:');
    await old.run('CREATE TABLE reservations (id INTEGER PRIMARY KEY, user_id INT, equipment_id INT, start_at VARCHAR(16), payment_status VARCHAR(10))');
    await migrate(old);
    await migrate(old);
    const cols = (await old.query('PRAGMA table_info(reservations)')).map((c) => c.name);
    assert.ok(cols.includes('payment_plan') && cols.includes('payment_id'));
    await old.close();
  });

  test('pedido grande demais é recusado', async () => {
    assert.equal((await ana.post('/api/payments', { kind: 'uso', reservationId: 1, proof: proof('A'.repeat(3_100_000)) })).status, 413);
  });

  test('bloqueio e nova senha encerram sessões', async () => {
    const { members } = (await admin.get('/api/admin/members')).data;
    const b = members.find((m) => m.email === 'assoc2@exemplo.test');
    assert.equal((await admin.post(`/api/admin/members/${b.id}`, { action: 'block' })).status, 200);
    assert.equal((await bia.get('/api/reservations')).status, 401);
    const a = members.find((m) => m.email === 'assoc1@exemplo.test');
    const reset = await admin.post(`/api/admin/members/${a.id}`, { action: 'resetPassword' });
    assert.ok(reset.data.temporaryPassword);
    assert.equal((await ana.get('/api/reservations')).status, 401);
  });

  test('sair invalida o cookie no servidor', async () => {
    const other = client('10.0.0.7');
    await other.post('/api/auth/login', { email: env.ADMIN_EMAIL, password: 'Definitiva-Gestor-2026' });
    const stolen = other.cookie();
    await other.post('/api/auth/logout');
    assert.equal((await client('10.0.0.8').get('/api/admin/summary', { cookie: stolen })).status, 401);
  });

  test('limite de tentativas de login', async () => {
    const attacker = client('10.9.9.9');
    const results = await Promise.all(Array.from({ length: 12 }, () =>
      attacker.post('/api/auth/login', { email: 'assoc1@exemplo.test', password: 'errada-123456' })));
    assert.equal(results.filter((r) => r.status === 401).length, 5);
    assert.equal(results.filter((r) => r.status === 429).length, 7);
  });

  test('configuração insegura impede a produção de iniciar', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production', APP_ORIGIN: 'http://x.test' }));
    assert.throws(() => loadConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://x.test', DB_CLIENT: 'sqlite' }));
  });
});
