import { useState } from 'react';
import { api } from './api.js';
import { useLoad, Loading, Notice, Badge, useAction, formData } from './ui.jsx';
import { money, parseMoney, period, today, RESERVATION, PAYMENT, KIND } from './format.js';

const TABS = [['resumo', 'Resumo'], ['reservas', 'Reservas'], ['associados', 'Associados'], ['equipamentos', 'Equipamentos'], ['manutencao', 'Manutenção'], ['relatorios', 'Relatórios'], ['auditoria', 'Auditoria']];

export function Admin({ tab = 'resumo', user }) {
  const View = { resumo: Summary, reservas: Reservations, associados: Members, equipamentos: EquipmentAdmin, manutencao: Maintenance, relatorios: Reports, auditoria: Audit }[tab] || Summary;
  return (
    <>
      <h1>Painel administrativo</h1>
      <nav className="abas">
        {TABS.map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => { window.location.hash = `#/admin/${id}`; }}>{label}</button>)}
      </nav>
      <View user={user} />
    </>
  );
}

function Summary() {
  const { data, error } = useLoad('/admin/summary');
  if (!data) return <Loading error={error} />;
  const items = [
    ['associados', data.pendingMembers, 'cadastros para aprovar'],
    ['reservas', data.pendingReservations, 'reservas para aprovar'],
    ['reservas', money(data.receivableCents), 'a receber'],
    ['reservas', data.refunds, 'pagamentos a devolver'],
    ['manutencao', data.openMaintenance, 'manutenções abertas'],
  ];
  return <div className="numeros">{items.map(([to, n, label]) => <a className="numero" href={`#/admin/${to}`} key={label}><strong>{n}</strong>{label}</a>)}</div>;
}

// Envia a ação e recarrega a lista, mesmo em caso de erro.
function useAdminAction(reload) {
  const action = useAction();
  const send = (path, body, success = 'Feito.') => action.run(async () => {
    try { await api(path, { method: 'POST', body }); } finally { await reload(); }
  }, success);
  return { ...action, send };
}

const FILTERS = ['pendentes', 'confirmadas', 'a-receber', 'a-devolver', 'todas'];

