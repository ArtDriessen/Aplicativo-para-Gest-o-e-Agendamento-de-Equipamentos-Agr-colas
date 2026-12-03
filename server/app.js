import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';
import { HttpError } from './lib/errors.js';
import { createLimiter, securityHeaders, sha256 } from './lib/security.js';
import { currentUser } from './lib/session.js';
import auth from './routes/auth.js';
import equipment from './routes/equipment.js';
import reservations from './routes/reservations.js';
import maintenance from './routes/maintenance.js';
import admin from './routes/admin.js';
import payments from './routes/payments.js';
import { paymentSettings } from './routes/payments.js';
import { publicMethods } from './payments/providers.js';

const MAX_BODY = 16 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};

const settings = [
  ['GET', '/api/config', 'user', async ({ config, db }) => ({
    openHour: config.openHour, closeHour: config.closeHour, maxReservationDays: config.maxReservationDays,
    maxAdvanceDays: config.maxAdvanceDays, ...(await paymentSettings(db, config)), methods: publicMethods(),
  })],
];

const routes = [...settings, ...auth, ...equipment, ...reservations, ...maintenance, ...admin, ...payments].map(([method, path, access, handler, options = {}]) => ({
  method, access, handler, maxBody: options.maxBody || MAX_BODY,
  regex: new RegExp(`^${path.replace(/\./g, '\\.').replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
}));

// Somente os arquivos lidos na inicialização podem ser servidos (sem acesso ao disco por URL).
function loadStatic(root) {
  const files = new Map();
  if (!root || !existsSync(root)) return files;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (TYPES[extname(name)]) {
        const body = readFileSync(full);
        files.set(`/${relative(root, full).split(sep).join('/')}`, { body, type: TYPES[extname(name)], etag: `"${sha256(body).slice(0, 24)}"` });
      }
    }
  };
  walk(root);
  if (files.has('/index.html')) files.set('/', files.get('/index.html'));
  return files;
}

// Em IPv6 um mesmo cliente controla um bloco /64 inteiro: o limite vale para o bloco.
export function rateKey(ip) {
  const v = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!v.includes(':')) return v;
  const [head, tail] = v.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const full = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return `${full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':')}::/64`;
}

function clientIp(req, hops) {
  if (hops > 0) {
    const list = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length >= hops) return list[list.length - hops];
  }
  return req.socket.remoteAddress || 'desconhecido';
}

// Proteção contra CSRF: pedidos que alteram dados precisam vir do próprio site.
function checkOrigin(req, config) {
  const origin = req.headers.origin;
  const expected = config.origin || `http://${req.headers.host}`;
  if (origin !== expected) throw new HttpError(403, 'Origem do pedido não autorizada.');
  if (req.headers['x-requested-with'] !== 'apagroh') throw new HttpError(403, 'Pedido não autorizado.');
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Formato não suportado.');
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Pedido grande demais.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Dados inválidos.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Dados inválidos.');
  return body;
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

export function createApp({ db, config, staticDir, log = console.error }) {
  const files = loadStatic(staticDir);
  const limiter = createLimiter(); // por endereço
  const accounts = createLimiter(); // por conta existente; separado para não ser esvaziado por endereços aleatórios
  const knownLogins = new Set();
  const baseHeaders = securityHeaders(config.production);

  return async function handle(req, res) {
    try {
      for (const [k, val] of Object.entries(baseHeaders)) res.setHeader(k, val);
      const url = new URL(`http://app${req.url.startsWith('/') ? req.url : '/'}`);
      const path = url.pathname;

      if (!path.startsWith('/api/')) {
        const file = files.get(path);
        if (!file || !['GET', 'HEAD'].includes(req.method)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Não encontrado');
        }
        const headers = { 'Content-Type': file.type, ETag: file.etag, 'Cache-Control': 'no-cache' };
        if (req.headers['if-none-match'] === file.etag) {
          res.writeHead(304, headers);
          return res.end();
        }
        res.writeHead(200, headers);
        return res.end(req.method === 'HEAD' ? undefined : file.body);
      }

      const ip = clientIp(req, config.trustedProxyHops);
      const ipKey = rateKey(ip);
      limiter.consume(`api:${ipKey}`, 600, 60000);

      if (path === '/api/health' && req.method === 'GET') {
        await db.query('SELECT 1 AS ok');
        return sendJson(res, 200, { ok: true });
      }

      let params;
      const route = routes.find((r) => r.method === req.method && (params = path.match(r.regex)));
      if (!route) throw new HttpError(404, 'Recurso não encontrado.');
      if (req.method !== 'GET') checkOrigin(req, config);

      const ctx = { req, res, db, config, limiter, accounts, knownLogins, ip, ipKey, query: url.searchParams, params: params.groups || {} };
      ctx.user = await currentUser(ctx);
      if (route.access !== 'public') {
        if (!ctx.user) throw new HttpError(401, 'Entre na sua conta para continuar.');
        if (ctx.user.mustChangePassword && path !== '/api/auth/password') throw new HttpError(403, 'Troque sua senha provisória para continuar.');
        if (route.access === 'admin' && ctx.user.role !== 'admin') throw new HttpError(403, 'Acesso restrito à administração.');
      }
      ctx.body = req.method === 'GET' ? {} : await readBody(req, route.maxBody);
      const result = await route.handler(ctx);
      if (!res.writableEnded) sendJson(res, 200, result);
    } catch (err) {
      if (res.headersSent) return res.end();
      if (err instanceof HttpError) {
        // Corpo grande demais: o resto do envio não será lido, então a conexão é encerrada.
        if (err.status === 413) res.setHeader('Connection', 'close');
        return sendJson(res, err.status, { error: err.message, ...err.extra });
      }
      log('Erro interno:', err);
      sendJson(res, 500, { error: 'Erro interno. Tente novamente em instantes.' });
    }
  };
}
