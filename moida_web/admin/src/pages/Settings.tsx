import { useEffect, useState } from 'react';
import { api, can, type Admin } from '../api';
import { Badge, ErrorText, Loading, Page, fmtDate, useAction, useLoad } from '../lib';

// 서버 CONFIG_DEFS의 모든 설정 키를 여기서 바꿀 수 있다.
// 전용 화면이 있는 것(API 키·메일·어댑터·원격 설정·메일 문구) 외에는 필드 설명으로 폼을 자동으로 만든다.

const TABS = [
  { id: 'secrets', label: 'API 키' },
  { id: 'mail', label: '메일' },
  { id: 'templates', label: '메일 문구' },
  { id: 'auth', label: '인증·보안', keys: ['auth.app', 'auth.emailCode', 'auth.admin'] },
  { id: 'terms', label: '약관·문의', keys: ['terms', 'inquiry'] },
  { id: 'adapters', label: '어댑터' },
  { id: 'remote', label: '앱 원격 설정' },
  { id: 'push', label: '푸시', keys: ['push'] },
  { id: 'limits', label: '한도·보관', keys: ['limits', 'retention'] },
];

interface ConfigItem<T = unknown> {
  key: string;
  label: string;
  group: string;
  isPublic: boolean;
  fields: Record<string, string>;
  value: T;
  updatedAt: string | null;
}

function useConfigs() {
  return useLoad(() => api<{ items: ConfigItem[] }>('/settings/configs'), []);
}

/** 설정 하나 편집·저장 */
function useConfigDraft<T>(item: ConfigItem<T> | undefined, onSaved: () => void) {
  const [draft, setDraft] = useState<T | null>(null);
  useEffect(() => setDraft(item ? structuredClone(item.value) : null), [item]);
  const act = useAction();
  const [saved, setSaved] = useState(false);
  const save = () =>
    act.run(async () => {
      await api(`/settings/configs/${item!.key}`, { method: 'PUT', body: draft });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      onSaved();
    });
  const dirty = item && draft !== null && JSON.stringify(draft) !== JSON.stringify(item.value);
  return { draft, setDraft, save, act, saved, dirty };
}

export function SettingsPage({ admin, tab = 'secrets' }: { admin: Admin; tab?: string }) {
  const configs = useConfigs();
  const t = TABS.find((x) => x.id === tab) ?? TABS[0];
  const item = <T,>(key: string) => configs.data?.items.find((i) => i.key === key) as ConfigItem<T> | undefined;
  const editable = can.operate(admin);

  return (
    <Page title="환경설정">
      <nav className="tabs">
        {TABS.map((x) => (
          <a key={x.id} href={`#/settings/${x.id}`} className={t.id === x.id ? 'on' : ''}>{x.label}</a>
        ))}
      </nav>
      <p className="muted small">저장하면 서버 재시작 없이 30초 안에 반영됩니다. 모든 변경은 감사 로그에 남습니다.{editable ? '' : ' (조회 권한: 바꿀 수 없음)'}</p>
      {t.id === 'secrets' && <SecretsTab admin={admin} />}
      {t.id !== 'secrets' && <Loading error={configs.error} loading={configs.loading && !configs.data} />}
      {configs.data && (
        <>
          {t.id === 'mail' && <MailTab admin={admin} item={item<Smtp>('mail.smtp')} onSaved={configs.reload} />}
          {t.id === 'templates' && <TemplatesTab editable={editable} item={item<Templates>('mail.templates')} onSaved={configs.reload} />}
          {t.id === 'adapters' && <AdaptersTab editable={editable} item={item<AdapterSettings>('adapters')} onSaved={configs.reload} />}
          {t.id === 'remote' && <RemoteTab editable={editable} item={item<Remote>('app.remote')} onSaved={configs.reload} />}
          {t.keys?.map((k) => <GenericConfig key={k} editable={editable} item={item<Record<string, unknown>>(k)} onSaved={configs.reload} />)}
          {t.id === 'limits' && <CleanupPanel admin={admin} />}
          {t.id === 'push' && <PushTestPanel admin={admin} />}
        </>
      )}
    </Page>
  );
}

