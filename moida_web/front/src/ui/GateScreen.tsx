// ⚠ 임시: 앱 테스트 게이트 화면 — 출시 전에 지운다 (core/server/gate.ts, server/src/app-api/gate.ts).
// 앱을 열면 가장 먼저 확인하고, 게이트가 켜진 서버면 관리자 로그인을 받은 뒤에만 앱(children)을 보여 준다.

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { gateLogin, gateStatus } from '../core/server/gate';
import { Logo } from './Logo';

type State = 'checking' | 'login' | 'open' | 'error';

export function Gate({ baseUrl, onOpen, children }: { baseUrl: string; onOpen: () => void; children: ReactNode }) {
  const [state, setState] = useState<State>('checking');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const check = () => {
    setState('checking');
    gateStatus(baseUrl)
      .then((s) => setState(!s.required || s.ok ? 'open' : 'login'))
      .catch(() => setState('error'));
  };
  useEffect(check, [baseUrl]);
  useEffect(() => {
    if (state === 'open') onOpen();
  }, [state, onOpen]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await gateLogin(baseUrl, email.trim(), password);
      setPassword('');
      setState('open');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (state === 'open') return <>{children}</>;
  if (state === 'checking') return null;

  if (state === 'error') {
    return (
      <main className="screen center-screen">
        <Logo size={56} />
        <h1>서버에 연결할 수 없어요</h1>
        <p className="muted">인터넷 연결을 확인한 뒤 다시 시도해 주세요.</p>
        <div className="col-actions">
          <button className="btn btn-primary" onClick={check}>다시 시도</button>
        </div>
      </main>
    );
  }

  return (
    <main className="screen center-screen">
      <Logo size={56} />
      <h1>MOIDA KEY 테스트</h1>
      <p className="muted">지금은 테스트 기간이에요. 관리자 계정으로 로그인하세요.</p>
      <form className="form" onSubmit={submit} style={{ textAlign: 'left' }}>
        <div className="field">
          <label htmlFor="gate-email">이메일</label>
          <input id="gate-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="gate-password">비밀번호</label>
          <input id="gate-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {error && <p className="is-error small" role="alert">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? '확인 중…' : '로그인'}</button>
      </form>
    </main>
  );
}