function Reservations() {
  const [filter, setFilter] = useState('pendentes');
  const { data, error, reload } = useLoad(`/reservations?all=1&filter=${filter}`);
  const { busy, send, messages } = useAdminAction(reload);
  if (!data) return <Loading error={error} />;
  const list = data.reservations;
  const act = (r, body) => send(`/admin/reservations/${r.id}`, body);
  const reject = (r) => { const note = window.prompt('Motivo da recusa (opcional):', ''); if (note !== null) act(r, { action: 'reject', note }); };
  const complete = (r) => {
    const value = window.prompt('Horas trabalhadas pela máquina (opcional):', '');
    if (value === null) return;
    const usedHours = value.trim() ? Number(value.replace(',', '.')) : null;
    if (Number.isNaN(usedHours)) { window.alert('Informe um número, por exemplo 3,5.'); return; }
    act(r, { action: 'complete', usedHours });
  };
  const cancel = (r) => { if (window.confirm('Cancelar esta reserva?')) send(`/reservations/${r.id}/cancel`, {}); };
  return (
    <>
      <label>Mostrar<select value={filter} onChange={(e) => setFilter(e.target.value)}>{FILTERS.map((f) => <option key={f} value={f}>{f.replace('-', ' ')}</option>)}</select></label>
      {list.length === 500 && <Notice kind="atencao">Mostrando apenas 500 registros.</Notice>}
      {messages}
      {!list.length && <Notice>Nada por aqui.</Notice>}
      {list.map((r) => (
        <article className="cartao" key={r.id}>
          <div className="linha entre"><h3>{r.equipmentName}</h3><Badge info={RESERVATION[r.status]} /></div>
          <p>{period(r.start, r.end)}<br /><strong>{r.userName}</strong> {r.userPhone && <a href={`https://wa.me/55${r.userPhone}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>}</p>
          {r.notes && <p className="suave">Obs.: {r.notes}</p>}
          <div className="linha entre"><span className="preco">{money(r.totalCents)}</span><Badge info={PAYMENT[r.paymentStatus]} /></div>
          <div className="acoes">
            {r.status === 'pendente' && <><button disabled={busy} onClick={() => act(r, { action: 'approve' })}>Aprovar</button><button className="perigo" disabled={busy} onClick={() => reject(r)}>Recusar</button></>}
            {r.status === 'confirmada' && <><button className="secundario" disabled={busy} onClick={() => complete(r)}>Concluir uso</button><button className="perigo" disabled={busy} onClick={() => cancel(r)}>Cancelar</button></>}
            {r.paymentStatus === 'pendente' && ['confirmada', 'concluida'].includes(r.status) && (
              <select aria-label="Registrar pagamento" value="" disabled={busy} onChange={(e) => { const method = e.target.value; if (window.confirm(`Confirmar pagamento (${method})?`)) act(r, { action: 'pay', method }); }}>
                <option value="" disabled>Registrar pagamento…</option>
                <option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="transferencia">Transferência</option><option value="outro">Outro</option>
              </select>
            )}
            {r.paymentStatus === 'pago' && <button className="secundario" disabled={busy} onClick={() => window.confirm('Desfazer o registro de pagamento?') && act(r, { action: 'unpay' })}>Desfazer pagamento</button>}
            {r.paymentStatus === 'estornar' && <button disabled={busy} onClick={() => window.confirm('Confirmar que o valor foi devolvido?') && act(r, { action: 'refund' })}>Valor devolvido</button>}
          </div>
        </article>
      ))}
    </>
  );
}

const MEMBER = { pendente: ['Aguardando', 'atencao'], ativo: ['Ativo', ''], bloqueado: ['Bloqueado', 'erro'] };

function Members({ user }) {
  const { data, error, reload } = useLoad('/admin/members');
  const { busy, run, send, messages } = useAdminAction(reload);
  const [secret, setSecret] = useState('');
  if (!data) return <Loading error={error} />;
  const act = (m, action, question) => { if (!question || window.confirm(question)) send(`/admin/members/${m.id}`, { action }); };
  const reveal = (m, action) => run(async () => {
    const r = await api(`/admin/members/${m.id}`, { method: 'POST', body: { action } });
    setSecret(action === 'showCpf' ? `CPF de ${m.name}: ${r.cpf}` : `Senha provisória de ${m.name}: ${r.temporaryPassword} — anote agora; ela não será mostrada novamente.`);
  });
  return (
    <>
      {messages}
      <Notice kind="atencao">{secret}</Notice>
      {data.members.map((m) => (
        <article className="cartao" key={m.id}>
          <div className="linha entre"><h3>{m.name}</h3><span className="linha">{m.role === 'admin' && <span className="selo">Administrador</span>}<Badge info={MEMBER[m.status]} /></span></div>
          <p className="suave">{[m.locality, m.cpf, m.email].filter(Boolean).join(' · ')}<br />{m.phone && <a href={`https://wa.me/55${m.phone}`} target="_blank" rel="noopener noreferrer">WhatsApp {m.phone}</a>}</p>
          {m.id !== user.id && (
            <div className="acoes">
              {m.status === 'pendente' && <><button disabled={busy} onClick={() => act(m, 'approve')}>Aprovar</button><button className="perigo" disabled={busy} onClick={() => act(m, 'reject', 'Recusar e apagar este cadastro?')}>Recusar</button></>}
              {m.cpf && <button className="secundario" disabled={busy} onClick={() => reveal(m, 'showCpf')}>Ver CPF</button>}
              {m.status === 'ativo' && <>
                <button className="secundario" disabled={busy} onClick={() => window.confirm(`Gerar senha provisória para ${m.name}?`) && reveal(m, 'resetPassword')}>Nova senha</button>
                {m.role === 'admin'
                  ? <button className="secundario" disabled={busy} onClick={() => act(m, 'demote', 'Retirar o acesso de administrador?')}>Retirar administração</button>
                  : <button className="secundario" disabled={busy} onClick={() => act(m, 'promote', `Dar acesso total de administrador a ${m.name}?`)}>Tornar administrador</button>}
                <button className="perigo" disabled={busy} onClick={() => act(m, 'block', `Bloquear ${m.name}?`)}>Bloquear</button>
              </>}
              {m.status === 'bloqueado' && <button disabled={busy} onClick={() => act(m, 'unblock')}>Desbloquear</button>}
            </div>
          )}
        </article>
      ))}
    </>
  );
}

const cents = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));