function SaveBar({ editable, busy, dirty, saved, onSave, error, updatedAt }: {
  editable: boolean; busy: boolean; dirty?: boolean | null; saved: boolean; onSave: () => void; error: string | null; updatedAt?: string | null;
}) {
  return (
    <>
      <div className="row savebar">
        {editable && <button className="primary" disabled={busy || !dirty} onClick={onSave}>{busy ? '저장 중…' : '저장'}</button>}
        {saved && <span className="small ok">저장했습니다</span>}
        <span className="muted small">마지막 저장: {fmtDate(updatedAt)}</span>
      </div>
      <ErrorText error={error} />
    </>
  );
}

// ---------------------------------------------------------------- 범용 편집기

/** 값 모양을 보고 폼을 만든다: 숫자·문자·참거짓은 입력칸, 목록·객체는 JSON */
function GenericConfig({ item, editable, onSaved }: { item?: ConfigItem<Record<string, unknown>>; editable: boolean; onSaved: () => void }) {
  const { draft, setDraft, save, act, saved, dirty } = useConfigDraft(item, onSaved);
  const [jsonText, setJsonText] = useState<Record<string, string>>({});
  const [jsonErr, setJsonErr] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!item) return;
    const t: Record<string, string> = {};
    for (const [k, v] of Object.entries(item.value)) if (v !== null && typeof v === 'object') t[k] = JSON.stringify(v, null, 2);
    setJsonText(t);
    setJsonErr({});
  }, [item]);
  if (!item || !draft) return null;

  const set = (k: string, v: unknown) => setDraft({ ...draft, [k]: v });
  const onJson = (k: string, text: string) => {
    setJsonText({ ...jsonText, [k]: text });
    try {
      set(k, JSON.parse(text));
      setJsonErr((errs) => {
        const next = { ...errs };
        delete next[k];
        return next;
      });
    } catch {
      setJsonErr({ ...jsonErr, [k]: 'JSON 형식이 아닙니다' });
    }
  };

  return (
    <div className="card form">
      <h3>{item.label} <code className="small muted">{item.key}</code> {item.isPublic && <span className="badge">앱에 공개</span>}</h3>
      {Object.entries(draft).map(([k, v]) => {
        const label = item.fields[k] ?? k;
        if (typeof v === 'boolean') {
          return (
            <label key={k} className="check">
              <input type="checkbox" checked={v} onChange={(e) => set(k, e.target.checked)} disabled={!editable} /> {label}
            </label>
          );
        }
        if (typeof v === 'number') {
          return <label key={k}>{label}<input type="number" value={v} onChange={(e) => set(k, Number(e.target.value))} disabled={!editable} /></label>;
        }
        if (typeof v === 'string') {
          return <label key={k}>{label}<input value={v} onChange={(e) => set(k, e.target.value)} disabled={!editable} /></label>;
        }
        return (
          <label key={k}>
            {label} <span className="muted small">(JSON)</span>
            <textarea className="mono" rows={Math.min(12, (jsonText[k] ?? '').split('\n').length + 1)} value={jsonText[k] ?? ''} onChange={(e) => onJson(k, e.target.value)} disabled={!editable} />
            {jsonErr[k] && <span className="error small">{jsonErr[k]}</span>}
          </label>
        );
      })}
      <SaveBar editable={editable} busy={act.busy} dirty={dirty && Object.keys(jsonErr).length === 0} saved={saved} onSave={save} error={act.error} updatedAt={item.updatedAt} />
    </div>
  );
}

// ---------------------------------------------------------------- API 키

interface SecretInfo {
  name: string;
  label: string;
  help: string;
  isSet: boolean;
  last4: string | null;
  updatedAt: string | null;
}

