import { useState } from 'react';
import { api } from './api.js';
import { useLoad, Loading, Notice, useAction } from './ui.jsx';
import { money, day, addDays, today, period, KIND } from './format.js';

export function Equipment() {
  const { data, error } = useLoad('/equipment');
  if (!data) return <Loading error={error} />;
  const list = data.equipment.filter((e) => e.active);
  return (
    <>
      <h1>Máquinas e implementos</h1>
      {!list.length && <Notice>Nenhum equipamento cadastrado ainda.</Notice>}
      {list.map((e) => (
        <article className="cartao" key={e.id}>
          <div className="linha entre"><h3>{e.name}</h3><span className="selo">{KIND[e.kind]}</span></div>
          {e.description && <p className="suave">{e.description}</p>}
          <p className="preco">
            {money(e.priceHourCents)} por hora
          </p>
          <a className="botao cheio" href={`#/agendar/${e.id}`}>Ver disponibilidade e agendar</a>
        </article>
      ))}
    </>
  );
}

export function Booking({ equipmentId, config }) {
  const list = useLoad('/equipment');
  if (!list.data) return <Loading error={list.error} />;
  const equipment = list.data.equipment.filter((e) => e.active);
  const chosen = equipment.find((e) => String(e.id) === equipmentId);
  return (
    <>
      <h1>Agendar máquina</h1>
      <label>Equipamento
        <select value={chosen?.id ?? ''} onChange={(ev) => { window.location.hash = `#/agendar/${ev.target.value}`; }}>
          <option value="" disabled>Escolha…</option>
          {equipment.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </label>
      {chosen && <Schedule key={chosen.id} equipment={chosen} config={config} />}
    </>
  );
}

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const hourText = (h) => `${String(h).padStart(2, '0')}:00`;
const overlaps = (busy, start, end) => busy.filter((b) => b.start < end && b.end > start);

function Schedule({ equipment, config }) {
  const now = today();
  const [mode, setMode] = useState('hora');
  const perDay = config.closeHour - config.openHour;
  const [plan, setPlan] = useState('uso');
  const [month, setMonth] = useState(now.slice(0, 7));
  const [first, setFirst] = useState(null);
  const [last, setLast] = useState(null);
  const [hours, setHours] = useState(null); // [início, fim)
  const [notes, setNotes] = useState('');
  const calendar = useLoad(`/equipment/${equipment.id}/calendar?month=${month}`);
  const action = useAction();
  const busy = calendar.data?.busy ?? [];

  const reset = () => { setFirst(null); setLast(null); setHours(null); };
  const moveMonth = (n) => {
    const [y, m] = month.split('-').map(Number);
    setMonth(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7));
    reset();
  };
  const [year, number] = month.split('-').map(Number);
  const blanks = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
  const total = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const limit = addDays(now, config.maxAdvanceDays);
  const slots = Array.from({ length: config.closeHour - config.openHour }, (_, i) => config.openHour + i);
  const taken = (date, h) => overlaps(busy, `${date} ${hourText(h)}`, `${date} ${hourText(h + 1)}`)[0];

  const dayState = (date) => {
    const list = overlaps(busy, `${date} 00:00`, `${addDays(date, 1)} 00:00`);
    if (!list.length) return '';
    return slots.every((h) => taken(date, h)) ? 'ocupado' : 'parcial';
  };

  const pickDay = (date) => {
    setHours(null);
    // Por dia: o primeiro toque escolhe o início, o segundo o fim (no mesmo mês).
    if (mode === 'dia' && first && !last && date >= first) setLast(date);
    else { setFirst(date); setLast(null); }
  };
  const pickHour = (h) => {
    if (!hours || h < hours[0] || hours[1] - hours[0] > 1) return setHours([h, h + 1]);
    if (h === hours[0]) return setHours(null);
    for (let i = hours[0]; i <= h; i++) if (taken(first, i)) return setHours([h, h + 1]);
    return setHours([hours[0], h + 1]);
  };

  const end = last || first;
  let selection = null;
  if (mode === 'hora' && first && hours) {
    selection = {
      quantity: hours[1] - hours[0], price: equipment.priceHourCents,
      start: `${first} ${hourText(hours[0])}`, end: `${first} ${hourText(hours[1])}`,
      body: { date: first, startHour: hours[0], endHour: hours[1] },
    };
  } else if (mode === 'dia' && first) {
    const quantity = Math.round((Date.parse(end) - Date.parse(first)) / 86400000) + 1;
    selection = {
      quantity: quantity * perDay, days: quantity, price: equipment.priceHourCents, start: `${first} 00:00`, end: `${addDays(end, 1)} 00:00`,
      body: { startDate: first, endDate: end },
    };
  }
  const conflict = selection && overlaps(busy, selection.start, selection.end).length > 0;

  const confirm = () => action.run(async () => {
    try {
      const r = await api('/reservations', { method: 'POST', body: { equipmentId: equipment.id, mode, notes, paymentPlan: plan, ...selection.body } });
      window.location.hash = `#/reservas/${r.status}`;
    } catch (e) {
      calendar.reload();
      throw e;
    }
  });

  return (
    <>
      <div className="abas" role="group" aria-label="Tipo de reserva">
        <button type="button" aria-pressed={mode === 'hora'} onClick={() => { setMode('hora'); reset(); }}>Por hora · {money(equipment.priceHourCents)}/h</button>
        <button type="button" aria-pressed={mode === 'dia'} onClick={() => { setMode('dia'); reset(); }}>Dia inteiro · {perDay} h</button>
      </div>
      <div className="cartao">
        <div className="linha entre">
          <button type="button" className="secundario" onClick={() => moveMonth(-1)} disabled={month <= now.slice(0, 7)} aria-label="Mês anterior">‹</button>
          <h3>{MONTHS[number - 1]} {year}</h3>
          <button type="button" className="secundario" onClick={() => moveMonth(1)} disabled={month >= limit.slice(0, 7)} aria-label="Próximo mês">›</button>
        </div>
        {!calendar.data ? <Loading error={calendar.error} /> : (
          <>
            <div className="calendario">
              {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d, i) => <span className="semana" key={i}>{d}</span>)}
              {Array.from({ length: blanks }, (_, i) => <span key={`v${i}`} />)}
              {Array.from({ length: total }, (_, i) => {
                const date = `${month}-${String(i + 1).padStart(2, '0')}`;
                const state = dayState(date);
                const chosen = first && date >= first && date <= end;
                const closed = date < now || date > limit || (mode === 'dia' && (date === now || state !== ''));
                return (
                  <button type="button" key={date} disabled={closed} aria-pressed={!!chosen} onClick={() => pickDay(date)}
                    aria-label={`${day(date)}${state === 'ocupado' ? ', ocupado' : state === 'parcial' ? ', parcialmente ocupado' : ''}`}
                    className={chosen ? 'escolhido' : state}>{i + 1}</button>
                );
              })}
            </div>
            <div className="legenda"><span>Livre</span><span className="parcial">Parcialmente ocupado</span><span className="ocupado">Ocupado</span></div>
            {mode === 'dia' && <p className="suave">Toque no primeiro dia e depois no último. Máximo de {config.maxReservationDays} dias.</p>}
          </>
        )}
      </div>

      {mode === 'hora' && first && calendar.data && (
        <div className="cartao">
          <h3>Horários de {day(first)}</h3>
          <p className="suave">Toque na primeira hora e depois na última.</p>
          <div className="horas">
            {slots.map((h) => {
              const b = taken(first, h);
              const past = first === now && h <= Number(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()).slice(0, 2));
              const label = b ? (b.type === 'manutencao' ? 'Manutenção' : b.mine ? 'Sua reserva' : b.userName || 'Ocupado') : past ? 'Encerrado' : 'Livre';
              return (
                <button type="button" key={h} disabled={!!b || past} aria-pressed={!!hours && h >= hours[0] && h < hours[1]} onClick={() => pickHour(h)}>
                  {hourText(h)}–{hourText(h + 1)}<small>{label}</small>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {selection && (
        <div className="cartao">
          <h3>Resumo</h3>
          <p>{equipment.name}<br />{period(selection.start, selection.end)}</p>
          <p className="preco">
            {selection.days ? `${selection.days} dia(s) × ${perDay} h = ` : ''}{selection.quantity} h × {money(selection.price)} = {money(selection.quantity * selection.price)}
          </p>
          {selection.days && <p className="suave">O valor é por hora. Se a máquina trabalhar menos horas, a diretoria pode ajustar ao concluir o uso.</p>}
          <fieldset>
            <legend>Como você prefere pagar?</legend>
            <label className="marcar"><input type="radio" name="plan" checked={plan === 'uso'} onChange={() => setPlan('uso')} /><span><strong>Após o uso</strong><br />Pix direto para a conta da APAGROH, com comprovante.</span></label>
            <label className="marcar"><input type="radio" name="plan" checked={plan === 'mensal'} onChange={() => setPlan('mensal')} /><span><strong>No fim do mês</strong><br />Um único pagamento com todos os usos do mês.</span></label>
          </fieldset>
          <label>Observação (opcional)<textarea maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          {conflict && <Notice kind="erro">Há dias ou horários ocupados no período escolhido.</Notice>}
          {action.messages}
          <button className="cheio" disabled={action.busy || conflict} onClick={confirm}>Confirmar reserva</button>
        </div>
      )}
    </>
  );
}
