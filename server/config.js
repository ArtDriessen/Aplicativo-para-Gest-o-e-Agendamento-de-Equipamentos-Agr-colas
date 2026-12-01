const bool = (v, d) => (v === undefined || v === '' ? d : v === 'true');
const int = (v, d, min, max) => {
  if (v === undefined || v === '') return d;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Configuração numérica inválida: ${v}`);
  return n;
};

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const config = {
    production,
    port: env.PORT || 3000,
    origin: (env.APP_ORIGIN || '').replace(/\/+$/, ''),
    db: {
      client: env.DB_CLIENT || (production ? 'mysql' : 'sqlite'),
      host: env.DB_HOST || '127.0.0.1',
      port: int(env.DB_PORT, 3306, 1, 65535),
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
      sqlitePath: env.SQLITE_PATH || 'data/dev.sqlite',
    },
    adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD || '',
    requireMemberApproval: bool(env.REQUIRE_MEMBER_APPROVAL, true),
    requireReservationApproval: bool(env.REQUIRE_RESERVATION_APPROVAL, true),
    openHour: int(env.OPEN_HOUR, 6, 0, 22),
    closeHour: int(env.CLOSE_HOUR, 20, 1, 23),
    maxReservationDays: int(env.MAX_RESERVATION_DAYS, 15, 1, 90),
    maxAdvanceDays: int(env.MAX_ADVANCE_DAYS, 180, 1, 730),
    maxOpenReservations: int(env.MAX_OPEN_RESERVATIONS, 10, 1, 1000),
    pixKey: (env.PIX_KEY || '').slice(0, 140),
    trustedProxyHops: int(env.TRUSTED_PROXY_HOPS, production ? 1 : 0, 0, 5),
  };
  if (config.openHour >= config.closeHour) throw new Error('OPEN_HOUR deve ser menor que CLOSE_HOUR');
  if (production) {
    if (!config.origin.startsWith('https://')) throw new Error('Em produção, APP_ORIGIN deve começar com https://');
    if (config.db.client !== 'mysql') throw new Error('Em produção, use DB_CLIENT=mysql');
  }
  return config;
}