function SecretsTab({ admin }: { admin: Admin }) {
  const { data, error, loading, reload } = useLoad(() => api<{ items: SecretInfo[] }>('/settings/secrets'), []);
  return (
    <>
      <p className="muted">값은 서버에 암호화되어 저장되고 다시 보여 주지 않습니다(끝 4자리만). {can.own(admin) ? '' : '변경은 소유자(owner)만 할 수 있습니다.'}</p>
      <Loading error={error} loading={loading && !data} />
      {data?.items.map((s) => <SecretRow key={s.name} s={s} editable={can.own(admin)} canTest={can.operate(admin)} onSaved={reload} />)}
    </>
  );
}

function SecretRow({ s, editable, canTest, onSaved }: { s: SecretInfo; editable: boolean; canTest: boolean; onSaved: () => void }) {
  const [value, setValue] = useState('');
  const act = useAction();
  const test = useAction();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  /** 입력칸에 값이 있으면 저장 전 그 값을, 없으면 저장된 값을 시험 */
  const runTest = () =>
    test.run(async () => {
      setResult(null);
      setResult(await api<{ ok: boolean; message: string }>(`/settings/secrets/${s.name}/test`, { body: value.trim() ? { value } : {} }));
    });
  const save = () => act.run(async () => { await api(`/settings/secrets/${s.name}`, { method: 'PUT', body: { value } }); setValue(''); onSaved(); });
  const remove = () => confirm(`${s.label}을(를) 삭제할까요? 이 키를 쓰는 기능이 멈춥니다.`) &&
    act.run(async () => { await api(`/settings/secrets/${s.name}`, { method: 'DELETE' }); onSaved(); });
  return (
    <div className="card secret">
      <div>
        <strong>{s.label}</strong> <code className="small">{s.name}</code>
        <p className="muted small">{s.help}</p>
        <p className="small">{s.isSet ? <>설정됨 <code>••••{s.last4}</code> · {fmtDate(s.updatedAt)}</> : <span className="warn">설정 안 됨</span>}</p>
      </div>
      {editable && (
        <div className="row">
          <input type="password" autoComplete="off" placeholder={s.isSet ? '새 값으로 교체' : '값 입력'} value={value} onChange={(e) => setValue(e.target.value)} />
          <button className="primary" disabled={!value.trim() || act.busy} onClick={save}>저장</button>
          {s.isSet && <button className="danger" disabled={act.busy} onClick={remove}>삭제</button>}
        </div>
      )}
      {canTest && (s.isSet || value.trim()) && (
        <div className="row">
          <button disabled={test.busy} onClick={runTest}>{test.busy ? '확인 중…' : value.trim() ? '입력한 값으로 연결 테스트' : '연결 테스트'}</button>
          {result && <span className={`small ${result.ok ? 'ok' : 'error'}`}>{result.ok ? '✓ ' : '✕ '}{result.message}</span>}
        </div>
      )}
      <ErrorText error={act.error ?? test.error} />
    </div>
  );
}

// ---------------------------------------------------------------- 메일 (SMTP)

interface Smtp {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
  supportInbox: string;
  retries: number;
}

