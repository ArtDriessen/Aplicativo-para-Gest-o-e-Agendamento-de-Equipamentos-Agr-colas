import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api.js';
import { Icon, Loading, useLoad } from './ui.jsx';
import { Login, Register, Privacy, PasswordForm } from './auth.jsx';
import { Home, MyReservations, MyReport } from './member.jsx';
import { Equipment, Booking } from './booking.jsx';
import { Admin } from './admin.jsx';
import { Payments } from './pagamentos.jsx';

function useRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('/');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const change = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  return route;
}

function App() {
  const [session, setSession] = useState({ loading: true, user: null, error: '' });
  const [page, param] = useRoute();
  const load = useCallback(async () => {
    try {
      setSession({ loading: false, user: (await api('/auth/me')).user, error: '' });
    } catch (e) {
      setSession({ loading: false, user: null, error: e.message });
    }
  }, []);
  useEffect(() => {
    load();
    const expired = () => setSession({ loading: false, user: null, error: '' });
    window.addEventListener('sessao-expirada', expired);
    return () => window.removeEventListener('sessao-expirada', expired);
  }, [load]);

  const { user } = session;
  if (page === 'privacidade') return <Privacy />;
  if (session.loading || session.error) return <Loading error={session.error} />;
  if (!user) {
    if (page === 'cadastro') return <Register />;
    return <Login onUser={(u) => { window.location.hash = '#/'; setSession({ loading: false, user: u, error: '' }); }} />;
  }
  if (user.mustChangePassword) return <PasswordForm forced onDone={load} />;
  return <Logged user={user} page={page} param={param} onLogout={() => setSession({ loading: false, user: null, error: '' })} />;
}

function Logged({ user, page, param, onLogout }) {
  const config = useLoad('/config');
  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }); onLogout(); } catch (e) { window.alert(e.message); }
  };
  const menu = [['', 'inicio', 'Início'], ['agendar', 'agenda', 'Agendar'], ['reservas', 'lista', 'Reservas'], ['pagamentos', 'dinheiro', 'Pagar'],
    user.role === 'admin' ? ['admin', 'painel', 'Admin'] : ['relatorios', 'grafico', 'Relatórios'], ['conta', 'conta', 'Conta']];
  let view;
  if (!config.data) view = <Loading error={config.error} />;
  else if (page === 'agendar') view = <Booking equipmentId={param} config={config.data} />;
  else if (page === 'maquinas') view = <Equipment />;
  else if (page === 'pagamentos') view = <Payments config={config.data} />;
  else if (page === 'reservas') view = <MyReservations config={config.data} created={param} />;
  else if (page === 'relatorios') view = <MyReport />;
  else if (page === 'admin' && user.role === 'admin') view = <Admin tab={param} user={user} />;
  else if (page === 'conta') {
    view = (
      <>
        <h1>Minha conta</h1>
        <div className="cartao"><h3>{user.name}</h3><p className="suave">{user.email}</p>
          <div className="acoes"><a className="botao secundario" href="#/relatorios">Meu histórico</a><a className="botao secundario" href="#/privacidade" target="_blank" rel="noopener">Privacidade</a></div>
        </div>
        <PasswordForm />
        <button className="perigo cheio" onClick={logout}>Sair da conta</button>
      </>
    );
  } else view = <Home user={user} />;
  return (
    <>
      <header className="topo">
        <div className="topo-conteudo">
          <a className="marca" href="#/" aria-label="Início"><img src="/img/emblema.png" alt="" /></a>
          <span className="nome">APAGROH<small>Agenda Rural</small></span>
          <button onClick={logout}>Sair</button>
        </div>
      </header>
      <main>{view}</main>
      <nav className="menu-inferior" aria-label="Menu principal">
        {menu.map(([to, icon, label]) => (
          <a key={label} href={`#/${to}`} aria-current={(page || '') === to ? 'page' : undefined}><Icon name={icon} />{label}</a>
        ))}
      </nav>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
