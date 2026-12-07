import { useEffect, useState } from 'react';
import { api, can, session, setUnauthorizedHandler, type Admin } from './api';
import { go, useRoute } from './lib';
import { LoginPage } from './pages/Login';
import { SetupPage } from './pages/Setup';
import { DashboardPage } from './pages/Dashboard';
import { KeyringDetailPage, KeyringsPage } from './pages/Keyrings';
import { InquiriesPage, InquiryDetailPage } from './pages/Inquiries';
import { SettingsPage } from './pages/Settings';
import { AuditPage } from './pages/Audit';
import { AccountPage, AdminsPage } from './pages/Admins';
import { NoticesPage } from './pages/Notices';
import { Logo } from './Logo';

const NAV = [
  { path: 'dashboard', label: '대시보드' },
  { path: 'keyrings', label: '회원(키링)' },
  { path: 'inquiries', label: '문의' },
  { path: 'notices', label: '앱 알림' },
  { path: 'settings', label: '환경설정' },
  { path: 'audit', label: '감사 로그', owner: true },
  { path: 'admins', label: '관리자 계정', owner: true },
];

export function App() {
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [checking, setChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const route = useRoute();

  useEffect(() => {
    setUnauthorizedHandler(() => setAdmin(null));
    (async () => {
      try {
        // 관리자가 한 명도 없으면 초기 설정 화면
        const s = await api<{ needsSetup: boolean }>('/setup/status');
        setNeedsSetup(s.needsSetup);
        if (!s.needsSetup && session.token) {
          const r = await api<{ admin: Admin }>('/auth/me').catch(() => null);
          if (r) setAdmin(r.admin);
          else session.clear();
        }
      } catch (e) {
        setServerError(e instanceof Error ? e.message : String(e));
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  const enter = (a: Admin) => {
    setNeedsSetup(false);
    setAdmin(a);
    go('/dashboard');
  };

  if (checking) return <p className="muted center">확인 중…</p>;
  if (serverError) return <p className="error center">{serverError}<br /><span className="muted small">moida_web에서 npm run dev로 서버와 DB를 띄웠는지, 관리자 서버(:8788)에 접속할 수 있는 곳인지 확인하세요.</span></p>;
  if (needsSetup) return <SetupPage onDone={enter} />;
  if (!admin) return <LoginPage onLogin={enter} />;

  const [section = 'dashboard', id] = route.path;
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    session.clear();
    setAdmin(null);
  };

  let page;
  switch (section) {
    case 'keyrings': page = id ? <KeyringDetailPage id={id} admin={admin} /> : <KeyringsPage route={route} />; break;
    case 'inquiries': page = id ? <InquiryDetailPage id={id} admin={admin} /> : <InquiriesPage route={route} />; break;
    case 'notices': page = <NoticesPage admin={admin} />; break;
    case 'settings': page = <SettingsPage admin={admin} tab={id} />; break;
    case 'audit': page = can.own(admin) ? <AuditPage route={route} /> : null; break;
    case 'admins': page = can.own(admin) ? <AdminsPage admin={admin} /> : null; break;
    case 'account': page = <AccountPage admin={admin} />; break;
    default: page = <DashboardPage />;
  }

  return (
    <div className="layout">
      <aside className="side">
        <div className="brand"><Logo size={32} /><span>MOIDA KEY<small>관리자</small></span></div>
        <nav>
          {NAV.filter((n) => !n.owner || can.own(admin)).map((n) => (
            <a key={n.path} href={`#/${n.path}`} className={section === n.path ? 'on' : ''}>{n.label}</a>
          ))}
        </nav>
        <div className="me">
          <a href="#/account">{admin.name}</a>
          <span className="muted">{admin.email} · {admin.role}</span>
          <button className="link" onClick={logout}>로그아웃</button>
        </div>
      </aside>
      <main className="main">{page ?? <p className="error">권한이 없습니다.</p>}</main>
    </div>
  );
}
