// 짧게 쓰고 버리는 상태의 저장소: 어댑터 캐시, 요청 수 제한, 로그인 실패 횟수, 첫 설정 코드.
// - REDIS_URL이 있으면 Redis (서버 여러 대가 공유, 재시작해도 유지)
// - 없으면 프로세스 메모리 (개발·테스트)
// Redis가 잠시 죽으면 메모리로 대신해 서비스가 멈추지 않게 한다 (ResilientKv).

import { Redis } from 'ioredis';

export interface Kv {
  readonly backend: 'redis' | 'memory';
  get(key: string): Promise<string | null>;
  /** nx: 없을 때만 저장. 저장했으면 true */
  set(key: string, value: string, opts?: { pxMs?: number; nx?: boolean }): Promise<boolean>;
  del(key: string): Promise<void>;
  /** 원자적으로 1 증가. 새로 만들어질 때 만료(pxMs)를 건다. 증가한 값을 돌려준다 */
  incr(key: string, pxMsIfNew: number): Promise<number>;
  /** 남은 만료 시간(ms). 없으면 -2, 만료 없음 -1 */
  pttl(key: string): Promise<number>;
}

// ---------------------------------------------------------------- 메모리

export class MemoryKv implements Kv {
  readonly backend = 'memory' as const;
  private m = new Map<string, { v: string; exp: number }>();   // exp 0 = 만료 없음

  constructor(private readonly clock: () => number = Date.now) {}

  private live(key: string) {
    const e = this.m.get(key);
    if (!e) return null;
    if (e.exp && e.exp <= this.clock()) {
      this.m.delete(key);
      return null;
    }
    return e;
  }

  async get(key: string) {
    return this.live(key)?.v ?? null;
  }

  async set(key: string, value: string, opts: { pxMs?: number; nx?: boolean } = {}) {
    if (opts.nx && this.live(key)) return false;
    if (this.m.size > 100_000) this.sweep();
    this.m.set(key, { v: value, exp: opts.pxMs ? this.clock() + opts.pxMs : 0 });
    return true;
  }

  async del(key: string) {
    this.m.delete(key);
  }

  async incr(key: string, pxMsIfNew: number) {
    const e = this.live(key);
    if (!e) {
      this.m.set(key, { v: '1', exp: this.clock() + pxMsIfNew });
      return 1;
    }
    e.v = String(Number(e.v) + 1);
    return Number(e.v);
  }

  async pttl(key: string) {
    const e = this.live(key);
    if (!e) return -2;
    return e.exp ? e.exp - this.clock() : -1;
  }

  private sweep() {
    const now = this.clock();
    for (const [k, e] of this.m) if (e.exp && e.exp <= now) this.m.delete(k);
  }
}

// ---------------------------------------------------------------- Redis

const INCR_WITH_TTL = `local v = redis.call('INCR', KEYS[1])
if v == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return v`;

export class RedisKv implements Kv {
  readonly backend = 'redis' as const;

  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'moida:',
  ) {}

  private k = (key: string) => this.prefix + key;

  async get(key: string) {
    return this.redis.get(this.k(key));
  }

  async set(key: string, value: string, opts: { pxMs?: number; nx?: boolean } = {}) {
    const args: (string | number)[] = [];
    if (opts.pxMs) args.push('PX', Math.max(1, Math.round(opts.pxMs)));
    if (opts.nx) args.push('NX');
    const r = await this.redis.call('SET', this.k(key), value, ...args);
    return r === 'OK';
  }

  async del(key: string) {
    await this.redis.del(this.k(key));
  }

  async incr(key: string, pxMsIfNew: number) {
    return Number(await this.redis.eval(INCR_WITH_TTL, 1, this.k(key), Math.max(1, Math.round(pxMsIfNew))));
  }

  async pttl(key: string) {
    return this.redis.pttl(this.k(key));
  }
}

// ---------------------------------------------------------------- Redis 장애 대비

/** Redis 명령이 실패하면 메모리로 대신한다 (요청 수 제한·캐시가 잠시 서버별로 따로 세어질 뿐, 서비스는 계속) */
export class ResilientKv implements Kv {
  readonly backend = 'redis' as const;
  private fallback = new MemoryKv();
  private lastWarn = 0;
  healthy = true;

  constructor(private readonly primary: Kv) {}

  private async run<T>(fn: (kv: Kv) => Promise<T>): Promise<T> {
    try {
      const r = await fn(this.primary);
      this.healthy = true;
      return r;
    } catch (err) {
      this.healthy = false;
      if (Date.now() - this.lastWarn > 60_000) {
        this.lastWarn = Date.now();
        console.error(`[kv] Redis 명령 실패 — 잠시 메모리로 대신합니다: ${err instanceof Error ? err.message : err}`);
      }
      return fn(this.fallback);
    }
  }

  get(key: string) {
    return this.run((kv) => kv.get(key));
  }
  set(key: string, value: string, opts?: { pxMs?: number; nx?: boolean }) {
    return this.run((kv) => kv.set(key, value, opts));
  }
  del(key: string) {
    return this.run((kv) => kv.del(key));
  }
  incr(key: string, pxMsIfNew: number) {
    return this.run((kv) => kv.incr(key, pxMsIfNew));
  }
  pttl(key: string) {
    return this.run((kv) => kv.pttl(key));
  }
}

export interface KvHandle {
  kv: Kv;
  /** 대시보드 표시용 */
  status(): { backend: 'redis' | 'memory'; healthy: boolean };
  close(): Promise<void>;
}

export function createKv(redisUrl: string): KvHandle {
  if (!redisUrl) {
    const kv = new MemoryKv();
    return { kv, status: () => ({ backend: 'memory', healthy: true }), close: async () => undefined };
  }
  // 명령이 오래 매달리지 않도록: 연결이 없으면 바로 실패 → ResilientKv가 메모리로 대신
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 3000 });
  redis.on('error', () => undefined);   // 로그는 ResilientKv가 1분에 한 번만
  const kv = new ResilientKv(new RedisKv(redis));
  return {
    kv,
    status: () => ({ backend: 'redis', healthy: kv.healthy && redis.status === 'ready' }),
    close: async () => {
      redis.disconnect();
    },
  };
}
