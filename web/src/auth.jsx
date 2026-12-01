import { useState } from 'react';
import { api } from './api.js';
import { Notice, useAction, formData } from './ui.jsx';

const LOCALITIES = ['Linha Olavo Bilac', 'Harmonia', 'Arroio Grande', 'Outra localidade'];

const Frame = ({ children }) => (
  <div className="entrada">
    <main>
      <div className="heroi">
        <img src="/img/logo.png" alt="APAGROH Agenda Rural" width="720" height="489" />
        <p>Tecnologia e gestão compartilhada de máquinas agrícolas</p>
      </div>
      {children}
    </main>
    <img className="paisagem" src="/img/campo.svg" alt="" />
  </div>
);

export function Login({ onUser }) {
  const { busy, run, messages } = useAction();
  const submit = (e) => {
    e.preventDefault();
    const body = formData(e);
    run(async () => onUser((await api('/auth/login', { method: 'POST', body })).user));
  };
  return (
    <Frame>
      <form className="cartao" onSubmit={submit}>
        <h1>Entrar</h1>
        {messages}
        <label>E-mail<input name="email" type="email" autoComplete="username" required maxLength={190} /></label>
        <label>Senha<input name="password" type="password" autoComplete="current-password" required maxLength={128} /></label>
        <button className="cheio" disabled={busy}>Entrar</button>
        <p className="suave">Esqueceu a senha? Peça à diretoria uma senha provisória.</p>
      </form>
      <a className="botao secundario cheio" href="#/cadastro">Quero me cadastrar</a>
    </Frame>
  );
}

export function Register() {
  const { busy, run, messages } = useAction();
  const [sent, setSent] = useState('');
  const submit = (e) => {
    e.preventDefault();
    const body = formData(e);
    run(async () => {
      if (body.password !== body.confirm) throw new Error('As senhas não são iguais.');
      delete body.confirm;
      body.consent = body.consent === 'on';
      setSent((await api('/auth/register', { method: 'POST', body })).message);
    });
  };
  if (sent) return <Frame><Notice>{sent}</Notice><a className="botao cheio" href="#/">Ir para a entrada</a></Frame>;
  return (
    <Frame>
      <form className="cartao" onSubmit={submit}>
        <h1>Cadastro de associado</h1>
        {messages}
        <label>Nome completo<input name="name" autoComplete="name" required minLength={5} maxLength={120} /></label>
        <label>CPF<input name="cpf" inputMode="numeric" required maxLength={14} placeholder="000.000.000-00" /></label>
        <label>Celular (WhatsApp) com DDD<input name="phone" type="tel" autoComplete="tel" required maxLength={20} placeholder="(51) 90000-0000" /></label>
        <label>Localidade
          <select name="locality" required defaultValue="">
            <option value="" disabled>Escolha…</option>
            {LOCALITIES.map((l) => <option key={l}>{l}</option>)}
          </select>
        </label>
        <label>E-mail<input name="email" type="email" autoComplete="email" required maxLength={190} /></label>
        <label>Crie uma senha (10 caracteres ou mais, com letras e números)<input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} /></label>
        <label>Repita a senha<input name="confirm" type="password" autoComplete="new-password" required maxLength={128} /></label>
        <label className="marcar"><input name="consent" type="checkbox" required /><span>Li e aceito o <a href="#/privacidade" target="_blank" rel="noopener">aviso de privacidade</a>.</span></label>
        <button className="cheio" disabled={busy}>Enviar cadastro</button>
      </form>
      <a className="botao secundario cheio" href="#/">Já tenho cadastro</a>
    </Frame>
  );
}

export const Privacy = () => (
  <Frame>
    <div className="cartao">
      <h1>Aviso de privacidade</h1>
      <p>A APAGROH usa seu nome, CPF, celular, localidade e e-mail apenas para identificar você como associado, organizar reservas de equipamentos, registrar a utilização e controlar cobranças.</p>
      <p>Os dados são acessados pela diretoria responsável pela administração do sistema e não são vendidos. Eles ficam em servidores da empresa de hospedagem contratada. O sistema também registra acessos e ações, para segurança.</p>
      <p>Pela Lei Geral de Proteção de Dados (Lei nº 13.709/2018), você pode pedir acesso, correção ou exclusão dos seus dados à diretoria da associação. Alguns registros podem ser mantidos quando houver obrigação legal.</p>
    </div>
    <a className="botao secundario cheio" href="#/">Voltar</a>
  </Frame>
);

export function PasswordForm({ onDone, forced }) {
  const { busy, run, messages } = useAction();
  const submit = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const body = formData(e);
    run(async () => {
      if (body.password !== body.confirm) throw new Error('As senhas não são iguais.');
      await api('/auth/password', { method: 'POST', body: { current: body.current, password: body.password } });
      form.reset();
      await onDone?.();
    }, 'Senha alterada.');
  };
  const card = (
    <form className="cartao" onSubmit={submit}>
      <h3>{forced ? 'Crie sua senha definitiva' : 'Trocar senha'}</h3>
      {messages}
      <label>{forced ? 'Senha provisória' : 'Senha atual'}<input name="current" type="password" autoComplete="current-password" required maxLength={128} /></label>
      <label>Nova senha (10 caracteres ou mais, com letras e números)<input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} /></label>
      <label>Repita a nova senha<input name="confirm" type="password" autoComplete="new-password" required maxLength={128} /></label>
      <button className="cheio" disabled={busy}>Salvar senha</button>
    </form>
  );
  return forced ? <Frame>{card}</Frame> : card;
}
