import { useMemo, useState } from 'react';
import { CATALOG } from '@moida/shared';
import { CATEGORY_LABEL, type Category } from '@moida/shared';
import { FunctionIcon, Icon } from './Icon';
import { Group, Page, Row } from './Page';

interface Props {
  onBack: () => void;
  onPick: (functionId: string) => void;
  /** 앱 설정 화면을 여는 항목(opens)을 쓸 수 있는지: Android 앱 안에서만 */
  canOpen: boolean;
  onOpen: (path: string) => void;
}

const ORDER: Category[] = ['transport', 'daily', 'notification', 'custom'];

export function CatalogScreen({ onBack, onPick, canOpen, onOpen }: Props) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? CATALOG.filter((d) => `${d.name} ${d.description}`.toLowerCase().includes(k)) : CATALOG;
  }, [q]);

  return (
    <Page grouped onBack={onBack} title="어떤 정보를 띄울까요?">
      <label className="search-box">
        <Icon name="search" size={20} />
        <input className="search" type="search" placeholder="버스, 날씨, 디데이…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="정보 검색" />
      </label>

      {ORDER.map((cat) => {
        const items = list.filter((d) => d.category === cat);
        if (items.length === 0) return null;
        return (
          <Group key={cat} title={CATEGORY_LABEL[cat]}>
            {items.map((d) => {
              const off = !!d.comingSoon || (!!d.opens && !canOpen);
              const tag = d.comingSoon ? '준비 중' : d.opens && !canOpen ? 'Android 앱에서' : null;
              return (
                <Row
                  key={d.id}
                  icon={<FunctionIcon functionId={d.id} />}
                  title={d.name}
                  sub={d.description}
                  meta={tag ? <span className="tag tag-warn">{tag}</span> : undefined}
                  onClick={() => (d.opens ? onOpen(d.opens) : onPick(d.id))}
                  disabled={off}
                  className={off ? 'row-off' : ''}
                />
              );
            })}
          </Group>
        );
      })}
      {list.length === 0 && (
        <div className="empty-state">
          <strong>‘{q}’에 맞는 정보가 없어요</strong>
          <p>다른 말로 찾아보거나, ‘직접 만들기’에서 원하는 문구를 띄워 보세요.</p>
        </div>
      )}
    </Page>
  );
}
