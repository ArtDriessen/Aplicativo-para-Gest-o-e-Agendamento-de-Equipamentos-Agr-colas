import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const PATHS = {
  inicio: 'M3 11 12 4l9 7M5 10v10h14V10M10 20v-6h4v6',
  agenda: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM4 10h16M8 3v4M16 3v4M8.5 15l2.5 2.5 4.5-4.5',
  trator: 'M4 13V6h8l2 6h5l1 4M8 6v5h5M7 21a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM18 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM11 18h4.5M17 12V8',
  lista: 'M9 4h6v3H9zM9 5H5v16h14V5h-4M9 11h7M9 15h7',
  grafico: 'M4 20h16M7 20v-6M12 20V9M17 20V4',
  painel: 'M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6ZM8.5 12l2.5 2.5 4.5-5',
  dinheiro: 'M3 6h18v12H3zM3 10h18M7 15h4',
  conta: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3.6-6 8-6s8 2 8 6',
};

export const Icon = ({ name }) => (
  <svg className="icone" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export const Badge = ({ info }) => (info ? <span className={`selo ${info[1]}`}>{info[0]}</span> : null);

export const Notice = ({ kind = '', children }) =>
  children ? <div className={`aviso ${kind}`} role={kind === 'erro' ? 'alert' : 'status'}>{children}</div> : null;

export function useLoad(path) {
  const [state, setState] = useState({ data: null, error: '', path: null });
  const latest = useRef(path);
  latest.current = path;
  const reload = useCallback(async () => {
    let next;
    try {
      next = { data: await api(path), error: '', path };
    } catch (e) {
      next = { data: null, error: e.message, path };
    }
    // Ignora respostas atrasadas de um pedido que já não é o atual.
    if (latest.current === path) setState(next);
  }, [path]);
  useEffect(() => { reload(); }, [reload]);
  // Não mostra dados de um pedido anterior enquanto o novo carrega.
  const current = state.path === path ? state : { data: null, error: '' };
  return { ...current, reload };
}

export const Loading = ({ error }) => (error ? <Notice kind="erro">{error}</Notice> : <p className="carregando">Carregando…</p>);

// Executa uma ação, evitando cliques repetidos e mostrando o resultado.
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const run = async (fn, success = '') => {
    setBusy(true); setError(''); setDone('');
    try {
      await fn();
      setDone(success);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const messages = <><Notice kind="erro">{error}</Notice><Notice>{done}</Notice></>;
  return { busy, run, messages };
}

export const formData = (event) => Object.fromEntries(new FormData(event.currentTarget));
