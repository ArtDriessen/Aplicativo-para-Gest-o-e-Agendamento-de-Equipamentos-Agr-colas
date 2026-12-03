import { useState } from 'react';
import { api } from './api.js';
import { useLoad, Loading, Notice, Badge, useAction } from './ui.jsx';
import { money, period, monthName, PAYMENT_STATE, PLAN } from './format.js';

const MAX_PROOF = 2 * 1024 * 1024;

// Fotos de celular são reduzidas antes do envio (internet rural); PDFs seguem como estão.
async function shrink(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject()), 'image/jpeg', 0.8));
  } catch {
    return file;
  }
}

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(blob);
  });

export async function prepareProof(file) {
  if (!file) return null;
  if (!/^(image\/|application\/pdf$)/.test(file.type)) throw new Error('Envie uma foto (JPG ou PNG) ou um PDF.');
  const blob = file.type.startsWith('image/') ? await shrink(file) : file;
  if (blob.size > MAX_PROOF) throw new Error('O arquivo deve ter no máximo 2 MB.');
  return { name: file.name.slice(0, 100), data: await toBase64(blob) };
}

function PixBox({ config }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(config.pixKey); setCopied(true); } catch { window.prompt('Copie a chave Pix:', config.pixKey); }
  };
  if (!config.pixKey) return <Notice kind="atencao">A diretoria ainda não cadastrou a chave Pix. Fale com a associação para pagar.</Notice>;
  return (
    <div className="cartao">
      <h3>Pague por Pix</h3>
      <p className="suave">Faça o Pix direto para a conta da APAGROH e depois avise aqui, anexando o comprovante.</p>
      <p><strong>{config.pixKey}</strong>{config.pixHolder && <><br /><span className="suave">Titular: {config.pixHolder}</span></>}</p>
      <button type="button" className="secundario" onClick={copy}>{copied ? 'Chave copiada!' : 'Copiar chave Pix'}</button>
    </div>
  );
}

// Formulário curto: escolher o comprovante e informar o pagamento.
function SendForm({ body, label, onDone }) {
  const { busy, run, messages } = useAction();
  const submit = (e) => {
    e.preventDefault();
    const file = e.currentTarget.elements.proof.files[0];
    run(async () => {
      await api('/payments', { method: 'POST', body: { ...body, method: 'pix', proof: await prepareProof(file) } });
      await onDone();
    }, 'Pagamento informado! A diretoria vai conferir.');
  };
  return (
    <form onSubmit={submit}>
      {messages}
      <label>Comprovante do Pix (foto ou PDF)<input name="proof" type="file" accept="image/*,application/pdf" /></label>
      <button className="cheio" disabled={busy}>{busy ? 'Enviando…' : label}</button>
    </form>
  );
}

function Attach({ id, onDone }) {
  const { busy, run, messages } = useAction();
  const submit = (e) => {
    e.preventDefault();
    const file = e.currentTarget.elements.proof.files[0];
    run(async () => {
      if (!file) throw new Error('Escolha o comprovante.');
      await api(`/payments/${id}/proof`, { method: 'POST', body: { proof: await prepareProof(file) } });
      await onDone();
    }, 'Comprovante enviado.');
  };
  return (
    <form onSubmit={submit}>
      {messages}
      <label>Anexar comprovante<input name="proof" type="file" accept="image/*,application/pdf" /></label>
      <button className="secundario" disabled={busy}>Enviar comprovante</button>
    </form>
  );
}

export function Payments({ config }) {
  const { data, error, reload } = useLoad('/billing');
  const action = useAction();
  if (!data) return <Loading error={error} />;
  const cancel = (p) => {
    if (!window.confirm('Desistir deste envio? As reservas voltam a ficar pendentes.')) return;
    action.run(async () => { try { await api(`/payments/${p.id}/cancel`, { method: 'POST' }); } finally { await reload(); } }, 'Envio cancelado.');
  };
  const nothing = !data.perUse.length && !data.months.length;
  return (
    <>
      <h1>Pagamentos</h1>
      <PixBox config={config} />
      {action.messages}
      {nothing && <Notice>Você não tem nada a pagar agora.</Notice>}

      {data.perUse.length > 0 && <h2>Pagar após o uso</h2>}
      {data.perUse.map((r) => (
        <article className="cartao" key={r.id}>
          <div className="linha entre"><h3>{r.equipmentName}</h3><span className="preco">{money(r.totalCents)}</span></div>
          <p>{period(r.start, r.end)}{r.usedHours !== null && <><br /><span className="suave">{r.usedHours} h trabalhadas</span></>}</p>
          <SendForm body={{ kind: 'uso', reservationId: r.id }} label="Já paguei: informar pagamento" onDone={reload} />
        </article>
      ))}

      {data.months.length > 0 && <h2>Fechamento do mês</h2>}
      {data.months.map((m) => (
        <article className="cartao" key={m.month}>
          <div className="linha entre"><h3>{monthName(m.month)}</h3><span className="preco">{money(m.totalCents)}</span></div>
          {m.reservations.map((r) => (
            <p className="suave" key={r.id}>{r.equipmentName} · {period(r.start, r.end)} · {money(r.totalCents)}</p>
          ))}
          <SendForm body={{ kind: 'mensal', month: m.month }} label={`Já paguei o mês: informar ${money(m.totalCents)}`} onDone={reload} />
        </article>
      ))}

      {data.later.length > 0 && (
        <>
          <h2>Ainda a usar</h2>
          <p className="suave">Estes valores poderão ser pagos depois do uso.</p>
          {data.later.map((r) => (
            <div className="cartao linha entre" key={r.id}>
              <span>{r.equipmentName}<br /><span className="suave">{period(r.start, r.end)} · {PLAN[r.paymentPlan]}</span></span>
              <span className="preco">{money(r.totalCents)}</span>
            </div>
          ))}
        </>
      )}

      {data.payments.length > 0 && <h2>Meus envios</h2>}
      {data.payments.map((p) => (
        <article className="cartao" key={p.id}>
          <div className="linha entre"><h3>{p.kind === 'mensal' ? `Mês de ${monthName(p.month)}` : 'Pagamento após o uso'}</h3><Badge info={PAYMENT_STATE[p.status]} /></div>
          <p className="linha entre"><span className="preco">{money(p.amountCents)}</span><span className="suave">{p.items} reserva(s) · {p.createdAt.slice(8, 10)}/{p.createdAt.slice(5, 7)}</span></p>
          {p.status === 'recusado' && <Notice kind="erro">Recusado pela diretoria{p.reviewNote ? `: ${p.reviewNote}` : '.'} As reservas voltaram a ficar pendentes.</Notice>}
          {p.hasProof && <a href={`/api/payments/${p.id}/proof`} target="_blank" rel="noopener noreferrer">Ver comprovante enviado</a>}
          {p.status === 'analise' && (
            <>
              {!p.hasProof && <Attach id={p.id} onDone={reload} />}
              <div className="acoes"><button className="perigo" disabled={action.busy} onClick={() => cancel(p)}>Cancelar envio</button></div>
            </>
          )}
        </article>
      ))}
    </>
  );
}