function EquipmentAdmin() {
  const { data, error, reload } = useLoad('/equipment');
  const [editing, setEditing] = useState(null);
  const { busy, run, messages } = useAction();
  if (!data) return <Loading error={error} />;
  const submit = (e) => {
    e.preventDefault();
    const f = formData(e);
    run(async () => {
      const priceHourCents = parseMoney(f.hour);
      const priceDayCents = parseMoney(f.day);
      if (Number.isNaN(priceHourCents) || Number.isNaN(priceDayCents)) throw new Error('Valor inválido. Use o formato 150,00.');
      const body = { name: f.name, kind: f.kind, description: f.description, priceHourCents, priceDayCents, active: f.active === 'on' };
      await api(editing.id ? `/equipment/${editing.id}` : '/equipment', { method: editing.id ? 'PUT' : 'POST', body });
      setEditing(null);
      await reload();
    }, 'Equipamento salvo.');
  };
  if (editing) {
    return (
      <form className="cartao" onSubmit={submit}>
        <h3>{editing.id ? 'Editar equipamento' : 'Novo equipamento'}</h3>
        {messages}
        <label>Nome<input name="name" required maxLength={120} defaultValue={editing.name} /></label>
        <label>Tipo<select name="kind" defaultValue={editing.kind || 'maquina'}><option value="maquina">Máquina</option><option value="implemento">Implemento</option></select></label>
        <label>Descrição<textarea name="description" maxLength={500} defaultValue={editing.description} /></label>
        <label>Valor por hora em R$ (vazio = não aluga por hora)<input name="hour" inputMode="decimal" defaultValue={cents(editing.priceHourCents)} /></label>
        <label>Valor por dia em R$ (vazio = não aluga por dia)<input name="day" inputMode="decimal" defaultValue={cents(editing.priceDayCents)} /></label>
        <label className="marcar"><input name="active" type="checkbox" defaultChecked={editing.active !== false} /><span>Disponível para reservas</span></label>
        <div className="acoes"><button disabled={busy}>Salvar</button><button type="button" className="secundario" onClick={() => setEditing(null)}>Voltar</button></div>
      </form>
    );
  }
  return (
    <>
      {messages}
      <button className="cheio" onClick={() => setEditing({})}>+ Cadastrar equipamento</button>
      <h2>Cadastrados</h2>
      {data.equipment.map((e) => (
        <article className="cartao" key={e.id}>
          <div className="linha entre"><h3>{e.name}</h3><span className={`selo ${e.active ? '' : 'neutro'}`}>{e.active ? KIND[e.kind] : 'Inativo'}</span></div>
          <p className="suave">Hora: {e.priceHourCents === null ? '—' : money(e.priceHourCents)} · Dia: {e.priceDayCents === null ? '—' : money(e.priceDayCents)}</p>
          <button className="secundario" onClick={() => setEditing(e)}>Editar</button>
        </article>
      ))}
    </>
  );
}

