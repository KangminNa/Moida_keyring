import { useState, type FormEvent } from 'react';
import { api, can, type Admin } from '../api';
import { Badge, ErrorText, Loading, Page, fmtDate, useAction, useLoad } from '../lib';
import { pushSummary } from './Settings';

interface Notice {
  id: number;
  title: string;
  body: string;
  level: 'info' | 'important';
  target: { type: 'all' } | { type: 'keyrings'; ids: string[] };
  showOnKeyring: boolean;
  keyringText: string | null;
  status: 'draft' | 'published' | 'archived';
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  publishedAt: string | null;
  readCount: number;
  sendPush: boolean;
  isAd: boolean;
  pushResult: { total?: number; sent?: number; failed?: number; invalidRemoved?: number; error?: string; samples?: string[] } | null;
  pushedAt: string | null;
}

const STATUS: Record<Notice['status'], string> = { draft: '작성 중', published: '게시 중', archived: '보관' };

interface Form {
  title: string;
  body: string;
  level: 'info' | 'important';
  targetAll: boolean;
  ids: string;
  showOnKeyring: boolean;
  keyringText: string;
  startsAt: string;   // datetime-local
  endsAt: string;
  sendPush: boolean;
  isAd: boolean;
}

const EMPTY: Form = { title: '', body: '', level: 'info', targetAll: true, ids: '', showOnKeyring: false, keyringText: '', startsAt: '', endsAt: '', sendPush: false, isAd: false };

/** "2026-12-06T09:00" (브라우저 현지 시각) ↔ ISO */
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

const toForm = (n: Notice): Form => ({
  title: n.title,
  body: n.body,
  level: n.level,
  targetAll: n.target.type === 'all',
  ids: n.target.type === 'keyrings' ? n.target.ids.join('\n') : '',
  showOnKeyring: n.showOnKeyring,
  keyringText: n.keyringText ?? '',
  startsAt: toLocalInput(n.startsAt),
  endsAt: toLocalInput(n.endsAt),
  sendPush: n.sendPush,
  isAd: n.isAd,
});

const toBody = (f: Form) => ({
  title: f.title,
  body: f.body,
  level: f.level,
  target: f.targetAll ? { type: 'all' } : { type: 'keyrings', ids: f.ids.split(/[\s,]+/).filter(Boolean) },
  showOnKeyring: f.showOnKeyring,
  keyringText: f.keyringText.trim() || null,
  startsAt: fromLocalInput(f.startsAt),
  endsAt: fromLocalInput(f.endsAt),
  sendPush: f.sendPush,
  isAd: f.isAd,
});

