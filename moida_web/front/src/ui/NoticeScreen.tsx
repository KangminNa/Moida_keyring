import { useEffect, useState, useSyncExternalStore } from 'react';
import { back } from './router';
import type { Services } from './services';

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
    <main className="screen">
      <header className="topbar">
        <button className="back" onClick={back} aria-label="뒤로">‹</button>
        <h1>알림</h1>
        {st.unread > 0 && (
          <button className="link-btn" onClick={() => void s.notices.markRead(st.items.map((n) => n.id))}>모두 읽음</button>
        )}
      </header>
      {!st.loaded && <p className="muted">불러오는 중…</p>}
      {st.loaded && st.items.length === 0 && (
        <div className="empty">
          <p>새 알림이 없어요.</p>
        </div>
      )}
      <ul className="cards">
        {st.items.map((n) => (
          <li key={n.id} className={`card card-col ${n.read ? 'card-read' : ''}`}>
            <button className="card-main" onClick={() => toggle(n.id)} aria-expanded={open === n.id}>
              <span className="card-title">
                {!n.read && <span className="dot-new" aria-label="안 읽음" />}
                {n.level === 'important' && <span className="tag-important">중요</span>} {n.title}
              </span>
              <span className="card-sub">{n.publishedAt ? new Date(n.publishedAt).toLocaleString('ko-KR') : ''}</span>
            </button>
            {open === n.id && <p className="pre thread">{n.body}</p>}
          </li>
        ))}
      </ul>
    </main>
  );
}
