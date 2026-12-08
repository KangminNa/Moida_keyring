import { useEffect, useState, useSyncExternalStore } from 'react';
import { back } from './router';
import type { Services } from './services';
import { Page } from './Page';

/** 알림 목록. 펼치면 읽음 처리 */
export function NoticeScreen({ s }: { s: Services }) {
  const st = useSyncExternalStore(s.notices.subscribe, s.notices.getState);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    void s.notices.refresh();
  }, [s.notices]);

  const toggle = (id: number) => {
    setOpen(open === id ? null : id);
    void s.notices.markRead([id]);
  };

  return (
    <Page
      grouped
      onBack={back}
      title="알림"
      actions={st.unread > 0 && <button className="text-btn" onClick={() => void s.notices.markRead(st.items.map((n) => n.id))}>모두 읽음</button>}
    >
      {!st.loaded && <p className="waiting"><span className="spinner" aria-hidden="true" /> 불러오는 중</p>}
      {st.loaded && st.items.length === 0 && (
        <div className="empty-state">
          <strong>새 알림이 없어요</strong>
          <p>서비스 소식과 중요한 안내가 오면 여기에 모아 둘게요.</p>
        </div>
      )}
      {st.items.length > 0 && (
        <ul className="rows">
          {st.items.map((n) => (
            <li key={n.id} className="row row-col">
              <button className="row-main" onClick={() => toggle(n.id)} aria-expanded={open === n.id}>
                <span className="row-text">
                  <span className="row-title" style={n.read ? { fontWeight: 500 } : undefined}>
                    {!n.read && <span className="dot-new" aria-label="안 읽음" />}
                    {n.level === 'important' && <span className="tag tag-danger">중요</span>} {n.title}
                  </span>
                  <span className="row-meta">{n.publishedAt ? new Date(n.publishedAt).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : ''}</span>
                </span>
              </button>
              {open === n.id && <p className="pre thread">{n.body}</p>}
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
