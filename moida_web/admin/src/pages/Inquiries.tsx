import { Fragment, useState } from 'react';
import { api, can, type Admin } from '../api';
import { Badge, ErrorText, Loading, Page, Pager, fmtDate, go, useAction, useLoad, type Route } from '../lib';

interface InquiryRow {
  id: number;
  category: string;
  title: string;
  email: string;
  status: string;
  keyringId: string | null;
  createdAt: string;
  updatedAt: string;
}

export function InquiriesPage({ route }: { route: Route }) {
  const status = route.query.get('status') ?? '';
  const category = route.query.get('category') ?? '';
  const q = route.query.get('q') ?? '';
  const page = Number(route.query.get('page')) || 1;
  const [input, setInput] = useState(q);
  const { data, error, loading } = useLoad(
    () => api<{ total: number; page: number; size: number; items: InquiryRow[] }>(`/inquiries?${new URLSearchParams({ status, category, q, page: String(page) })}`),
    [status, category, q, page],
  );
  const nav = (p: Record<string, string>) => go(`/inquiries?${new URLSearchParams({ status, category, q, page: '1', ...p })}`);

  return (
    <Page title="문의">
      <form className="filters" onSubmit={(e) => { e.preventDefault(); nav({ q: input }); }}>
        <select value={status} onChange={(e) => nav({ status: e.target.value })}>
          <option value="">전체 상태</option>
          <option value="open">접수</option>
          <option value="in_progress">처리 중</option>
          <option value="answered">답변 완료</option>
          <option value="closed">종료</option>
        </select>
        <select value={category} onChange={(e) => nav({ category: e.target.value })}>
          <option value="">전체 종류</option>
          <option value="question">문의</option>
          <option value="feature">기능 요청</option>
          <option value="bug">오류 신고</option>
        </select>
        <input placeholder="번호, 제목, 이메일" value={input} onChange={(e) => setInput(e.target.value)} />
        <button>검색</button>
      </form>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <>
          <table>
            <thead><tr><th>#</th><th>종류</th><th>제목</th><th>이메일</th><th>상태</th><th>접수</th><th>수정</th></tr></thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id} className="clickable" onClick={() => go(`/inquiries/${i.id}`)}>
                  <td>{i.id}</td>
                  <td><Badge value={i.category} /></td>
                  <td>{i.title}</td>
                  <td>{i.email}</td>
                  <td><Badge value={i.status} /></td>
                  <td>{fmtDate(i.createdAt)}</td>
                  <td>{fmtDate(i.updatedAt)}</td>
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

interface InquiryDetail {
  inquiry: InquiryRow & { body: string; context: Record<string, unknown>; adminMemo: string | null; phoneId: string | null };
  messages: { id: string; author: 'user' | 'admin'; body: string; emailedAt: string | null; createdAt: string }[];
}

export function InquiryDetailPage({ id, admin }: { id: string; admin: Admin }) {
  const { data, error, loading, reload } = useLoad(() => api<InquiryDetail>(`/inquiries/${id}`), [id]);
  const [reply, setReply] = useState('');
  const [memo, setMemo] = useState<string | null>(null);
  const act = useAction();
  const i = data?.inquiry;
  const editable = can.operate(admin);

  const setStatus = (status: string) => act.run(async () => { await api(`/inquiries/${id}`, { method: 'PATCH', body: { status } }); reload(); });
  const saveMemo = () => act.run(async () => { await api(`/inquiries/${id}`, { method: 'PATCH', body: { adminMemo: memo } }); setMemo(null); reload(); });
  const sendReply = () =>
    reply.trim() &&
    confirm(`${i?.email}로 답장을 보낼까요?`) &&
    act.run(async () => {
      const r = await api<{ emailed: boolean; mailError?: string }>(`/inquiries/${id}/reply`, { body: { body: reply } });
      if (!r.emailed) alert(`답변은 저장했지만 메일 발송에 실패했습니다: ${r.mailError ?? ''}`);
      setReply('');
      reload();
    });

  return (
    <Page title={i ? `문의 #${i.id}` : '문의'}>
      <a href="#/inquiries" className="back">← 목록</a>
      <Loading error={error} loading={loading && !data} />
      <ErrorText error={act.error} />
      {data && i && (
        <div className="cols">
          <div className="col-main">
            <article className="card">
              <h2 className="no-top">{i.title}</h2>
              <p className="muted small"><Badge value={i.category} /> {fmtDate(i.createdAt)} · {i.email}</p>
              <pre className="body">{i.body}</pre>
            </article>
            {data.messages.map((m) => (
              <article key={m.id} className={`card msg msg-${m.author}`}>
                <p className="muted small">{m.author === 'admin' ? '관리자 답변' : '사용자'} · {fmtDate(m.createdAt)} {m.author === 'admin' && (m.emailedAt ? '· 메일 발송됨' : '· 메일 미발송')}</p>
                <pre className="body">{m.body}</pre>
              </article>
            ))}
            {editable && (
              <div className="card form">
                <label>
                  답장 (사용자 이메일로 발송)
                  <textarea rows={8} value={reply} onChange={(e) => setReply(e.target.value)} />
                </label>
                <button className="primary" disabled={act.busy || !reply.trim()} onClick={sendReply}>답장 보내기</button>
                <p className="muted small">운영 메일함에서 받은 문의 메일에 바로 답장해도 사용자에게 갑니다(Reply-To). 그 경우 상태만 여기서 바꿔 주세요.</p>
              </div>
            )}
          </div>
          <aside className="col-side">
            <div className="card">
              <h3>상태</h3>
              <p><Badge value={i.status} /></p>
              {editable && (
                <div className="btn-col">
                  {['open', 'in_progress', 'answered', 'closed'].filter((s) => s !== i.status).map((s) => (
                    <button key={s} onClick={() => setStatus(s)} disabled={act.busy}>→ <Badge value={s} /></button>
                  ))}
                </div>
              )}
            </div>
            <div className="card">
              <h3>자동 첨부 정보</h3>
              <dl className="kv small">
                {Object.entries(i.context ?? {}).map(([k, v]) => (
                  <Fragment key={k}><dt>{k}</dt><dd>{String(v)}</dd></Fragment>
                ))}
                <dt>키링</dt><dd>{i.keyringId ? <a href={`#/keyrings/${i.keyringId}`}>열기</a> : '-'}</dd>
              </dl>
            </div>
            <div className="card form">
              <h3>내부 메모</h3>
              <textarea rows={4} value={memo ?? i.adminMemo ?? ''} onChange={(e) => setMemo(e.target.value)} disabled={!editable} />
              {editable && memo !== null && <button onClick={saveMemo} disabled={act.busy}>메모 저장</button>}
            </div>
          </aside>
        </div>
      )}
    </Page>
  );
}