export function NoticesPage({ admin }: { admin: Admin }) {
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useLoad(() => api<{ items: Notice[] }>(`/notices${status ? `?status=${status}` : ''}`), [status]);
  const [editing, setEditing] = useState<{ id: number | null; form: Form } | null>(null);
  const act = useAction();
  const editable = can.operate(admin);

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    void act.run(async () => {
      if (editing.id === null) await api('/notices', { body: toBody(editing.form) });
      else await api(`/notices/${editing.id}`, { method: 'PATCH', body: toBody(editing.form) });
      setEditing(null);
      reload();
    });
  };
  const action = (n: Notice, what: 'publish' | 'archive' | 'delete' | 'push') => {
    const msg = { push: `"${n.title}"을(를) 푸시로 다시 보낼까요? 이미 받은 사람도 또 받습니다.`, publish: `"${n.title}"을(를) 게시할까요? 대상 앱에 바로 보입니다.${n.sendPush && !n.pushedAt ? ' 푸시도 바로 보냅니다.' : ''}`, archive: `"${n.title}"을(를) 내릴까요?`, delete: `"${n.title}"을(를) 삭제할까요?` }[what];
    if (!confirm(msg)) return;
    void act.run(async () => {
      if (what === 'push') {
        const r = await api<NonNullable<Notice['pushResult']>>(`/notices/${n.id}/push`, { method: 'POST' });
        alert(pushSummary(r));
      } else if (what === 'delete') await api(`/notices/${n.id}`, { method: 'DELETE' });
      else await api(`/notices/${n.id}/${what}`, { method: 'POST' });
      reload();
    });
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setEditing((e) => (e ? { ...e, form: { ...e.form, [k]: v } } : e));

  return (
    <Page title="앱 알림" actions={editable && !editing && <button className="primary" onClick={() => setEditing({ id: null, form: EMPTY })}>새 알림</button>}>
      <p className="muted small">앱이 열려 있을 때 받아 갑니다(확인 주기: 환경설정 &gt; 앱 원격 설정). "키링에도 표시"를 켜면 키링 화면에 짧은 문구가 뜹니다. "푸시로도 보내기"를 켜면 게시할 때 앱이 꺼져 있어도 폰에 알림이 갑니다(환경설정 &gt; 푸시).</p>

      {editing && (
        <form className="card form" onSubmit={save}>
          <h3>{editing.id === null ? '새 알림' : `알림 #${editing.id} 고치기`}</h3>
          <label>제목<input value={editing.form.title} maxLength={100} onChange={(e) => set('title', e.target.value)} required /></label>
          <label>내용<textarea rows={6} value={editing.form.body} maxLength={5000} onChange={(e) => set('body', e.target.value)} required /></label>
          <div className="grid2">
            <label>
              중요도
              <select value={editing.form.level} onChange={(e) => set('level', e.target.value as Form['level'])}>
                <option value="info">일반</option>
                <option value="important">중요</option>
              </select>
            </label>
            <label>
              대상
              <select value={editing.form.targetAll ? 'all' : 'keyrings'} onChange={(e) => set('targetAll', e.target.value === 'all')}>
                <option value="all">전체</option>
                <option value="keyrings">특정 키링</option>
              </select>
            </label>
          </div>
          {!editing.form.targetAll && (
            <label>
              키링 ID (줄바꿈·쉼표로 구분, 회원 상세에서 복사)
              <textarea className="mono" rows={3} value={editing.form.ids} onChange={(e) => set('ids', e.target.value)} />
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={editing.form.showOnKeyring} onChange={(e) => set('showOnKeyring', e.target.checked)} />
            키링에도 표시
          </label>
          {editing.form.showOnKeyring && (
            <label>
              키링 문구 (30자까지, 키링 화면이 작아 짧게)
              <input value={editing.form.keyringText} maxLength={30} onChange={(e) => set('keyringText', e.target.value)} required />
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={editing.form.sendPush} onChange={(e) => set('sendPush', e.target.checked)} />
            푸시로도 보내기 (게시할 때 한 번)
          </label>
          <label className="check">
            <input type="checkbox" checked={editing.form.isAd} onChange={(e) => set('isAd', e.target.checked)} />
            광고성 (이벤트·홍보) — 마케팅 수신 동의자에게만, 제목에 "(광고)", 금지 시간에는 푸시 안 함
          </label>
          <div className="grid2">
            <label>게시 시작 (비우면 게시 즉시)<input type="datetime-local" value={editing.form.startsAt} onChange={(e) => set('startsAt', e.target.value)} /></label>
            <label>게시 끝 (비우면 계속)<input type="datetime-local" value={editing.form.endsAt} onChange={(e) => set('endsAt', e.target.value)} /></label>
          </div>
          <ErrorText error={act.error} />
          <div className="row">
            <button className="primary" disabled={act.busy}>저장 (게시는 목록에서)</button>
            <button type="button" onClick={() => setEditing(null)}>취소</button>
          </div>
        </form>
      )}

      <div className="filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">전체</option>
          <option value="draft">작성 중</option>
          <option value="published">게시 중</option>
          <option value="archived">보관</option>
        </select>
      </div>
      <Loading error={error} loading={loading && !data} />
      {!editing && <ErrorText error={act.error} />}
      {data && (
        <table>
          <thead><tr><th>#</th><th>제목</th><th>상태</th><th>대상</th><th>키링</th><th>기간</th><th>읽음</th><th>푸시</th><th></th></tr></thead>
          <tbody>
            {data.items.map((n) => (
              <tr key={n.id}>
                <td>{n.id}</td>
                <td>{n.isAd && <span className="muted">(광고) </span>}{n.level === 'important' && <strong className="warn">[중요] </strong>}{n.title}</td>
                <td><Badge value={STATUS[n.status]} /></td>
                <td>{n.target.type === 'all' ? '전체' : `키링 ${n.target.ids.length}개`}</td>
                <td>{n.showOnKeyring ? n.keyringText : '-'}</td>
                <td className="small">{n.startsAt ? fmtDate(n.startsAt) : '게시 즉시'} ~ {n.endsAt ? fmtDate(n.endsAt) : ''}</td>
                <td>{n.readCount}</td>
                <td className="small">{!n.sendPush ? '-' : n.pushResult ? <span className={n.pushResult.error ? 'error' : ''} title={n.pushedAt ? fmtDate(n.pushedAt) : undefined}>{pushSummary(n.pushResult)}</span> : '게시 때 발송'}</td>
                <td className="nowrap">
                  {editable && (
                    <>
                      <button onClick={() => setEditing({ id: n.id, form: toForm(n) })}>고치기</button>
                      {n.status !== 'published' && <button onClick={() => action(n, 'publish')}>게시</button>}
                      {n.status === 'published' && n.sendPush && <button onClick={() => action(n, 'push')}>푸시 {n.pushedAt ? '다시 ' : ''}보내기</button>}
                      {n.status === 'published' && <button onClick={() => action(n, 'archive')}>내리기</button>}
                      <button className="danger" onClick={() => action(n, 'delete')}>삭제</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {data.items.length === 0 && <tr><td colSpan={9} className="muted">알림이 없습니다</td></tr>}
          </tbody>
        </table>
      )}
    </Page>
  );
}