function Maintenance() {
  const list = useLoad('/admin/maintenance');
  const equipment = useLoad('/equipment');
  const { busy, run, send, messages } = useAdminAction(list.reload);
  if (!list.data || !equipment.data) return <Loading error={list.error || equipment.error} />;
  const submit = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const body = formData(e);
    body.equipmentId = Number(body.equipmentId);
    run(async () => {
      const create = (extra) => api('/admin/maintenance', { method: 'POST', body: { ...body, ...extra } });
      try {
        await create({});
      } catch (err) {
        const conflicts = err.data?.conflicts;
        if (!conflicts) throw err;
        const names = conflicts.map((c) => `• ${c.userName}: ${period(c.start, c.end)}`).join('\n');
        if (!window.confirm(`Estas reservas serão canceladas:\n${names}\n\nAvise os associados. Continuar?`)) throw new Error('Manutenção não agendada.');
        await create({ cancelConflicts: true });
      }
      form.reset();
      await list.reload();
    }, 'Manutenção agendada. O período foi bloqueado no calendário.');
  };
  const finish = (m, status) => {
    let costCents = 0;
    if (status === 'concluida') {
      const value = window.prompt('Custo da manutenção em R$ (vazio = sem custo):', '');
      if (value === null) return;
      costCents = parseMoney(value) ?? 0;
      if (Number.isNaN(costCents)) { window.alert('Valor inválido.'); return; }
    } else if (!window.confirm('Cancelar esta manutenção?')) return;
    send(`/admin/maintenance/${m.id}`, { status, costCents });
  };
  return (
    <>
      <form className="cartao" onSubmit={submit}>
        <h3>Agendar manutenção</h3>
        <label>Equipamento<select name="equipmentId" required defaultValue=""><option value="" disabled>Escolha…</option>{equipment.data.equipment.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <label>Tipo<select name="kind"><option value="preventiva">Preventiva</option><option value="corretiva">Corretiva</option></select></label>
        <label>Descrição<textarea name="description" required minLength={3} maxLength={500} /></label>
        <label>De<input name="startDate" type="date" required defaultValue={today()} /></label>
        <label>Até<input name="endDate" type="date" required defaultValue={today()} /></label>
        {messages}
        <button className="cheio" disabled={busy}>Agendar</button>
      </form>
      <h2>Histórico</h2>
      {list.data.maintenance.map((m) => (
        <article className="cartao" key={m.id}>
          <div className="linha entre"><h3>{m.equipmentName}</h3><span className={`selo ${m.status === 'agendada' ? 'atencao' : 'neutro'}`}>{m.status === 'concluida' ? 'concluída' : m.status}</span></div>
          <p>{period(m.start, m.end)} · {m.kind}<br /><span className="suave">{m.description}</span></p>
          {m.status === 'concluida' && <p className="preco">Custo: {money(m.costCents)}</p>}
          {m.status === 'agendada' && <div className="acoes"><button disabled={busy} onClick={() => finish(m, 'concluida')}>Concluir</button><button className="perigo" disabled={busy} onClick={() => finish(m, 'cancelada')}>Cancelar</button></div>}
        </article>
      ))}
    </>
  );
}

function Reports() {
  const year = today().slice(0, 4);
  const [range, setRange] = useState({ from: `${year}-01-01`, to: `${year}-12-31` });
  const query = `from=${range.from}&to=${range.to}`;
  const { data, error } = useLoad(`/admin/reports?${query}`);
  const change = (key) => (e) => e.target.value && setRange({ ...range, [key]: e.target.value });
  return (
    <>
      <div className="cartao">
        <label>De<input type="date" value={range.from} onChange={change('from')} /></label>
        <label>Até<input type="date" value={range.to} onChange={change('to')} /></label>
        <a className="botao secundario cheio" href={`/api/admin/reports.csv?${query}`}>Baixar planilha (CSV)</a>
      </div>
      {!data ? <Loading error={error} /> : (
        <div className="cartao rolagem">
          <table>
            <thead><tr><th>Equipamento</th><th>Usos</th><th>Horas</th><th>Dias</th><th>Recebido</th><th>A receber</th><th>Manutenção</th></tr></thead>
            <tbody>{data.rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.completed}</td><td>{r.hours}</td><td>{r.days}</td><td>{money(r.paidCents)}</td><td>{money(r.pendingCents)}</td><td>{money(r.maintenanceCents)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Audit() {
  const { data, error } = useLoad('/admin/audit');
  if (!data) return <Loading error={error} />;
  return (
    <div className="cartao rolagem">
      <table>
        <thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Detalhe</th><th>IP</th></tr></thead>
        <tbody>{data.entries.map((a) => <tr key={a.id}><td>{a.at}</td><td>{a.user || '—'}</td><td>{a.action}</td><td>{a.detail}</td><td>{a.ip}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
