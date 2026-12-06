// 해시 라우팅: #/register/scan, #/setup/weather/abc …
// Android 뒤로가기는 history.back()으로 이 기록을 따라간다 (브릿지 연결 후).

import { useEffect, useState } from 'react';

export interface Route {
  path: string[];
  query: URLSearchParams;
}

function parse(): Route {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p, q = ''] = raw.split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
}

export function useRoute(): Route {
  const [r, setR] = useState(parse);
  useEffect(() => {
    const on = () => setR(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

/** 이동. replace면 뒤로가기 기록을 남기지 않는다 (등록 흐름에서 되돌아가면 안 되는 단계) */
export function go(path: string, opts: { replace?: boolean } = {}) {
  const hash = `#${path.startsWith('/') ? path : `/${path}`}`;
  if (opts.replace) location.replace(hash);
  else location.hash = hash;
}

export const back = () => history.back();
