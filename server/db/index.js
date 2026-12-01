import { migrate } from './schema.js';
import { openSqlite } from './sqlite.js';
import { openMysql } from './mysql.js';

export async function openDatabase(cfg) {
  if (!['mysql', 'sqlite'].includes(cfg.client)) throw new Error('DB_CLIENT deve ser mysql ou sqlite');
  const db = cfg.client === 'mysql' ? await openMysql(cfg) : await openSqlite(cfg.sqlitePath);
  await migrate(db);
  return db;
}
