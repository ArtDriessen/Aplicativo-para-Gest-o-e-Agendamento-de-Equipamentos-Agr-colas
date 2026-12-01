import { hashPassword } from './lib/security.js';
import { email, password } from './lib/validate.js';
import { nowLocal } from './lib/time.js';

export async function ensureAdmin(db, config, log = console.log) {
  const [admin] = await db.query("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  if (admin) return;
  if (!config.adminEmail || !config.adminPassword) {
    log('Aviso: nenhum administrador. Defina ADMIN_EMAIL e ADMIN_PASSWORD e reinicie o app.');
    return;
  }
  const address = email(config.adminEmail);
  const secret = password(config.adminPassword);
  const [taken] = await db.query('SELECT id FROM users WHERE email = ?', [address]);
  if (taken) {
    log('Aviso: ADMIN_EMAIL já pertence a um cadastro comum; use outro e-mail.');
    return;
  }
  await db.run(
    `INSERT INTO users (name, email, phone, locality, password_hash, role, status, must_change_password, created_at)
     VALUES ('Administrador', ?, '', 'APAGROH', ?, 'admin', 'ativo', 1, ?)`,
    [address, await hashPassword(secret), nowLocal()]);
  log('Primeiro administrador criado. A senha deverá ser trocada no primeiro acesso.');
}