const STATES = [['analise', 'Em análise'], ['confirmado', 'Confirmados'], ['recusado', 'Recusados'], ['todos', 'Todos']];

function PixSettings() {
  const { data, error, reload } = useLoad('/admin/settings');
  const { busy, run, messages } = useAction();
  if (!data) return <Loading error={error} />;
  const submit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    run(async () => { await api('/admin/settings', { method: 'PUT', body: { pixKey: f.pixKey, pixHolder: f.pixHolder } }); await reload(); }, 'Dados de pagamento salvos.');
  };
  return (
    <form className="cartao" onSubmit={submit}>
      <h3>Conta para receber por Pix</h3>
      <p className="suave">Aparece para os associados na tela de pagamentos.</p>
      {messages}
      <label>Chave Pix<input name="pixKey" maxLength={140} defaultValue={data.settings.pixKey} /></label>
      <label>Nome do titular da conta<input name="pixHolder" maxLength={80} defaultValue={data.settings.pixHolder} /></label>
      <button className="cheio" disabled={busy}>Salvar</button>
    </form>
  );
}

export function AdminPayments() {
  const [status, setStatus] = useState('analise');
  const { data, error, reload } = useLoad(`/admin/payments?status=${status}`);
  const action = useAction();
  const decide = (p, body) => action.run(async () => {
    try { await api(`/admin/payments/${p.id}`, { method: 'POST', body }); } finally { await reload(); }
  }, 'Feito.');
  const confirm = (p) => window.confirm(`Confirmar o recebimento de ${money(p.amountCents)} de ${p.userName}? Confira o valor na conta antes.`) && decide(p, { action: 'confirm' });
  const reject = (p) => { const note = window.prompt('Motivo da recusa:', ''); if (note !== null) decide(p, { action: 'reject', note }); };
  return (
    <>
      <PixSettings />
      <label>Mostrar<select value={status} onChange={(e) => setStatus(e.target.value)}>{STATES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {action.messages}
      {!data ? <Loading error={error} /> : (
        <>
          {!data.payments.length && <Notice>Nada por aqui.</Notice>}
          {data.payments.map((p) => (
            <article className="cartao" key={p.id}>
              <div className="linha entre"><h3>{p.userName}</h3><Badge info={PAYMENT_STATE[p.status]} /></div>
              <p>{p.kind === 'mensal' ? `Fechamento de ${monthName(p.month)}` : 'Pagamento após o uso'} · <strong>{money(p.amountCents)}</strong>
                {p.userPhone && <> · <a href={`https://wa.me/55${p.userPhone}`} target="_blank" rel="noopener noreferrer">WhatsApp</a></>}</p>
              {p.reservations.map((r) => <p className="suave" key={r.id}>{r.equipmentName} · {period(r.start, r.end)} · {money(r.totalCents)}</p>)}
              {p.reviewNote && <p className="suave">Motivo: {p.reviewNote}</p>}
              {p.hasProof ? (
                p.proofType === 'application/pdf'
                  ? <a className="botao secundario" href={`/api/payments/${p.id}/proof`}>Baixar comprovante (PDF)</a>
                  : <a href={`/api/payments/${p.id}/proof`} target="_blank" rel="noopener noreferrer"><img className="comprovante" src={`/api/payments/${p.id}/proof`} alt="Comprovante enviado pelo associado" /></a>
              ) : <p className="suave">Sem comprovante anexado.</p>}
              {p.status === 'analise' && (
                <div className="acoes">
                  <button disabled={action.busy} onClick={() => confirm(p)}>Confirmar recebimento</button>
                  <button className="perigo" disabled={action.busy} onClick={() => reject(p)}>Recusar</button>
                </div>
              )}
            </article>
          ))}
        </>
      )}
    </>
  );
}
