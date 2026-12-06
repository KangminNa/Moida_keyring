import { api } from '../api';
import { Loading, Page, useLoad } from '../lib';

interface Dashboard {
  keyrings: { total: number; new7d: number; active7d: number; suspended: number };
  phones: { total: number };
  inquiries: { open: number };
  mail: { failed24h: number };
  adapters: { cache: { hits: number; misses: number; coalesced: number; staleServed: number } };
  infra: { kv: { backend: 'redis' | 'memory'; healthy: boolean } };
  secrets: { name: string; label: string; isSet: boolean }[];
}

export function DashboardPage() {
  const { data: d, error, loading, reload } = useLoad(() => api<Dashboard>('/dashboard'), []);
  const c = d?.adapters.cache;
  const hitRate = c && c.hits + c.misses > 0 ? Math.round((c.hits / (c.hits + c.misses)) * 100) : null;

  return (
    <Page title="대시보드" actions={<button onClick={reload}>새로고침</button>}>
      <Loading error={error} loading={loading && !d} />
      {d && (
        <>
          <div className="stats">
            <Stat label="등록 키링" value={d.keyrings.total} sub={`최근 7일 신규 ${d.keyrings.new7d}`} />
            <Stat label="활성 키링 (7일)" value={d.keyrings.active7d} sub={`정지 ${d.keyrings.suspended}`} />
            <Stat label="폰" value={d.phones.total} />
            <Stat label="처리할 문의" value={d.inquiries.open} href="#/inquiries?status=open" warn={d.inquiries.open > 0} />
            <Stat label="메일 실패 (24시간)" value={d.mail.failed24h} href="#/settings/mail" warn={d.mail.failed24h > 0} />
            <Stat
              label="캐시 저장소"
              value={d.infra.kv.backend === 'redis' ? 'Redis' : '메모리'}
              sub={d.infra.kv.backend === 'redis' ? (d.infra.kv.healthy ? '정상' : '연결 안 됨 — 잠시 메모리로 대신하는 중') : '서버 한 대·재시작하면 초기화 (개발용)'}
              warn={!d.infra.kv.healthy}
            />
            <Stat
              label="어댑터 캐시 적중률"
              value={hitRate === null ? '-' : `${hitRate}%`}
              sub={c ? `적중 ${c.hits} · 호출 ${c.misses} · 합침 ${c.coalesced} · 장애 대체 ${c.staleServed}` : ''}
            />
          </div>
          <h2>API 키 상태</h2>
          <ul className="checklist">
            {d.secrets.map((s) => (
              <li key={s.name} className={s.isSet ? 'ok' : 'missing'}>
                {s.isSet ? '설정됨' : '없음'} · {s.label} <code>{s.name}</code>
              </li>
            ))}
          </ul>
          <p className="muted small">캐시 수치는 서버가 켜진 뒤부터 센 값입니다. <a href="#/settings/secrets">API 키 관리 →</a></p>
        </>
      )}
    </Page>
  );
}

function Stat({ label, value, sub, href, warn }: { label: string; value: number | string; sub?: string; href?: string; warn?: boolean }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <strong className={warn ? 'warn' : ''}>{value}</strong>
      {sub && <span className="muted small">{sub}</span>}
    </>
  );
  return href ? <a className="stat card" href={href}>{body}</a> : <div className="stat card">{body}</div>;
}
