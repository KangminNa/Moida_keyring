// 점심 메뉴 식당을 "검색해서 고르기". 고른 식당은 설정값 place(이름)·placeId(shared/meal.ts의 id)에 들어간다.
// 지금 찾을 수 있는 곳: 삼성전자 사내식당(PlanEAT), 전국 초·중·고 급식(NEIS).
// 못 찾으면 설정 화면의 "직접 입력"으로 이름만 넣을 수 있다(예시 메뉴).

import { useState } from 'react';
import type { MealPlace } from '@moida/shared';
import type { ServerApi } from '../core/server/api';
import { SearchBox, lookupError } from './TransitPicker';

type Values = Record<string, string>;

export function MealPicker({ api, values, setMany }: { api: ServerApi; values: Values; setMany: (patch: Values) => void }) {
  const [results, setResults] = useState<MealPlace[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const search = async (q: string) => {
    setBusy(true);
    setError('');
    try {
      const r = await api.mealPlaces(q);
      setResults(r.items);
      if (!r.items.length) setError('검색 결과가 없어요. 이름을 바꿔 보세요. (지금은 삼성전자 사내식당과 초·중·고 급식을 찾을 수 있어요)');
    } catch (e) {
      setError(lookupError(e));
    } finally {
      setBusy(false);
    }
  };

  const pick = (p: MealPlace) => {
    setResults(null);
    setMany({ place: p.name, placeId: p.id });
  };

  const chosen = !!values.placeId && !results;

  return (
    <div className="picker">
      <div className="field">
        <label>식당<span className="req"> *</span></label>
        {chosen ? (
          <div className="picked">
            <div>
              <strong>{values.place}</strong>
              <small className="muted">{values.placeId.startsWith('planeat:') ? '삼성전자 사내식당' : '학교 급식'}</small>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setResults([])}>바꾸기</button>
          </div>
        ) : (
          <SearchBox placeholder="식당·학교 이름 (예: 수원 패밀리홀, 가락고)" busy={busy} onSearch={search} />
        )}
        {results && results.length > 0 && (
          <ul className="cards picker-results">
            {results.map((p) => (
              <li key={p.id} className="card">
                <button type="button" className="card-main" onClick={() => pick(p)}>
                  <span className="card-title">{p.name}</span>
                  {p.sub && <span className="card-sub">{p.sub}</span>}
                </button>
                <span className="chev">›</span>
              </li>
            ))}
          </ul>
        )}
        {error && <small className="is-error">{error}</small>}
      </div>
    </div>
  );
}
