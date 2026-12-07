import { useState, type FormEvent } from 'react';
import { api, session, type Admin } from '../api';
import { ErrorText, useAction } from '../lib';
import { Logo } from '../Logo';

export function LoginPage({ onLogin }: { onLogin: (a: Admin) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api<{ token: string; admin: Admin }>('/auth/login', { body: { email, password } });
      session.set(r.token);
      onLogin(r.admin);
    });
  };

  return (
    <div className="login">
      <form onSubmit={submit} className="card form">
        <h1 className="login-title"><Logo size={36} />MOIDA KEY 관리자</h1>
        <label>
          이메일
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label>
          비밀번호
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <ErrorText error={error} />
        <button className="primary" disabled={busy}>{busy ? '로그인 중…' : '로그인'}</button>
        <p className="muted small">계정이 없으면 다른 관리자(소유자)에게 [관리자 계정]에서 추가해 달라고 요청하세요.</p>
      </form>
    </div>
  );
}
