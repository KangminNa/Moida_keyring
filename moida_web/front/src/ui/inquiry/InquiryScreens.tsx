// S3 문의하기 · S4 내 문의 (docs/APP_DESIGN.md §2)
// 문의는 서버 DB에 저장되고 운영 메일함으로 전달된다. 답변은 등록된 이메일과 [내 문의]로 온다.

import { useEffect, useState, type FormEvent } from 'react';
import type { MyInquiry } from '../../core/server/api';
import { errorMessage, isCode } from '../../core/server/errors';
import { back, go } from '../router';
import type { AppState, Services } from '../services';
import { Page } from '../Page';

const STATUS: Record<MyInquiry['status'], string> = { open: '접수', in_progress: '처리 중', answered: '답변 완료', closed: '종료' };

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
      <Page onBack={back} title="문의하기">
        <p className="notice-box is-error">서버에 연결되어 있지 않아 문의를 보낼 수 없어요.</p>
      </Page>
    );
  }

  if (sentId !== null) {
    return (
      <Page
        title={`문의 #${sentId}을(를)\n접수했어요`}
        desc={`답변은 ${stored?.email ?? '등록된 이메일'}과 ‘내 문의’에서 확인할 수 있어요.`}
        footer={<>
          <button className="btn btn-primary btn-block" onClick={() => go('/inquiry/mine', { replace: true })}>내 문의 보기</button>
          <button className="btn btn-ghost btn-block" onClick={() => go('/home', { replace: true })}>홈으로</button>
        </>}
      />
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
    <Page
      onBack={back}
      title="무엇을 도와드릴까요?"
      desc={`답변은 ${stored?.email ?? '등록된 이메일'}로 보내 드려요.`}
      footer={<button className="btn btn-primary btn-block" form="inquiry-form" disabled={busy || !title.trim() || !body.trim()}>{busy ? <><span className="spinner" aria-hidden="true" /> 보내는 중</> : '보내기'}</button>}
    >
      <form id="inquiry-form" className="form" onSubmit={submit}>
        <div className="field">
          <label id="q-kind">종류</label>
          <div className="seg" role="radiogroup" aria-labelledby="q-kind">
            {rule.categories.map((c) => (
              <button type="button" key={c.id} role="radio" aria-checked={category === c.id} className={category === c.id ? 'on' : ''} onClick={() => setCategory(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="q-title">제목</label>
          <input id="q-title" value={title} maxLength={rule.titleMaxLength} onChange={(e) => setTitle(e.target.value)} required placeholder="한 줄로 알려 주세요" />
        </div>
        <div className="field">
          <label htmlFor="q-body">내용</label>
          <textarea id="q-body" rows={8} value={body} maxLength={rule.bodyMaxLength} onChange={(e) => setBody(e.target.value)} required placeholder="언제, 어떤 화면에서, 무엇이 문제였는지 적어 주시면 빨리 도와드릴 수 있어요." />
          <small className="right">{body.length} / {rule.bodyMaxLength}</small>
        </div>
        <details className="disclosure">
          <summary>함께 보내는 정보</summary>
          <p className="muted">문제를 빨리 찾기 위해 아래 정보와 키링 번호·펌웨어 버전이 함께 전송돼요.</p>
          <ul className="plain mono">
            <li>앱 버전: {context.appVersion}</li>
            <li>플랫폼: {context.platform}</li>
            <li>연결: {context.link}</li>
          </ul>
        </details>
        {error && (
          <p className="notice-box is-error">
            {error.text}{' '}
            {error.needEmail && <button type="button" className="text-btn" onClick={() => go('/register/profile?emailOnly=1')}>이메일 인증하기</button>}
          </p>
        )}
      </form>
    </Page>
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
    <Page
      grouped
      onBack={back}
      title="내 문의"
      footer={<button className="btn btn-primary btn-block" onClick={() => go('/inquiry/new')}>새 문의 쓰기</button>}
    >
      {error && <p className="notice-box is-error">{error}</p>}
      {!items && !error && <p className="waiting"><span className="spinner" aria-hidden="true" /> 불러오는 중</p>}
      {items?.length === 0 && (
        <div className="empty-state">
          <strong>보낸 문의가 없어요</strong>
          <p>궁금한 점이나 불편한 점이 있으면 언제든 알려 주세요.</p>
        </div>
      )}
      {!!items?.length && (
        <ul className="rows">
          {items.map((i) => (
            <li key={i.id} className="row row-col">
              <button className="row-main" onClick={() => setOpen(open === i.id ? null : i.id)} aria-expanded={open === i.id}>
                <span className="row-text">
                  <span className="row-title">{i.title}</span>
                  <span className="row-meta">
                    <span className={`tag${i.status === 'answered' ? ' tag-ok' : ''}`}>{STATUS[i.status]}</span> {new Date(i.createdAt).toLocaleDateString('ko-KR')}
                  </span>
                </span>
              </button>
              {open === i.id && (
                <div className="thread">
                  <p className="pre">{i.body}</p>
                  {i.messages.filter((m) => m.author === 'admin').map((m, idx) => (
                    <div key={idx} className="reply">
                      <p className="row-meta">답변 · {new Date(m.createdAt).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}</p>
                      <p className="pre">{m.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
