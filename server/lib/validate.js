import { HttpError } from './errors.js';
import { isDate } from './time.js';

const fail = (message) => { throw new HttpError(400, message); };

export function text(value, label, { min = 1, max = 120 } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') fail(`${label}: valor inválido.`);
  // Remove caracteres de controle e marcas de direção de texto.
  const clean = value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
  if (clean.length < min) fail(min > 1 ? `${label}: informe pelo menos ${min} caracteres.` : `${label} é obrigatório.`);
  if (clean.length > max) fail(`${label}: máximo de ${max} caracteres.`);
  return clean;
}

export function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(`${label}: valor inválido.`);
  return value;
}

export function id(value) {
  const s = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  if (!/^[1-9]\d{0,8}$/.test(s)) fail('Identificador inválido.');
  return Number(s);
}

export function oneOf(value, label, options) {
  if (!options.includes(value)) fail(`${label}: opção inválida.`);
  return value;
}

export function date(value, label) {
  if (!isDate(value)) fail(`${label}: data inválida.`);
  return value;
}

export function email(value) {
  const v = text(value, 'E-mail', { max: 190 }).toLowerCase();
  // Somente ASCII: o banco não pode tratar dois textos diferentes como o mesmo e-mail.
  if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) fail('E-mail inválido.');
  return v;
}

export function cpf(value) {
  const v = typeof value === 'string' ? value.replace(/[.\-\s]/g, '') : '';
  if (!/^\d{11}$/.test(v) || /^(\d)\1{10}$/.test(v)) fail('CPF inválido.');
  for (const size of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(v[i]) * (size + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(v[size])) fail('CPF inválido.');
  }
  return v;
}

export function phone(value) {
  const v = typeof value === 'string' ? value.replace(/\D/g, '') : '';
  if (v.length < 10 || v.length > 11) fail('Telefone: informe DDD e número.');
  return v;
}

const WEAK = ['1234567890', '0123456789', 'senha12345', 'password123', 'apagroh123', 'agenda1234', 'qwerty12345'];

export function password(value, forbidden = []) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) fail('A senha deve ter entre 10 e 128 caracteres.');
  const low = value.toLowerCase();
  if (!/[a-zà-ú]/i.test(value) || !/\d/.test(value)) fail('A senha deve ter letras e números.');
  if (WEAK.includes(low) || new Set(low).size < 5) fail('Essa senha é muito fácil de adivinhar.');
  if (forbidden.some((f) => f && f.length >= 5 && low.includes(f.toLowerCase()))) fail('A senha não pode conter seu CPF ou e-mail.');
  return value;
}
