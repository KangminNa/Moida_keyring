// 버스·지하철 설정을 "검색해서 고르기". 고른 결과는 정의서의 설정값(arsId·route·station·line·dir)에 그대로 들어간다.
// 서버 검색(lookup)이 안 되면(키 없음·오프라인) 설정 화면이 직접 입력으로 바꿔 준다.

import { useEffect, useState } from 'react';
import { ApiError, type BusStop, type ServerApi, type SubwayLine } from '../core/server/api';

type Values = Record<string, string>;
type SetMany = (patch: Values) => void;

function lookupError(e: unknown): string {
  if (e instanceof ApiError) {
    if (typeof e.data.message === 'string') return e.data.message;
    if (e.code === 'NETWORK') return '서버에 연결할 수 없어요.';
    if (e.code.startsWith('MISSING_KEY')) return '서버에 교통 API 키가 설정되지 않았어요. 직접 입력해 주세요.';
    if (e.code === 'STOP_NOT_FOUND') return '정류장을 찾지 못했어요.';
    if (e.code === 'STATION_NOT_FOUND') return '역을 찾지 못했어요.';
    if (e.code === 'TOO_MANY_REQUESTS') return '검색이 너무 잦아요. 잠시 후 다시 시도해 주세요.';
    if (typeof e.data.error === 'string' && !/^[A-Z_:0-9]+$/.test(e.data.error)) return e.data.error;
    return '검색하지 못했어요. 잠시 후 다시 시도하거나 직접 입력해 주세요.';
  }
  return String(e);
}

