// Apenas para desenvolvimento e testes.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export async function openSqlite(path) {
  const { DatabaseSync } = await import('node:sqlite');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA foreign_keys = ON');
  const direct = {
    async query(sql, params = []) {
      return raw.prepare(sql).all(...params).map((r) => ({ ...r }));
    },
    async run(sql, params = []) {
      const r = raw.prepare(sql).run(...params);
      return { insertId: Number(r.lastInsertRowid), affected: Number(r.changes) };
    },
    async lockRow() {},
  };
  // Há uma única conexão: as operações entram em fila para não se misturarem a transações.
  let tail = Promise.resolve();
  const queued = (fn) => {
    const result = tail.then(fn);
    tail = result.catch(() => {});
    return result;
  };
  return {
    client: 'sqlite',
    query: (sql, p) => queued(() => direct.query(sql, p)),
    run: (sql, p) => queued(() => direct.run(sql, p)),
    transaction: (fn) =>
      queued(async () => {
        raw.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(direct);
          raw.exec('COMMIT');
          return result;
        } catch (err) {
          raw.exec('ROLLBACK');
          throw err;
        }
      }),
    close: async () => raw.close(),
  };
}
