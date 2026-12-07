// 공용: 해시 라우팅, 데이터 불러오기, 작은 UI 조각들.

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ApiError } from './api';

// ---- 해시 라우팅: #/keyrings/abc?q=1 ----

export interface Route {
  path: string[];                     // ['keyrings', 'abc']
  query: URLSearchParams;
}

function parseHash(): Route {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p, q = ''] = raw.split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const go = (path: string) => {
  location.hash = path.startsWith('#') ? path : `#${path}`;
};

// ---- 데이터 불러오기 ----

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: undefined }));
    fn().then(
      (data) => setState({ data, loading: false }),
      (e: unknown) => setState({ loading: false, error: e instanceof ApiError || e instanceof Error ? e.message : String(e) }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(load, [load]);
  return { ...state, reload: load };
}

/** 버튼 동작: 진행 중 표시 + 오류 메시지 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

// ---- 표시 ----

export const fmtDate = (v: string | Date | null | undefined) => (v ? new Date(v).toLocaleString('ko-KR', { hour12: false }) : '-');

export const LABEL: Record<string, string> = {
  active: '정상',
  suspended: '정지',
  disabled: '비활성',
  open: '접수',
  in_progress: '처리 중',
  answered: '답변 완료',
  closed: '종료',
  question: '문의',
  feature: '기능 요청',
  bug: '오류 신고',
  owner: '소유자',
  operator: '운영자',
  viewer: '조회자',
  sent: '발송',
  failed: '실패',
  draft: '작성 중',
  published: '게시 중',
  archived: '보관',
};

export const Badge = ({ value }: { value: string }) => <span className={`badge b-${value}`}>{LABEL[value] ?? value}</span>;

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="page">
      <header className="page-head">
        <h1>{title}</h1>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function Loading({ error, loading }: { error?: string; loading: boolean }) {
  if (error) return <p className="error">{error}</p>;
  if (loading) return <p className="muted">불러오는 중…</p>;
  return null;
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  const last = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pager">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>이전</button>
      <span>{page} / {last} (총 {total})</span>
      <button disabled={page >= last} onClick={() => onPage(page + 1)}>다음</button>
    </div>
  );
}

export const ErrorText = ({ error }: { error: string | null }) => (error ? <p className="error">{error}</p> : null);
