// 키링 위젯 만들기 (서버가 원본 — docs/ARCHITECTURE.md D2).
// DB의 설치 기능(installed_functions)을 공용 renderAll(@moida/shared)로 돌린다.
// 서버가 더하는 것: 키링별 하루 호출 한도, 마지막 위젯 보관(KV, 1일).

import { eq } from 'drizzle-orm';
import { renderAll, type AdapterCall, type LastWidgets, type RenderedWidgets, type Widget } from '@moida/shared';
import type { DB } from '../db/client';
import { installedFunctions } from '../db/schema';
import type { Kv } from '../infra/kv';
import type { AdapterRunner } from '../adapters/runner';
import type { RateLimiter } from '../http/security';
import { DAY_MS } from '../lib/time';

export interface RenderDeps {
  db: DB;
  kv: Kv;
  runner: AdapterRunner;
  limiter: RateLimiter;
}

/** 키링별 하루 호출 한도를 한 번 확인하고(앱의 /adapters와 같은 한도) 어댑터를 부른다 */
export function quotaCall(deps: Pick<RenderDeps, 'runner' | 'limiter'>, keyringId: string): AdapterCall {
  let over: string | null | undefined;
  return async (adapter, params) => {
    if (over === undefined) over = (await deps.runner.takeQuota(deps.limiter, keyringId))?.error ?? null;
    if (over) return { ok: false, error: over, fetched_at: Math.floor(Date.now() / 1000), ttl: 3600 };
    return deps.runner.call(adapter, params);
  };
}

const kvLast = (kv: Kv): LastWidgets => ({
  async get(id) {
    const raw = await kv.get(`widget:last:${id}`);
    return raw ? (JSON.parse(raw) as Widget) : null;
  },
  async set(id, w) {
    await kv.set(`widget:last:${id}`, JSON.stringify(w), { pxMs: DAY_MS });
  },
});

export async function renderWidgets(deps: RenderDeps, keyringId: string, nowSec = Math.floor(Date.now() / 1000)): Promise<RenderedWidgets> {
  const rows = await deps.db.select().from(installedFunctions).where(eq(installedFunctions.keyringId, keyringId)).orderBy(installedFunctions.sortOrder);
  const jobs = rows.map((r) => ({
    instanceId: r.id,
    functionId: r.functionId,
    slot: r.slot,
    enabled: r.enabled,
    settings: Object.fromEntries(Object.entries(r.settings as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])),
  }));
  return renderAll(jobs, quotaCall(deps, keyringId), kvLast(deps.kv), nowSec);
}
