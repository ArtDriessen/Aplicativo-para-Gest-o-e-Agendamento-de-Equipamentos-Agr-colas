import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { createApp } from './app.js';
import { ensureAdmin } from './bootstrap.js';

// Sem "await" no nível do módulo: a Hostinger carrega este arquivo com require().
async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  // Em desenvolvimento, lê o arquivo .env se existir.
  if (process.env.NODE_ENV !== 'production' && existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);

  const config = loadConfig();
  const db = await openDatabase(config.db);
  await ensureAdmin(db, config);

  const server = createServer(createApp({ db, config, staticDir: `${root}dist` }));
  server.headersTimeout = 10_000;
  server.requestTimeout = 60_000; // comprovantes enviados por internet rural
  server.listen(config.port, () => console.log(`APAGROH Agenda Rural no ar (porta ${config.port})`));

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => db.close().finally(() => process.exit(0))));
  }
}

main().catch((err) => {
  console.error('Falha ao iniciar o app:', err);
  process.exit(1);
});
