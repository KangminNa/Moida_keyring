// S3 문의하기 · S4 내 문의 (docs/APP_DESIGN.md §2)
// 문의는 서버 DB에 저장되고 운영 메일함으로 전달된다. 답변은 등록된 이메일과 [내 문의]로 온다.

import { useEffect, useState, type FormEvent } from 'react';
import type { MyInquiry } from '../../core/server/api';
import { errorMessage, isCode } from '../../core/server/errors';
import { back, go } from '../router';
import type { AppState, Services } from '../services';

const STATUS: Record<MyInquiry['status'], string> = { open: '접수', in_progress: '처리 중', answered: '답변 완료', closed: '종료' };

function Header({ title }: { title: string }) {
  return (
    <header className="topbar">
      <button className="back" onClick={back} aria-label="뒤로">‹</button>
      <h1>{title}</h1>
    </header>
  );
}

export function InquiryNewScreen({ s, app }: { s: Services; app: AppState }) {
  const rule = app.config?.inquiry;
  const stored = s.session.get();
  const [category, setCategory] = useState(rule?.categories[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; needEmail?: boolean } | null>(null);
  const [sentId, setSentId] = useState<number | null>(null);

  // 서버가 자동으로 붙이는 값(키링 번호·펌웨어·플랫폼)에 더해 앱이 아는 값
  const context = { appVersion: s.appVersion, platform: s.platform, link: s.runtime.getSnapshot().link.kind ?? 'none', userAgent: navigator.userAgent.slice(0, 200) };

  if (!rule) {
    return (
      <main className="screen">
        <Header title="문의하기" />
        <p className="is-error">서버에 연결되어 있지 않아 문의를 보낼 수 없습니다.</p>
      </main>
    );
  }

  if (sentId !== null) {
    return (
      <main className="screen">
        <Header title="문의하기" />
        <div className="card">
          <h2>문의 #{sentId} 접수했어요</h2>
          <p className="muted">답변은 {stored?.email ?? '등록된 이메일'}과 [내 문의]에서 확인할 수 있어요.</p>
        </div>
        <button className="btn btn-primary btn-block" onClick={() => go('/inquiry/mine', { replace: true })}>내 문의 보기</button>
        <button className="btn btn-ghost btn-block" onClick={() => go('/home', { replace: true })}>홈으로</button>
      </main>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await s.api.sendInquiry({ category, title: title.trim(), body: body.trim(), context });
      setSentId(r.id);
    } catch (err) {
      setError({ text: errorMessage(err), needEmail: isCode(err, 'EMAIL_REQUIRED') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="screen">
      <Header title="문의하기" />
      <form className="form" onSubmit={submit}>
        <div className="field">
          <label>종류</label>
          <div className="seg" role="radiogroup" aria-label="문의 종류">
            {rule.categories.map((c) => (
              <button type="button" key={c.id} role="radio" aria-checked={category === c.id} className={category === c.id ? 'on' : ''} onClick={() => setCategory(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="q-title">제목 <span className="req">*</span></label>
          <input id="q-title" value={title} maxLength={rule.titleMaxLength} onChange={(e) => setTitle(e.target.value)} required />
          <small className="muted right">{title.length} / {rule.titleMaxLength}</small>
        </div>
        <div className="field">
          <label htmlFor="q-body">내용 <span className="req">*</span></label>
          <textarea id="q-body" rows={8} value={body} maxLength={rule.bodyMaxLength} onChange={(e) => setBody(e.target.value)} required />
          <small className="muted right">{body.length} / {rule.bodyMaxLength}</small>
        </div>
        <details className="card small">
          <summary>함께 보내는 정보</summary>
          <p className="muted">문제를 빨리 찾기 위해 아래 정보와 키링 번호·펌웨어 버전이 함께 전송됩니다.</p>
          <ul className="plain mono">
            <li>앱 버전: {context.appVersion}</li>
            <li>플랫폼: {context.platform}</li>
            <li>연결: {context.link}</li>
          </ul>
        </details>
        <p className="muted small">답변은 {stored?.email ?? '등록된 이메일'}로 보내 드려요.</p>
        {error && (
          <p className="is-error">
            {error.text}{' '}
            {error.needEmail && <button type="button" className="link-btn" onClick={() => go('/register/profile?emailOnly=1')}>이메일 인증하기</button>}
          </p>
        )}
        <button className="btn btn-primary btn-block" disabled={busy || !title.trim() || !body.trim()}>{busy ? '보내는 중…' : '보내기'}</button>
      </form>
    </main>
  );
}

export function InquiryMineScreen({ s }: { s: Services }) {
  const [items, setItems] = useState<MyInquiry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    s.api.myInquiries().then((r) => setItems(r.items), (e) => setError(errorMessage(e)));
  }, [s.api]);

  return (
    <main className="screen">
      <Header title="내 문의" />
      {error && <p className="is-error">{error}</p>}
      {!items && !error && <p className="muted">불러오는 중…</p>}
      {items?.length === 0 && (
        <div className="empty">
          <p>보낸 문의가 없어요.</p>
        </div>
      )}
      <ul className="cards">
        {items?.map((i) => (
          <li key={i.id} className="card card-col">
            <button className="card-main" onClick={() => setOpen(open === i.id ? null : i.id)} aria-expanded={open === i.id}>
              <span className="card-title">#{i.id} {i.title}</span>
              <span className="card-sub">{STATUS[i.status]} · {new Date(i.createdAt).toLocaleDateString('ko-KR')}{i.messages.some((m) => m.author === 'admin') ? ' · 답변 있음' : ''}</span>
            </button>
            {open === i.id && (
              <div className="thread">
                <p className="pre">{i.body}</p>
                {i.messages.filter((m) => m.author === 'admin').map((m, idx) => (
                  <div key={idx} className="reply">
                    <p className="muted small">답변 · {new Date(m.createdAt).toLocaleString('ko-KR')}</p>
                    <p className="pre">{m.body}</p>
                  </div>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
      <button className="btn btn-add" onClick={() => go('/inquiry/new')}>+ 새 문의</button>
    </main>
  );
}
