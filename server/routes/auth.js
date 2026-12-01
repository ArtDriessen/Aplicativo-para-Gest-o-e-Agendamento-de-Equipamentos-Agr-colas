import { HttpError } from '../lib/errors.js';
import * as v from '../lib/validate.js';
import { hashPassword, verifyPassword } from '../lib/security.js';
import { startSession, endSession } from '../lib/session.js';
import { audit } from '../lib/audit.js';
import { nowLocal } from '../lib/time.js';

const MIN15 = 15 * 60000;
const MAX_PENDING = 200;
const WRONG = 'E-mail ou senha incorretos, ou cadastro ainda aguardando aprovação.';
let dummyHash; // evita revelar, pelo tempo de resposta, se um e-mail existe

const publicUser = (u) => u && { id: u.id, name: u.name, email: u.email, role: u.role, mustChangePassword: u.mustChangePassword };

export default [
  ['GET', '/api/auth/me', 'public', async (ctx) => ({ user: publicUser(ctx.user) })],

  ['POST', '/api/auth/register', 'public', async (ctx) => {
    ctx.limiter.consume(`reg:${ctx.ipKey}`, 10, 60 * 60000);
    const b = ctx.body;
    if (b.consent !== true) throw new HttpError(400, 'É necessário aceitar o aviso de privacidade.');
    const data = {
      name: v.text(b.name, 'Nome completo', { min: 5 }),
      cpf: v.cpf(b.cpf),
      email: v.email(b.email),
      phone: v.phone(b.phone),
      locality: v.text(b.locality, 'Localidade', { max: 80 }),
    };
    const pwd = v.password(b.password, [data.cpf, data.email.split('@')[0]]);
    const status = ctx.config.requireMemberApproval ? 'pendente' : 'ativo';
    const [{ total }] = await ctx.db.query("SELECT COUNT(*) AS total FROM users WHERE status = 'pendente'");
    if (total >= MAX_PENDING) throw new HttpError(503, 'Há muitos cadastros aguardando análise. Procure a diretoria da associação.');
    const hash = await hashPassword(pwd);
    const [exists] = await ctx.db.query('SELECT id FROM users WHERE email = ? OR cpf = ?', [data.email, data.cpf]);
    if (!exists) {
      try {
        const now = nowLocal();
        const r = await ctx.db.run(
          `INSERT INTO users (name, cpf, email, phone, locality, password_hash, role, status, consent_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'associado', ?, ?, ?)`,
          [data.name, data.cpf, data.email, data.phone, data.locality, hash, status, now, now]);
        await audit(ctx, 'cadastro', `usuário ${r.insertId}`, r.insertId);
      } catch (err) {
        if (!(err.code === 'ER_DUP_ENTRY' || /UNIQUE/.test(err.message))) throw err;
      }
    }
    // Mesma resposta para dados novos ou repetidos, para não revelar quem já tem conta.
    return {
      message: ctx.config.requireMemberApproval
        ? 'Cadastro recebido! Aguarde a aprovação da diretoria. Se você já tinha cadastro, use a tela de entrada ou procure a associação.'
        : 'Cadastro recebido! Agora entre com seu e-mail e senha. Se não conseguir, procure a associação.',
    };
  }],

  ['POST', '/api/auth/login', 'public', async (ctx) => {
    const email = v.email(ctx.body.email);
    const pwd = ctx.body.password;
    if (typeof pwd !== 'string' || !pwd || pwd.length > 128) throw new HttpError(400, 'Informe a senha.');
    const keys = [[`login-ip:${ctx.ipKey}`, 30], [`login-pair:${ctx.ipKey}:${email}`, 5]];
    // Conta a tentativa antes de verificar a senha, para valer também em pedidos simultâneos.
    for (const [key, max] of keys) ctx.limiter.check(key, max);
    for (const [key] of keys) ctx.limiter.add(key, MIN15);
    const [user] = await ctx.db.query('SELECT * FROM users WHERE email = ?', [email]);
    // Limite por conta (ataque vindo de muitos endereços). Não vale para um endereço de onde
    // o dono já entrou, para que terceiros não consigam trancar o acesso dele.
    const known = user && ctx.knownLogins.has(`${user.id}:${ctx.ipKey}`);
    if (user && !known) ctx.accounts.consume(`user:${user.id}`, 30, MIN15);
    dummyHash ||= await hashPassword('senha-inexistente-0');
    const ok = await verifyPassword(pwd, user?.password_hash || dummyHash);
    if (!user || !ok || user.status === 'pendente') {
      await audit(ctx, 'login_falhou', user ? `usuário ${user.id}` : 'e-mail desconhecido');
      throw new HttpError(401, WRONG);
    }
    ctx.limiter.clear(`login-pair:${ctx.ipKey}:${email}`);
    if (user.status !== 'ativo') throw new HttpError(403, 'Acesso bloqueado. Procure a diretoria da associação.');
    if (ctx.knownLogins.size > 5000) ctx.knownLogins.clear();
    ctx.knownLogins.add(`${user.id}:${ctx.ipKey}`);
    await startSession(ctx, user.id);
    await audit(ctx, 'login', '', user.id);
    return { user: publicUser({ ...user, mustChangePassword: !!user.must_change_password }) };
  }],

  ['POST', '/api/auth/logout', 'public', async (ctx) => {
    await endSession(ctx);
    return { ok: true };
  }],

  ['POST', '/api/auth/password', 'user', async (ctx) => {
    ctx.limiter.consume(`pwd:${ctx.user.id}`, 5, MIN15);
    const [user] = await ctx.db.query('SELECT * FROM users WHERE id = ?', [ctx.user.id]);
    const current = ctx.body.current;
    if (typeof current !== 'string' || current.length > 128 || !(await verifyPassword(current, user.password_hash))) {
      throw new HttpError(400, 'Senha atual incorreta.');
    }
    const next = v.password(ctx.body.password, [user.cpf, user.email.split('@')[0]]);
    if (next === current) throw new HttpError(400, 'A nova senha deve ser diferente da atual.');
    await ctx.db.run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [await hashPassword(next), user.id]);
    await ctx.db.run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
    await startSession(ctx, user.id);
    await audit(ctx, 'senha_alterada');
    return { ok: true };
  }],
];
