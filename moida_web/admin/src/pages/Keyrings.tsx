import { useState } from 'react';
import { api, can, type Admin } from '../api';
import { Badge, ErrorText, Loading, Page, Pager, fmtDate, go, useAction, useLoad, type Route } from '../lib';

interface KeyringRow {
  id: string;
  serial: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  status: string;
  fwVersion: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export function KeyringsPage({ route }: { route: Route }) {
  const q = route.query.get('q') ?? '';
  const status = route.query.get('status') ?? '';
  const page = Number(route.query.get('page')) || 1;
  const [input, setInput] = useState(q);
  const { data, error, loading } = useLoad(
    () => api<{ total: number; page: number; size: number; items: KeyringRow[] }>(`/keyrings?${new URLSearchParams({ q, status, page: String(page) })}`),
    [q, status, page],
  );
  const nav = (p: Record<string, string>) => go(`/keyrings?${new URLSearchParams({ q, status, page: '1', ...p })}`);

  return (
    <Page title="회원(키링)">
      <form className="filters" onSubmit={(e) => { e.preventDefault(); nav({ q: input }); }}>
        <input placeholder="serial, 이름, 이메일, ID" value={input} onChange={(e) => setInput(e.target.value)} />
        <select value={status} onChange={(e) => nav({ status: e.target.value })}>
          <option value="">전체 상태</option>
          <option value="active">정상</option>
          <option value="suspended">정지</option>
        </select>
        <button>검색</button>
      </form>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <>
          <table>
            <thead>
              <tr><th>serial</th><th>이름</th><th>이메일</th><th>상태</th><th>펌웨어</th><th>등록</th><th>최근 접속</th></tr>
            </thead>
            <tbody>
              {data.items.map((k) => (
                <tr key={k.id} className="clickable" onClick={() => go(`/keyrings/${k.id}`)}>
                  <td><code>{k.serial}</code></td>
                  <td>{k.name}</td>
                  <td>{k.email ?? '-'} {k.email && !k.emailVerified && <span className="muted small">(미인증)</span>}</td>
                  <td><Badge value={k.status} /></td>
                  <td>{k.fwVersion ?? '-'}</td>
                  <td>{fmtDate(k.createdAt)}</td>
                  <td>{fmtDate(k.lastSeenAt)}</td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={7} className="muted">결과 없음</td></tr>}
            </tbody>
          </table>
          <Pager page={data.page} size={data.size} total={data.total} onPage={(p) => nav({ page: String(p) })} />
        </>
      )}
    </Page>
  );
}

interface KeyringDetail {
  keyring: KeyringRow & { hwModel: string | null; displayType: string | null; marketingOptIn: boolean };
  sessions: { id: string; phoneId: string; platform: string; appVersion: string | null; hasPush: boolean; pushUpdatedAt: string | null; createdAt: string; lastUsedAt: string | null; revokedAt: string | null; revokeReason: string | null }[];
  installed: { id: string; functionId: string; functionVersion: number; settings: unknown; enabled: boolean; slot: number; updatedAt: string }[];
  agreements: { id: string; kind: string; version: string; agreed: boolean; agreedAt: string }[];
  inquiries: { id: number; category: string; title: string; status: string; createdAt: string }[];
}

export function KeyringDetailPage({ id, admin }: { id: string; admin: Admin }) {
  const { data, error, loading, reload } = useLoad(() => api<KeyringDetail>(`/keyrings/${id}`), [id]);
  const [email, setEmail] = useState<string | null>(null);
  const act = useAction();
  const k = data?.keyring;

  const revealEmail = () => act.run(async () => setEmail((await api<{ email: string | null }>(`/keyrings/${id}/email`)).email ?? '-'));
  const suspend = () => {
    const reason = prompt('정지 사유 (감사 로그에 남습니다)');
    if (reason) void act.run(async () => { await api(`/keyrings/${id}/suspend`, { body: { reason } }); reload(); });
  };
  const unsuspend = () => act.run(async () => { await api(`/keyrings/${id}/unsuspend`, { method: 'POST' }); reload(); });
  const revoke = () => confirm('이 키링의 폰 연결(세션)을 끊을까요? 사용자는 키링을 다시 등록해야 합니다.') &&
    act.run(async () => { await api(`/keyrings/${id}/revoke-sessions`, { method: 'POST' }); reload(); });
  const remove = () => confirm('이 키링의 설치 기능·이메일을 비우고 연결을 끊을까요? 되돌릴 수 없습니다.\n(약관 동의 기록과 문의는 보관을 위해 남습니다)') &&
    act.run(async () => { await api(`/keyrings/${id}`, { method: 'DELETE' }); reload(); });

  return (
    <Page
      title={k ? `${k.name} (${k.serial})` : '키링'}
      actions={can.operate(admin) && k && (
        <>
          {k.status === 'active' ? <button onClick={suspend}>정지</button> : <button onClick={unsuspend}>정지 해제</button>}
          <button onClick={revoke}>세션 끊기</button>
          <button className="danger" onClick={remove}>데이터 비우기</button>
        </>
      )}
    >
      <a href="#/keyrings" className="back">← 목록</a>
      <Loading error={error} loading={loading && !data} />
      <ErrorText error={act.error} />
      {data && k && (
        <>
          <dl className="kv card">
            <dt>ID</dt><dd><code>{k.id}</code></dd>
            <dt>상태</dt><dd><Badge value={k.status} /></dd>
            <dt>이메일</dt>
            <dd>
              {email ?? k.email ?? '-'} {k.emailVerified ? '(인증됨)' : '(미인증)'}{' '}
              {email === null && k.email && <button className="link" onClick={revealEmail}>전체 보기 (기록됨)</button>}
            </dd>
            <dt>광고성 수신</dt><dd>{k.marketingOptIn ? '동의' : '미동의'}</dd>
            <dt>하드웨어</dt><dd>{k.hwModel ?? '-'} · 펌웨어 {k.fwVersion ?? '-'} · {k.displayType ?? '-'}</dd>
            <dt>등록 / 최근 접속</dt><dd>{fmtDate(k.createdAt)} / {fmtDate(k.lastSeenAt)}</dd>
          </dl>

          <h2>연결된 폰 (최근 10건)</h2>
          <table>
            <thead><tr><th>폰 ID</th><th>플랫폼</th><th>앱 버전</th><th>푸시</th><th>연결</th><th>최근 사용</th><th>상태</th></tr></thead>
            <tbody>
              {data.sessions.map((s) => (
                <tr key={s.id}>
                  <td><code>{s.phoneId.slice(0, 8)}</code></td>
                  <td>{s.platform}</td>
                  <td>{s.appVersion ?? '-'}</td>
                  <td title={s.pushUpdatedAt ? `갱신 ${fmtDate(s.pushUpdatedAt)}` : undefined}>{s.hasPush ? '받음' : '없음'}</td>
                  <td>{fmtDate(s.createdAt)}</td>
                  <td>{fmtDate(s.lastUsedAt)}</td>
                  <td>{s.revokedAt ? `끊김 (${s.revokeReason ?? '-'}, ${fmtDate(s.revokedAt)})` : <strong>연결 중</strong>}</td>
                </tr>
              ))}
              {data.sessions.length === 0 && <tr><td colSpan={7} className="muted">없음</td></tr>}
            </tbody>
          </table>

          <h2>설치한 기능</h2>
          <table>
            <thead><tr><th>슬롯</th><th>기능</th><th>버전</th><th>켜짐</th><th>설정</th><th>수정</th></tr></thead>
            <tbody>
              {data.installed.map((f) => (
                <tr key={f.id}>
                  <td>{f.slot}</td>
                  <td>{f.functionId}</td>
                  <td>{f.functionVersion}</td>
                  <td>{f.enabled ? '예' : '아니오'}</td>
                  <td><code className="small">{JSON.stringify(f.settings)}</code></td>
                  <td>{fmtDate(f.updatedAt)}</td>
                </tr>
              ))}
              {data.installed.length === 0 && <tr><td colSpan={6} className="muted">없음</td></tr>}
            </tbody>
          </table>

          <h2>문의</h2>
          <ul className="plain">
            {data.inquiries.map((i) => (
              <li key={i.id}><a href={`#/inquiries/${i.id}`}>#{i.id} {i.title}</a> <Badge value={i.category} /> <Badge value={i.status} /> <span className="muted small">{fmtDate(i.createdAt)}</span></li>
            ))}
            {data.inquiries.length === 0 && <li className="muted">없음</li>}
          </ul>

          <h2>약관 동의</h2>
          <ul className="plain">
            {data.agreements.map((a) => (
              <li key={a.id}>{a.kind} v{a.version} · {a.agreed ? '동의' : '거부'} · <span className="muted small">{fmtDate(a.agreedAt)}</span></li>
            ))}
            {data.agreements.length === 0 && <li className="muted">없음</li>}
          </ul>
        </>
      )}
    </Page>
  );
}
