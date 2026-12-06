import { useState, type ChangeEvent, type FormEvent } from 'react';
import { api, session, type Admin } from '../api';
import { ErrorText, useAction } from '../lib';

/** 관리자가 한 명도 없을 때: 첫 소유자(owner) 계정 만들기 */
export function SetupPage({ onDone }: { onDone: (a: Admin) => void }) {
  const [form, setForm] = useState({ code: '', email: '', name: '', password: '', confirm: '' });
  const { busy, error, run, setError } = useAction();
  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (form.password !== form.confirm) {
      setError('비밀번호 확인이 맞지 않습니다.');
      return;
    }
    void run(async () => {
      const r = await api<{ token: string; admin: Admin }>('/setup', {
        body: { code: form.code, email: form.email, name: form.name, password: form.password },
      });
      session.set(r.token);
      onDone(r.admin);
    });
  };

  return (
    <div className="login">
      <form onSubmit={submit} className="card form">
        <h1>관리자 초기 설정</h1>
        <p className="muted small">
          아직 관리자가 없습니다. 첫 관리자(소유자) 계정을 만듭니다.<br />
          <strong>설정 코드</strong>는 서버를 띄운 터미널 로그의 상자 안에 있습니다 (예: <code>ABCD-EFGH</code>).
        </p>
        <label>설정 코드<input value={form.code} onChange={set('code')} placeholder="ABCD-EFGH" autoComplete="off" required /></label>
        <label>이메일<input type="email" value={form.email} onChange={set('email')} autoComplete="username" required /></label>
        <label>이름<input value={form.name} onChange={set('name')} required /></label>
        <label>비밀번호 (10자 이상, 영문+숫자)<input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" required /></label>
        <label>비밀번호 확인<input type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" required /></label>
        <ErrorText error={error} />
        <button className="primary" disabled={busy}>{busy ? '만드는 중…' : '관리자 만들기'}</button>
      </form>
    </div>
  );
}
