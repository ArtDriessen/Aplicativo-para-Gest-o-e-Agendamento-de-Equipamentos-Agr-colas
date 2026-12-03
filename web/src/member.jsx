import { api } from './api.js';
import { useLoad, Loading, Notice, Badge, Icon, useAction } from './ui.jsx';
import { money, period, RESERVATION, PAYMENT, PLAN } from './format.js';

export const Home = ({ user }) => (
  <>
    <div className="heroi">
      <img src="/img/logo.png" alt="APAGROH Agenda Rural" width="720" height="489" />
      <p>Olá, <strong>{user.name.split(' ')[0]}</strong>! O que vamos fazer?</p>
    </div>
    <div className="blocos">
      <a className="bloco destaque" href="#/agendar"><Icon name="agenda" /><strong>Agendar Máquina</strong></a>
      <a className="bloco" href="#/maquinas"><Icon name="trator" /><strong>Máquinas Disponíveis</strong></a>
      <a className="bloco" href="#/reservas"><Icon name="lista" /><strong>Minhas Reservas</strong></a>
      <a className="bloco" href="#/pagamentos"><Icon name="dinheiro" /><strong>Pagamentos</strong></a>
      <a className="bloco largo" href="#/relatorios"><Icon name="grafico" /><strong>Relatórios</strong></a>
      {user.role === 'admin' && <a className="bloco largo" href="#/admin"><Icon name="painel" /><strong>Painel administrativo</strong></a>}
    </div>
    <img className="paisagem" src="/img/campo.svg" alt="" />
  </>
);

export function MyReservations({ config, created }) {
  const { data, error, reload } = useLoad('/reservations');
  const action = useAction();
  if (!data) return <Loading error={error} />;
  const cancel = (r) => {
    if (!window.confirm(`Cancelar a reserva de ${r.equipmentName}?`)) return;
    action.run(async () => {
      try { await api(`/reservations/${r.id}/cancel`, { method: 'POST' }); } finally { await reload(); }
    }, 'Reserva cancelada.');
  };
  const changePlan = (r, paymentPlan) => action.run(async () => {
    try { await api(`/reservations/${r.id}/plan`, { method: 'POST', body: { paymentPlan } }); } finally { await reload(); }
  }, 'Forma de pagamento atualizada.');
  const now = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  const owes = data.reservations.some((r) => r.paymentStatus === 'pendente' && ['confirmada', 'concluida'].includes(r.status) && r.end <= now);
  return (
    <>
      <h1>Minhas reservas</h1>
      {created && <Notice>{created === 'pendente' ? 'Pedido enviado! A diretoria vai analisar.' : 'Reserva confirmada!'}</Notice>}
      {action.messages}
      {owes && <Notice kind="atencao">Você tem usos para pagar. <a href="#/pagamentos">Ir para Pagamentos</a></Notice>}
      {!data.reservations.length && <Notice>Você ainda não tem reservas. <a href="#/agendar">Agendar agora</a></Notice>}
      {data.reservations.map((r) => (
        <article className="cartao" key={r.id}>
          <div className="linha entre"><h3>{r.equipmentName}</h3><Badge info={RESERVATION[r.status]} /></div>
          <p>{period(r.start, r.end)}</p>
          <div className="linha entre">
            <span className="preco">{money(r.totalCents)}</span>
            <Badge info={r.status === 'pendente' && r.paymentStatus === 'pendente' ? null : PAYMENT[r.paymentStatus]} />
          </div>
          {r.adminNote && <p className="suave">Diretoria: {r.adminNote}</p>}
          {r.paymentStatus === 'pendente' && ['pendente', 'confirmada', 'concluida'].includes(r.status) && (
            <label>Forma de pagamento
              <select value={r.paymentPlan} disabled={action.busy} onChange={(e) => changePlan(r, e.target.value)}>
                {Object.entries(PLAN).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
          )}
          {['pendente', 'confirmada'].includes(r.status) && r.start > now && (
            <div className="acoes"><button className="perigo" disabled={action.busy} onClick={() => cancel(r)}>Cancelar reserva</button></div>
          )}
        </article>
      ))}
    </>
  );
}

export function MyReport() {
  const { data, error } = useLoad('/reports/me');
  if (!data) return <Loading error={error} />;
  return (
    <>
      <h1>Meu histórico de uso</h1>
      <div className="numeros">
        <div className="numero"><strong>{data.completed}</strong>usos concluídos</div>
        <div className="numero"><strong>{data.hours} h · {data.days} d</strong>horas e dias reservados</div>
        <div className="numero"><strong>{money(data.paidCents)}</strong>pago</div>
        <div className="numero"><strong>{money(data.pendingCents)}</strong>a pagar</div>
      </div>
      <h2>Equipamentos mais usados</h2>
      {!data.byEquipment.length && <p className="suave">Ainda não há usos concluídos.</p>}
      {data.byEquipment.map((e) => <div className="cartao linha entre" key={e.name}><span>{e.name}</span><span className="selo">{e.count}×</span></div>)}
    </>
  );
}