function SearchBox({ placeholder, initial, busy, onSearch }: { placeholder: string; initial?: string; busy: boolean; onSearch: (q: string) => void }) {
  const [q, setQ] = useState(initial ?? '');
  // 설정 화면 전체가 form이라 안쪽 form은 쓰지 않는다 (Enter는 직접 처리)
  return (
    <div className="picker-search">
      <input
        className="search"
        type="search"
        placeholder={placeholder}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (q.trim()) onSearch(q.trim());
          }
        }}
      />
      <button type="button" className="btn btn-primary" disabled={busy || !q.trim()} onClick={() => onSearch(q.trim())}>
        {busy ? '찾는 중…' : '검색'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- 버스

export function BusPicker({ api, values, setMany, multi }: { api: ServerApi; values: Values; setMany: SetMany; multi: boolean }) {
  const routeKey = multi ? 'routes' : 'route';
  const [stop, setStop] = useState<BusStop | null>(null);
  const [results, setResults] = useState<BusStop[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // 이미 고른 정류장이 있으면(수정) 그 정류장의 노선을 불러온다
  useEffect(() => {
    if (!values.arsId || stop?.arsId === values.arsId) return;
    let alive = true;
    api.busStop(values.arsId).then((s) => alive && setStop(s)).catch((e) => alive && setError(lookupError(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values.arsId]);

  const search = async (q: string) => {
    setBusy(true);
    setError('');
    try {
      const r = await api.busStops(q);
      setResults(r.items);
      if (!r.items.length) setError('검색 결과가 없어요. 정류장 이름을 바꿔 보세요. (서울 버스만 지원)');
    } catch (e) {
      setError(lookupError(e));
    } finally {
      setBusy(false);
    }
  };

  const pickStop = (s: BusStop) => {
    setStop(s);
    setResults(null);
    // 정류장을 바꾸면 그 정류장에 없는 노선은 지운다
    const keep = (values[routeKey] ?? '').split(',').map((x) => x.trim()).filter((x) => s.routes.some((r) => r.route === x));
    setMany({ arsId: s.arsId, stopName: s.name, [routeKey]: keep.join(', ') });
  };

  const selected = (values[routeKey] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const toggle = (route: string) => {
    if (!multi) return setMany({ [routeKey]: route });
    const next = selected.includes(route) ? selected.filter((r) => r !== route) : [...selected, route].slice(0, 3);
    setMany({ [routeKey]: next.join(', ') });
  };

  const chosen = values.arsId && (stop?.arsId === values.arsId ? stop : null);

  return (
    <div className="picker">
      <div className="field">
        <label>정류장<span className="req"> *</span></label>
        {chosen && !results ? (
          <div className="picked">
            <div>
              <strong>{chosen.name}</strong>
              <small className="muted">
                {chosen.arsId}
                {chosen.nextStop && ` · ${chosen.nextStop} 방향`}
              </small>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setResults([])}>바꾸기</button>
          </div>
        ) : (
          <>
            <SearchBox placeholder="정류장 이름 또는 5자리 번호 (예: 강변역)" initial={values.stopName} busy={busy} onSearch={search} />
            {values.arsId && !chosen && !results && <small className="muted">불러오는 중… ({values.stopName || values.arsId})</small>}
          </>
        )}
        {results && results.length > 0 && (
          <ul className="cards picker-results">
            {results.map((s) => (
              <li key={s.arsId} className="card">
                <button type="button" className="card-main" onClick={() => pickStop(s)}>
                  <span className="card-title">{s.name}</span>
                  <span className="card-sub">
                    {s.arsId}
                    {s.nextStop && ` · ${s.nextStop} 방향`}
                  </span>
                  {s.routes.length > 0 && (
                    <span className="card-status">
                      {s.routes.slice(0, 8).map((r) => r.route).join(', ')}
                      {s.routes.length > 8 && ` 외 ${s.routes.length - 8}개`}
                    </span>
                  )}
                </button>
                <span className="chev">›</span>
              </li>
            ))}
          </ul>
        )}
        {error && <small className="is-error">{error}</small>}
      </div>

      {chosen && !results && (
        <div className="field">
          <label>
            {multi ? '버스 (3개까지)' : '버스'}
            <span className="req"> *</span>
          </label>
          {chosen.routes.length === 0 ? (
            <small className="muted">이 정류장에 서는 버스 정보를 찾지 못했어요.</small>
          ) : (
            <div className="seg route-chips">
              {chosen.routes.map((r) => (
                <button type="button" key={r.route} className={selected.includes(r.route) ? 'on' : ''} onClick={() => toggle(r.route)} title={r.direction ? `${r.direction} 방면` : undefined}>
                  {r.route}
                </button>
              ))}
            </div>
          )}
          {selected.length > 0 && (
            <small className="muted">
              {selected
                .map((s) => {
                  const d = chosen.routes.find((r) => r.route === s)?.direction;
                  return d ? `${s} → ${d} 방면` : s;
                })
                .join(' · ')}
            </small>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 지하철

export function SubwayPicker({ api, values, setMany }: { api: ServerApi; values: Values; setMany: SetMany }) {
  const [found, setFound] = useState<{ station: string; lines: SubwayLine[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const search = async (q: string) => {
    setBusy(true);
    setError('');
    try {
      const r = await api.subwayStation(q);
      setFound(r);
      // 호선이 하나면 바로 고른다
      const only = r.lines.length === 1 ? r.lines[0] : undefined;
      setMany({ station: r.station, line: only?.line ?? '', dir: '' });
    } catch (e) {
      setFound(null);
      setError(lookupError(e));
    } finally {
      setBusy(false);
    }
  };

  // 수정 화면: 저장된 역으로 다시 찾아 둔다
  useEffect(() => {
    if (values.station && !found) {
      api.subwayStation(values.station).then(setFound).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const line = found?.lines.find((l) => l.line === values.line);

  return (
    <div className="picker">
      <div className="field">
        <label>역<span className="req"> *</span></label>
        <SearchBox placeholder="역 이름 (예: 강변)" initial={values.station} busy={busy} onSearch={search} />
        {found && <small className="muted">{found.station}역</small>}
        {error && <small className="is-error">{error}</small>}
      </div>

      {found && (
        <div className="field">
          <label>호선<span className="req"> *</span></label>
          <div className="seg">
            {found.lines.map((l) => (
              <button type="button" key={l.line} className={values.line === l.line ? 'on' : ''} onClick={() => setMany({ line: l.line, dir: '' })}>
                {l.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {found && line && (
        <div className="field">
          <label>방면<span className="req"> *</span></label>
          {line.directions.length === 0 ? (
            <small className="muted">지금 다니는 열차가 없어 방면을 찾지 못했어요. 직접 입력해 주세요.</small>
          ) : (
            <div className="seg">
              {line.directions.map((d) => (
                <button type="button" key={d.dir} className={values.dir === d.dir ? 'on' : ''} onClick={() => setMany({ dir: d.dir })}>
                  {d.dir} 방면
                </button>
              ))}
            </div>
          )}
          {values.dir && <small className="muted">{line.directions.find((d) => d.dir === values.dir)?.label}</small>}
        </div>
      )}
    </div>
  );
}
