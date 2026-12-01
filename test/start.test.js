import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Reproduz a hospedagem, que carrega o arquivo de entrada com require().
test('o app inicia quando carregado com require()', async () => {
  const child = spawn(process.execPath, ['-e', "require('./server/index.js')"], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, NODE_ENV: 'test', DB_CLIENT: 'sqlite', SQLITE_PATH: ':memory:', PORT: '0', ADMIN_EMAIL: '', ADMIN_PASSWORD: '' },
  });
  let output = '';
  const started = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 10000);
    const read = (chunk) => {
      output += chunk;
      if (output.includes('no ar')) { clearTimeout(timer); resolve(true); }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', () => { clearTimeout(timer); resolve(false); });
  });
  child.kill('SIGKILL');
  assert.ok(started, output);
});
