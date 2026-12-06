import { useMemo, useState } from 'react';
import { CATALOG } from '../core/functions/catalog';
import { CATEGORY_LABEL, type Category } from '../core/functions/types';

interface Props {
  onBack: () => void;
  onPick: (functionId: string) => void;
}

const ORDER: Category[] = ['transport', 'daily', 'notification', 'custom'];

export function CatalogScreen({ onBack, onPick }: Props) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? CATALOG.filter((d) => `${d.name} ${d.description}`.toLowerCase().includes(k)) : CATALOG;
  }, [q]);

  return (
    <main className="screen">
      <header className="topbar">
        <button className="back" onClick={onBack} aria-label="뒤로">‹</button>
        <h1>기능 추가</h1>
      </header>

      <input className="search" type="search" placeholder="기능 검색" value={q} onChange={(e) => setQ(e.target.value)} />

      {ORDER.map((cat) => {
        const items = list.filter((d) => d.category === cat);
        if (items.length === 0) return null;
        return (
          <section key={cat}>
            <h2 className="cat">{CATEGORY_LABEL[cat]}</h2>
            <ul className="cards">
              {items.map((d) => (
                <li key={d.id} className={`card ${d.comingSoon ? 'card-off' : ''}`}>
                  <button className="card-main" disabled={!!d.comingSoon} onClick={() => onPick(d.id)}>
                    <span className="card-title">{d.name}</span>
                    <span className="card-sub">{d.description}</span>
                    {d.comingSoon && <span className="badge">준비 중 · {d.comingSoon}</span>}
                  </button>
                  {!d.comingSoon && <span className="chev">›</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {list.length === 0 && <p className="empty">검색 결과가 없습니다.</p>}
    </main>
  );
}
