// 어댑터 캐시 (docs/ARCHITECTURE.md §4.2, D4)
// - 캐시 키 = 어댑터 + 조회 대상. 사용자 정보는 넣지 않는다 → 같은 정류장을 보는 사용자는 캐시를 공유
// - 같은 키 요청이 동시에 오면 외부 호출은 한 번만:
//     서버 안에서는 진행 중인 요청을 함께 기다리고, 서버 여러 대 사이에서는 짧은 잠금(lock)으로
// - 외부 API 장애 시 만료된 캐시라도 돌려준다 (stale-while-error)
// 저장소는 Kv(Redis 또는 메모리).

import { fail, type AdapterResponse } from '@moida/shared';
import { MemoryKv, type Kv } from './infra/kv';

interface Entry {
  value: AdapterResponse;
  expiresAt: number;     // ms
  staleUntil: number;    // ms, 이 시각까지는 장애 시 대신 돌려줌
}

export interface CacheStats {
  hits: number;
  misses: number;
  coalesced: number;
  staleServed: number;
}

const STALE_KEEP_MS = 6 * 60 * 60 * 1000;   // 장애 대비로 6시간 보관
const LOCK_MS = 15_000;                       // 다른 서버가 불러오는 동안 기다릴 최대 시간
const WAIT_STEP_MS = 250;
const WAIT_MAX_MS = 3_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class AdapterCache {
  private inflight = new Map<string, Promise<AdapterResponse>>();
  private stats = { hits: 0, misses: 0, coalesced: 0, staleServed: 0 };

  constructor(
    private readonly kv: Kv = new MemoryKv(),
    private readonly clock: () => number = Date.now,
  ) {}

  private async read(key: string): Promise<Entry | null> {
    const raw = await this.kv.get(`cache:${key}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Entry;
    } catch {
      return null;
    }
  }

  private fresh(e: Entry | null, now: number): AdapterResponse | null {
    if (!e || e.expiresAt <= now) return null;
    return { ...e.value, ttl: Math.max(1, Math.ceil((e.expiresAt - now) / 1000)) };
  }

  async get(key: string, load: () => Promise<AdapterResponse>): Promise<AdapterResponse> {
    const hit = this.fresh(await this.read(key), this.clock());
    if (hit) {
      this.stats.hits++;
      return hit;
    }

    const running = this.inflight.get(key);
    if (running) {
      this.stats.coalesced++;
      return running;
    }

    const p = this.fetch(key, load).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async fetch(key: string, load: () => Promise<AdapterResponse>): Promise<AdapterResponse> {
    // 다른 서버가 이미 불러오는 중이면 잠깐 기다렸다가 그 결과를 쓴다
    const locked = await this.kv.set(`lock:${key}`, '1', { pxMs: LOCK_MS, nx: true });
    if (!locked) {
      for (let waited = 0; waited < WAIT_MAX_MS; waited += WAIT_STEP_MS) {
        await sleep(WAIT_STEP_MS);
        const v = this.fresh(await this.read(key), this.clock());
        if (v) {
          this.stats.coalesced++;
          return v;
        }
      }
      // 너무 오래 걸리면 직접 불러온다
    }

    this.stats.misses++;
    const before = await this.read(key);
    let res: AdapterResponse;
    try {
      res = await load();
    } catch (err) {
      res = fail(err instanceof Error ? err.message : 'ADAPTER_ERROR');
    }
    const done = this.clock();
    try {
      if (res.ok) {
        const entry: Entry = { value: res, expiresAt: done + res.ttl * 1000, staleUntil: done + STALE_KEEP_MS };
        await this.kv.set(`cache:${key}`, JSON.stringify(entry), { pxMs: STALE_KEEP_MS });
        return res;
      }
      if (before && before.staleUntil > done) {
        this.stats.staleServed++;
        return { ...before.value, stale: true, ttl: res.ttl };
      }
      return res;
    } finally {
      if (locked) await this.kv.del(`lock:${key}`);
    }
  }

  /** 이 서버가 켜진 뒤 센 값 (서버마다 따로) */
  getStats(): CacheStats {
    return { ...this.stats };
  }
}
