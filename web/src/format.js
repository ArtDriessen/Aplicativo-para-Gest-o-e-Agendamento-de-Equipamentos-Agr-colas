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
  pendente: ['Pagamento pendente', 'atencao'], analise: ['Pagamento em análise', 'atencao'], pago: ['Pago', ''], cancelado: null, isento: ['Sem cobrança', 'neutro'],
  estornar: ['Devolver pagamento', 'erro'], estornado: ['Pagamento devolvido', 'neutro'],
};
export const PAYMENT_STATE = {
  analise: ['Em análise', 'atencao'], confirmado: ['Confirmado', ''], recusado: ['Recusado', 'erro'], cancelado: ['Cancelado', 'neutro'],
};
export const PLAN = { uso: 'Pagar após o uso', mensal: 'Pagar no fim do mês' };
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const monthName = (month) => (month ? `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}` : '');
export const KIND = { maquina: 'Máquina', implemento: 'Implemento' };
