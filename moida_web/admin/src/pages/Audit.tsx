import { useState } from 'react';
import { api } from '../api';
import { Loading, Page, Pager, fmtDate, go, useLoad, type Route } from '../lib';

interface AuditRow {
  id: number;
  adminEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}

export function AuditPage({ route }: { route: Route }) {
  const action = route.query.get('action') ?? '';
  const page = Number(route.query.get('page')) || 1;
  const [input, setInput] = useState(action);
  const { data, error, loading } = useLoad(
    () => api<{ total: number; page: number; size: number; items: AuditRow[] }>(`/audit-logs?${new URLSearchParams({ action, page: String(page), size: '50' })}`),
    [action, page],
  );
  const nav = (p: Record<string, string>) => go(`/audit?${new URLSearchParams({ action, page: '1', ...p })}`);

  return (
    <Page title="감사 로그">
      <form className="filters" onSubmit={(e) => { e.preventDefault(); nav({ action: input }); }}>
        <input placeholder="동작 앞부분 (예: secret, keyring, auth)" value={input} onChange={(e) => setInput(e.target.value)} />
        <button>검색</button>
      </form>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <>
          <table>
            <thead><tr><th>시각</th><th>관리자</th><th>동작</th><th>대상</th><th>내용</th><th>IP</th></tr></thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.id}>
                  <td>{fmtDate(a.createdAt)}</td>
                  <td>{a.adminEmail ?? '-'}</td>
                  <td><code>{a.action}</code></td>
                  <td>{a.targetType ? `${a.targetType}:${a.targetId}` : '-'}</td>
                  <td><code className="small">{Object.keys(a.detail ?? {}).length ? JSON.stringify(a.detail) : ''}</code></td>
                  <td>{a.ip ?? '-'}</td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={6} className="muted">없음</td></tr>}
            </tbody>
          </table>
          <Pager page={data.page} size={data.size} total={data.total} onPage={(p) => nav({ page: String(p) })} />
        </>
      )}
    </Page>
  );
}
