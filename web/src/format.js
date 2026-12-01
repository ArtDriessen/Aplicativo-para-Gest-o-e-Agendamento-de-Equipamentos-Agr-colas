export const money = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// "1.234,56" -> 123456; vazio -> null; inválido -> NaN
export function parseMoney(value) {
  const s = String(value).trim();
  if (!s) return null;
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(s)) return NaN;
  const normalized = s.includes(',') || /\.\d{3}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s;
  return Math.round(Number(normalized) * 100);
}

export const day = (value) => value.slice(0, 10).split('-').reverse().join('/');

export function addDays(value, n) {
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());

// O fim de um período por dia é a meia-noite seguinte ao último dia.
export function period(start, end) {
  if (start.endsWith('00:00') && end.endsWith('00:00')) {
    const last = addDays(end.slice(0, 10), -1);
    return last === start.slice(0, 10) ? `${day(start)} (dia inteiro)` : `${day(start)} a ${day(last)}`;
  }
  return `${day(start)}, das ${start.slice(11)} às ${end.slice(11)}`;
}

export const RESERVATION = {
  pendente: ['Aguardando aprovação', 'atencao'], confirmada: ['Confirmada', ''], concluida: ['Concluída', 'neutro'],
  cancelada: ['Cancelada', 'neutro'], recusada: ['Recusada', 'erro'],
};
export const PAYMENT = {
  pendente: ['Pagamento pendente', 'atencao'], pago: ['Pago', ''], cancelado: null, isento: ['Sem cobrança', 'neutro'],
  estornar: ['Devolver pagamento', 'erro'], estornado: ['Pagamento devolvido', 'neutro'],
};
export const KIND = { maquina: 'Máquina', implemento: 'Implemento' };
