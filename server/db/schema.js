// SQL compatível com MySQL e SQLite. Datas locais são texto "AAAA-MM-DD HH:MM" (ordenável).
const TABLES = [
  `CREATE TABLE IF NOT EXISTS users (
    id {ID},
    name VARCHAR(120) NOT NULL,
    cpf VARCHAR(11) NULL UNIQUE,
    email VARCHAR(190) {ASCII} NOT NULL UNIQUE,
    phone VARCHAR(20) NOT NULL,
    locality VARCHAR(80) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(10) NOT NULL,
    status VARCHAR(10) NOT NULL,
    must_change_password INT NOT NULL DEFAULT 0,
    consent_at VARCHAR(16) NULL,
    created_at VARCHAR(16) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash VARCHAR(64) NOT NULL PRIMARY KEY,
    user_id INT NOT NULL,
    last_seen BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id {ID},
    user_id INT NOT NULL,
    kind VARCHAR(8) NOT NULL,
    method VARCHAR(10) NOT NULL,
    provider VARCHAR(20) NOT NULL,
    provider_ref VARCHAR(120) NULL,
    amount_cents INT NOT NULL,
    status VARCHAR(10) NOT NULL,
    reference_month VARCHAR(7) NULL,
    proof_name VARCHAR(120) NULL,
    proof_type VARCHAR(20) NULL,
    proof_data {BLOB} NULL,
    review_note VARCHAR(300) NOT NULL,
    created_at VARCHAR(16) NOT NULL,
    reviewed_at VARCHAR(16) NULL,
    reviewed_by INT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    name VARCHAR(40) NOT NULL PRIMARY KEY,
    value VARCHAR(300) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS equipment (
    id {ID},
    name VARCHAR(120) NOT NULL,
    kind VARCHAR(12) NOT NULL,
    description VARCHAR(500) NOT NULL,
    price_hour_cents INT NULL,
    price_day_cents INT NULL,
    active INT NOT NULL DEFAULT 1,
    created_at VARCHAR(16) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS reservations (
    id {ID},
    user_id INT NOT NULL,
    equipment_id INT NOT NULL,
    mode VARCHAR(4) NOT NULL,
    start_at VARCHAR(16) NOT NULL,
    end_at VARCHAR(16) NOT NULL,
    quantity INT NOT NULL,
    unit_price_cents INT NOT NULL,
    total_cents INT NOT NULL,
    status VARCHAR(12) NOT NULL,
    notes VARCHAR(300) NOT NULL,
    admin_note VARCHAR(300) NOT NULL,
    used_hours_tenths INT NULL,
    payment_status VARCHAR(10) NOT NULL,
    payment_plan VARCHAR(8) NOT NULL DEFAULT 'uso',
    payment_id INT NULL,
    paid_method VARCHAR(15) NULL,
    paid_at VARCHAR(16) NULL,
    created_at VARCHAR(16) NOT NULL,
    updated_at VARCHAR(16) NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (equipment_id) REFERENCES equipment(id)
  )`,
  `CREATE TABLE IF NOT EXISTS maintenance (
    id {ID},
    equipment_id INT NOT NULL,
    kind VARCHAR(12) NOT NULL,
    description VARCHAR(500) NOT NULL,
    start_at VARCHAR(16) NOT NULL,
    end_at VARCHAR(16) NOT NULL,
    cost_cents INT NOT NULL DEFAULT 0,
    status VARCHAR(10) NOT NULL,
    created_at VARCHAR(16) NOT NULL,
    FOREIGN KEY (equipment_id) REFERENCES equipment(id)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id {ID},
    user_id INT NULL,
    action VARCHAR(60) NOT NULL,
    detail VARCHAR(500) NOT NULL,
    ip VARCHAR(64) NOT NULL,
    created_at VARCHAR(16) NOT NULL
  )`,
];

const INDEXES = [
  'CREATE INDEX idx_res_equip ON reservations (equipment_id, start_at)',
  'CREATE INDEX idx_res_user ON reservations (user_id, start_at)',
  'CREATE INDEX idx_maint_equip ON maintenance (equipment_id, start_at)',
  'CREATE INDEX idx_res_payment ON reservations (payment_id)',
  'CREATE INDEX idx_pay_user ON payments (user_id, status)',
];

// Colunas acrescentadas depois da primeira versão (bancos já em uso).
const COLUMNS = [
  ['reservations', 'payment_plan', "VARCHAR(8) NOT NULL DEFAULT 'uso'"],
  ['reservations', 'payment_id', 'INT NULL'],
];

export async function migrate(db) {
  const mysql = db.client === 'mysql';
  for (const sql of TABLES) {
    const id = mysql ? 'INT AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    await db.run(sql.replace('{ID}', id).replace('{BLOB}', mysql ? 'LONGBLOB' : 'BLOB').replace('{ASCII}', mysql ? 'CHARACTER SET ascii COLLATE ascii_bin' : '') + (mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : ''));
  }
  for (const [table, column, definition] of COLUMNS) {
    try {
      await db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    } catch (err) {
      if (!(err.code === 'ER_DUP_FIELDNAME' || /duplicate column/i.test(err.message))) throw err;
    }
  }
  for (const sql of INDEXES) {
    try {
      await db.run(sql);
    } catch (err) {
      const exists = err.code === 'ER_DUP_KEYNAME' || /already exists/i.test(err.message);
      if (!exists) throw err;
    }
  }
}