function MailTab({ admin, item, onSaved }: { admin: Admin; item?: ConfigItem<Smtp>; onSaved: () => void }) {
  const editable = can.operate(admin);
  const { draft, setDraft, save, act, saved, dirty } = useConfigDraft(item, onSaved);
  const [to, setTo] = useState(admin.email);
  const test = useAction();
  const [testResult, setTestResult] = useState<string | null>(null);
  const logs = useLoad(() => api<{ items: { id: string; to: string; template: string; subject: string; status: string; error: string | null; attempts: number; createdAt: string }[] }>('/mail/logs?size=30'), []);
  const set = <K extends keyof Smtp>(k: K, v: Smtp[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  const sendTest = () =>
    test.run(async () => {
      const r = await api<{ ok: boolean; error?: string }>('/settings/mail/test', { body: { to } });
      setTestResult(r.ok ? `보냈습니다 → ${to}` : `실패: ${r.error}`);
      logs.reload();
    });

  return (
    <>
      {draft && item && (
        <div className="card form">
          <h3>SMTP 서버</h3>
          <div className="grid2">
            <label>호스트<input value={draft.host} onChange={(e) => set('host', e.target.value)} placeholder="mail.example.com" disabled={!editable} /></label>
            <label>포트<input type="number" value={draft.port} onChange={(e) => set('port', Number(e.target.value))} disabled={!editable} /></label>
            <label>계정(아이디)<input value={draft.user} onChange={(e) => set('user', e.target.value)} disabled={!editable} /></label>
            <label className="check">
              <input type="checkbox" checked={draft.secure} onChange={(e) => set('secure', e.target.checked)} disabled={!editable} />
              TLS로 바로 연결 (보통 465 포트). 끄면 STARTTLS(587)
            </label>
            <label>보내는 주소<input value={draft.from} onChange={(e) => set('from', e.target.value)} placeholder='MOIDA KEY <no-reply@example.com>' disabled={!editable} /></label>
            <label>운영 메일함 (문의 받을 곳)<input value={draft.supportInbox} onChange={(e) => set('supportInbox', e.target.value)} placeholder="support@example.com" disabled={!editable} /></label>
            <label>실패 시 재시도 횟수<input type="number" min={1} max={10} value={draft.retries} onChange={(e) => set('retries', Number(e.target.value))} disabled={!editable} /></label>
          </div>
          <p className="muted small">비밀번호는 <a href="#/settings/secrets">API 키 탭</a>의 <code>SMTP_PASS</code>. 메일 제목·본문은 <a href="#/settings/templates">메일 문구 탭</a>.</p>
          <SaveBar editable={editable} busy={act.busy} dirty={dirty} saved={saved} onSave={save} error={act.error} updatedAt={item.updatedAt} />
        </div>
      )}

      {editable && (
        <div className="card form">
          <h3>테스트 메일</h3>
          <div className="row">
            <input type="email" value={to} onChange={(e) => setTo(e.target.value)} />
            <button disabled={test.busy} onClick={sendTest}>{test.busy ? '보내는 중…' : '보내기'}</button>
          </div>
          {testResult && <p className="small">{testResult}</p>}
          <ErrorText error={test.error} />
          <p className="muted small">서버가 <code>MAIL_TRANSPORT=console</code>이면 실제로 보내지 않고 서버 로그에 출력합니다.</p>
        </div>
      )}

      <h2>최근 발송 기록</h2>
      <Loading error={logs.error} loading={logs.loading && !logs.data} />
      {logs.data && (
        <table>
          <thead><tr><th>시각</th><th>받는 사람</th><th>종류</th><th>제목</th><th>결과</th></tr></thead>
          <tbody>
            {logs.data.items.map((m) => (
              <tr key={m.id}>
                <td>{fmtDate(m.createdAt)}</td>
                <td>{m.to}</td>
                <td>{m.template}</td>
                <td>{m.subject}</td>
                <td><Badge value={m.status} /> {m.attempts > 1 && <span className="muted small">({m.attempts}회)</span>} {m.error && <span className="error small">{m.error}</span>}</td>
              </tr>
            ))}
            {logs.data.items.length === 0 && <tr><td colSpan={5} className="muted">없음</td></tr>}
          </tbody>
        </table>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 메일 문구

type Templates = Record<string, { subject: string; text: string }>;

function TemplatesTab({ item, editable, onSaved }: { item?: ConfigItem<Templates>; editable: boolean; onSaved: () => void }) {
  const { draft, setDraft, save, act, saved, dirty } = useConfigDraft(item, onSaved);
  if (!item || !draft) return null;
  const set = (name: string, part: 'subject' | 'text', v: string) => setDraft({ ...draft, [name]: { ...draft[name], [part]: v } });
  return (
    <>
      <p className="muted">{'{{이름}}'} 자리는 보낼 때 실제 값으로 바뀝니다. 각 메일에서 쓸 수 있는 이름은 제목 옆에 적혀 있습니다.</p>
      {Object.keys(draft).map((name) => {
        const [title, vars] = (item.fields[name] ?? name).split(' — ');
        return (
          <div key={name} className="card form">
            <h3>{title} <code className="small muted">{name}</code></h3>
            {vars && <p className="muted small">쓸 수 있는 값: <code>{vars}</code></p>}
            <label>제목<input value={draft[name].subject} onChange={(e) => set(name, 'subject', e.target.value)} disabled={!editable} /></label>
            <label>본문<textarea rows={8} value={draft[name].text} onChange={(e) => set(name, 'text', e.target.value)} disabled={!editable} /></label>
          </div>
        );
      })}
      <SaveBar editable={editable} busy={act.busy} dirty={dirty} saved={saved} onSave={save} error={act.error} updatedAt={item.updatedAt} />
    </>
  );
}

// ---------------------------------------------------------------- 어댑터

type AdapterSettings = Record<string, { enabled: boolean; source: 'live' | 'mock'; ttlOverride: number | null }>;

function AdaptersTab({ item, editable, onSaved }: { item?: ConfigItem<AdapterSettings>; editable: boolean; onSaved: () => void }) {
  const { draft, setDraft, save, act, saved, dirty } = useConfigDraft(item, onSaved);
  const health = useLoad(() => api<{ items: string[] }>('/adapters'), []);
  const names = health.data?.items ?? [];
  const get = (n: string) => draft?.[n] ?? { enabled: true, source: 'live' as const, ttlOverride: null };
  const set = (n: string, patch: Partial<AdapterSettings[string]>) => setDraft((d) => ({ ...(d ?? {}), [n]: { ...get(n), ...patch } }));
  if (!item || !draft) return null;

  return (
    <>
      <p className="muted">서버에 있는 어댑터 목록입니다. 끄면 앱이 그 기능을 호출할 때 <code>ADAPTER_DISABLED</code>를 받습니다. 갱신 주기를 비우면 어댑터가 정한 값을 씁니다.</p>
      <Loading error={health.error} loading={health.loading && !health.data} />
      <table>
        <thead><tr><th>어댑터</th><th>켜기</th><th>출처</th><th>갱신 주기 덮어쓰기(초)</th></tr></thead>
        <tbody>
          {names.map((n) => (
            <tr key={n}>
              <td><code>{n}</code></td>
              <td><input type="checkbox" checked={get(n).enabled} onChange={(e) => set(n, { enabled: e.target.checked })} disabled={!editable} /></td>
              <td>
                <select value={get(n).source} onChange={(e) => set(n, { source: e.target.value as 'live' | 'mock' })} disabled={!editable}>
                  <option value="live">실제 API</option>
                  <option value="mock">가짜 데이터</option>
                </select>
              </td>
              <td>
                <input type="number" min={1} value={get(n).ttlOverride ?? ''} onChange={(e) => set(n, { ttlOverride: e.target.value ? Number(e.target.value) : null })} disabled={!editable} />
              </td>
            </tr>
          ))}
          {names.length === 0 && <tr><td colSpan={4} className="muted">어댑터 없음</td></tr>}
        </tbody>
      </table>
      <p className="muted small">"출처"는 실제 버스·지하철 어댑터가 생기면 가짜 데이터로 전환하는 데 씁니다(지금은 표시만).</p>
      <SaveBar editable={editable} busy={act.busy} dirty={dirty} saved={saved} onSave={save} error={act.error} updatedAt={item.updatedAt} />
    </>
  );
}

// ---------------------------------------------------------------- 앱 원격 설정

interface Remote {
  minAppVersion: string;
  notice: { text: string; level: 'info' | 'warn' } | null;
  maintenance: { on: boolean; message: string };
  features: Record<string, boolean>;
}

function RemoteTab({ item, editable, onSaved }: { item?: ConfigItem<Remote>; editable: boolean; onSaved: () => void }) {
  const { draft, setDraft, save, act, saved, dirty } = useConfigDraft(item, onSaved);
  const [featuresText, setFeaturesText] = useState('');
  const [featuresError, setFeaturesError] = useState<string | null>(null);
  useEffect(() => setFeaturesText(item ? JSON.stringify(item.value.features, null, 2) : ''), [item]);
  if (!item || !draft) return null;
  const set = <K extends keyof Remote>(k: K, v: Remote[K]) => setDraft({ ...draft, [k]: v });

  const onFeatures = (text: string) => {
    setFeaturesText(text);
    try {
      const v = JSON.parse(text || '{}');
      if (typeof v !== 'object' || Array.isArray(v) || Object.values(v).some((x) => typeof x !== 'boolean')) throw new Error();
      setFeaturesError(null);
      set('features', v);
    } catch {
      setFeaturesError('{"기능이름": true} 형태의 JSON이어야 합니다.');
    }
  };

  return (
    <div className="card form">
      <p className="muted small">앱이 시작할 때 <code>GET /config</code>로 받는 값입니다(누구나 볼 수 있는 값만 넣으세요). 약관 버전은 [약관·문의] 탭.</p>
      <label>최소 앱 버전 (이보다 낮으면 업데이트 요구)<input value={draft.minAppVersion} onChange={(e) => set('minAppVersion', e.target.value)} disabled={!editable} /></label>
      <fieldset>
        <legend>공지 배너</legend>
        <label>
          내용 (비우면 공지 없음)
          <input value={draft.notice?.text ?? ''} onChange={(e) => set('notice', e.target.value ? { text: e.target.value, level: draft.notice?.level ?? 'info' } : null)} disabled={!editable} />
        </label>
        {draft.notice && (
          <select value={draft.notice.level} onChange={(e) => set('notice', { ...draft.notice!, level: e.target.value as 'info' | 'warn' })} disabled={!editable}>
            <option value="info">안내</option>
            <option value="warn">주의</option>
          </select>
        )}
      </fieldset>
      <fieldset>
        <legend>점검 모드</legend>
        <label className="check">
          <input type="checkbox" checked={draft.maintenance.on} onChange={(e) => set('maintenance', { ...draft.maintenance, on: e.target.checked })} disabled={!editable} />
          점검 중 (앱이 안내 화면만 보여 줌)
        </label>
        <label>안내 문구<input value={draft.maintenance.message} onChange={(e) => set('maintenance', { ...draft.maintenance, message: e.target.value })} disabled={!editable} /></label>
      </fieldset>
      <label>
        기능 플래그 (JSON)
        <textarea rows={6} className="mono" value={featuresText} onChange={(e) => onFeatures(e.target.value)} disabled={!editable} />
      </label>
      <ErrorText error={featuresError} />
      <SaveBar editable={editable} busy={act.busy} dirty={dirty && !featuresError} saved={saved} onSave={save} error={act.error} updatedAt={item.updatedAt} />
    </div>
  );
}

// ---------------------------------------------------------------- 정리 작업

interface CleanupResult {
  at: string;
  trigger: 'schedule' | 'admin';
  durationMs: number;
  counts: Record<string, number>;
  error?: string;
}

const COUNT_LABEL: Record<string, string> = {
  phones: '오래 안 쓴 폰',
  endedSessions: '끝난 로그인 세션',
  inactiveKeyringsReset: '오래 안 쓴 키링 (데이터 비움)',
  emailCodes: '이메일 인증 코드',
  adminSessions: '관리자 세션',
  inquiries: '처리 끝난 문의',
  emailLogs: '메일 발송 기록',
  auditLogs: '감사 로그',
  notices: '내린 알림',
};

// ---------------------------------------------------------------- 푸시 테스트

interface PushResult {
  total?: number;
  sent?: number;
  failed?: number;
  invalidRemoved?: number;
  error?: string;
  samples?: string[];
}

export function pushSummary(r: PushResult): string {
  if (r.error) return r.error;
  return `대상 ${r.total ?? 0} · 성공 ${r.sent ?? 0} · 실패 ${r.failed ?? 0}${r.invalidRemoved ? ` · 무효 토큰 정리 ${r.invalidRemoved}` : ''}${r.samples?.length ? ` (${r.samples.join(' / ')})` : ''}`;
}

function PushTestPanel({ admin }: { admin: Admin }) {
  const [keyringId, setKeyringId] = useState('');
  const [title, setTitle] = useState('MOIDA KEY 테스트');
  const [text, setText] = useState('푸시 알림이 잘 도착했습니다.');
  const [result, setResult] = useState<PushResult | null>(null);
  const act = useAction();
  const send = () =>
    act.run(async () => {
      setResult(null);
      setResult(await api<PushResult>('/push/test', { body: { keyringId: keyringId.trim(), title, body: text } }));
    });
  return (
    <div className="card form">
      <h3>테스트 푸시</h3>
      <p className="muted small">
        준비: ① Firebase 프로젝트에 앱 등록(Android 패키지 이름·iOS 번들 ID) ② [API 키] 탭에 서비스 계정 키(JSON) 저장 후 연결 테스트 ③ 앱에서 알림 권한 허용.
        테스트 푸시는 위 "푸시 보내기"가 꺼져 있어도, 금지 시간이어도 보냅니다.
      </p>
      <label>키링 ID (회원 상세에서 복사)<input className="mono" value={keyringId} onChange={(e) => setKeyringId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" /></label>
      <div className="grid2">
        <label>제목<input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>내용<input value={text} maxLength={300} onChange={(e) => setText(e.target.value)} /></label>
      </div>
      {can.operate(admin) && <button disabled={act.busy || !keyringId.trim()} onClick={send}>{act.busy ? '보내는 중…' : '보내기'}</button>}
      {result && <p className={`small ${!result.error && result.sent ? 'ok' : 'error'}`}>{pushSummary(result)}</p>}
      <ErrorText error={act.error} />
    </div>
  );
}

function CleanupPanel({ admin }: { admin: Admin }) {
  const { data, error, loading, reload } = useLoad(() => api<{ last: CleanupResult | null; retention: { cleanupEnabled: boolean; cleanupHourKst: number } }>('/jobs/cleanup'), []);
  const act = useAction();
  const run = () =>
    confirm('보관 기간이 지난 데이터를 지금 정리할까요? 되돌릴 수 없습니다.') &&
    act.run(async () => {
      await api('/jobs/cleanup/run', { method: 'POST' });
      reload();
    });
  const last = data?.last;
  return (
    <div className="card form">
      <h3>정리 작업</h3>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <p className="small">
          {data.retention.cleanupEnabled ? `매일 ${data.retention.cleanupHourKst}시(한국 시간)에 자동 실행` : '자동 실행 꺼짐'} · 위 "보관 기간"의 기준대로 지웁니다.
          키링은 지우지 않고 설치 기능·이메일만 비웁니다(약관 동의 기록·문의 보관).
        </p>
      )}
      {last ? (
        <div className="small">
          <p>마지막 실행: {fmtDate(last.at)} ({last.trigger === 'admin' ? '관리자' : '자동'}, {last.durationMs}ms){last.error && <span className="error"> 실패: {last.error}</span>}</p>
          {!last.error && (
            <ul className="plain">
              {Object.entries(last.counts).map(([k, v]) => <li key={k}>{COUNT_LABEL[k] ?? k}: {v}</li>)}
            </ul>
          )}
        </div>
      ) : (
        data && <p className="muted small">아직 실행한 적이 없습니다.</p>
      )}
      {can.own(admin) && <button disabled={act.busy} onClick={run}>{act.busy ? '정리 중…' : '지금 실행'}</button>}
      <ErrorText error={act.error} />
    </div>
  );
}
