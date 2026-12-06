import { useState, type FormEvent } from 'react';
import { api, type Admin, type Role } from '../api';
import { Badge, ErrorText, Loading, Page, fmtDate, useAction, useLoad } from '../lib';

interface AdminRow extends Admin {
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export function AdminsPage({ admin }: { admin: Admin }) {
  const { data, error, loading, reload } = useLoad(() => api<{ items: AdminRow[] }>('/admins'), []);
  const [form, setForm] = useState({ email: '', name: '', role: 'operator' as Role, password: '' });
  const create = useAction();
  const act = useAction();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void create.run(async () => {
      await api('/admins', { body: form });
      setForm({ email: '', name: '', role: 'operator', password: '' });
      reload();
    });
  };
  const patch = (id: string, body: Record<string, unknown>) => act.run(async () => { await api(`/admins/${id}`, { method: 'PATCH', body }); reload(); });
  const resetPassword = (a: AdminRow) => {
    const pw = prompt(`${a.email}의 새 비밀번호 (10자 이상, 영문+숫자). 그 계정의 로그인은 모두 끊깁니다.`);
    if (pw) void patch(a.id, { password: pw });
  };

  return (
    <Page title="관리자 계정">
      <Loading error={error} loading={loading && !data} />
      <ErrorText error={act.error} />
      {data && (
        <table>
          <thead><tr><th>이름</th><th>이메일</th><th>권한</th><th>상태</th><th>최근 로그인</th><th></th></tr></thead>
          <tbody>
            {data.items.map((a) => (
              <tr key={a.id}>
                <td>{a.name}{a.id === admin.id && <span className="muted small"> (나)</span>}</td>
                <td>{a.email}</td>
                <td>
                  <select value={a.role} onChange={(e) => patch(a.id, { role: e.target.value })} disabled={a.id === admin.id || act.busy}>
                    <option value="owner">소유자</option>
                    <option value="operator">운영자</option>
                    <option value="viewer">조회자</option>
                  </select>
                </td>
                <td><Badge value={a.status} /></td>
                <td>{fmtDate(a.lastLoginAt)}</td>
                <td className="nowrap">
                  {a.id !== admin.id && (
                    a.status === 'active'
                      ? <button onClick={() => confirm(`${a.email}을(를) 비활성화할까요?`) && patch(a.id, { status: 'disabled' })}>비활성화</button>
                      : <button onClick={() => patch(a.id, { status: 'active' })}>활성화</button>
                  )}
                  <button onClick={() => resetPassword(a)}>비밀번호 재설정</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form className="card form" onSubmit={submit}>
        <h3>관리자 추가</h3>
        <div className="grid2">
          <label>이메일<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
          <label>이름<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label>
            권한
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              <option value="operator">운영자 — 회원·문의·설정 변경</option>
              <option value="viewer">조회자 — 조회만</option>
              <option value="owner">소유자 — API 키·관리자·감사 로그까지</option>
            </select>
          </label>
          <label>처음 비밀번호 (10자 이상, 영문+숫자)<input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
        </div>
        <ErrorText error={create.error} />
        <button className="primary" disabled={create.busy}>추가</button>
      </form>
    </Page>
  );
}

export function AccountPage({ admin }: { admin: Admin }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState(false);
  const act = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      await api('/auth/password', { body: { current, next } });
      setCurrent('');
      setNext('');
      setDone(true);
    });
  };
  return (
    <Page title="내 계정">
      <dl className="kv card">
        <dt>이름</dt><dd>{admin.name}</dd>
        <dt>이메일</dt><dd>{admin.email}</dd>
        <dt>권한</dt><dd><Badge value={admin.role} /></dd>
      </dl>
      <form className="card form" onSubmit={submit}>
        <h3>비밀번호 변경</h3>
        <label>현재 비밀번호<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></label>
        <label>새 비밀번호 (10자 이상, 영문+숫자)<input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required /></label>
        <ErrorText error={act.error} />
        {done && <p className="small">변경했습니다. 다른 곳의 로그인은 모두 끊겼습니다.</p>}
        <button className="primary" disabled={act.busy}>변경</button>
      </form>
    </Page>
  );
}
