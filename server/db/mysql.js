export async function openMysql(cfg) {
  const mysql = (await import('mysql2/promise')).default;
  const pool = mysql.createPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    charset: 'utf8mb4',
    connectionLimit: 8,
    queueLimit: 200,
    decimalNumbers: true,
    multipleStatements: false,
  });
  const wrap = (conn) => ({
    async query(sql, params = []) {
      const [rows] = await conn.execute(sql, params);
      return rows;
    },
    async run(sql, params = []) {
      const [r] = await conn.execute(sql, params);
      return { insertId: r.insertId, affected: r.affectedRows };
    },
    // Trava a linha até o fim da transação: reservas simultâneas do mesmo item são serializadas.
    async lockRow(table, id) {
      if (!['equipment', 'users', 'payments'].includes(table)) throw new Error('Tabela inválida');
      await conn.execute(`SELECT id FROM ${table} WHERE id = ? FOR UPDATE`, [id]);
    },
  });
  return {
    client: 'mysql',
    ...wrap(pool),
    async transaction(fn) {
      for (let attempt = 1; ; attempt++) {
        const conn = await pool.getConnection();
        try {
          await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
          await conn.beginTransaction();
          const result = await fn(wrap(conn));
          await conn.commit();
          return result;
        } catch (err) {
          await conn.rollback();
          if (err.code !== 'ER_LOCK_DEADLOCK' || attempt >= 3) throw err;
        } finally {
          conn.release();
        }
      }
    },
    close: () => pool.end(),
  };
}
