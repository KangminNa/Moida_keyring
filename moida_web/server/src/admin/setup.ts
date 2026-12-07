// 첫 관리자(owner) 설정 — 관리자 화면에서 한다.
// 관리자가 한 명도 없을 때만 열리고, 서버 로그에 찍힌 일회용 설정 코드가 있어야 한다.
// (서버가 열려 있는 동안 다른 사람이 먼저 owner를 가져가는 것을 막기 위해. Grafana·Jupyter와 같은 방식)

import { randomInt, timingSafeEqual } from 'node:crypto';
import { count, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { admins } from '../db/schema';
import { writeAudit } from './audit';
import { hashPassword } from '../lib/crypto';
import { MemoryKv, type Kv } from '../infra/kv';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 헷갈리는 0·O·1·I 제외

const normalize = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const KEY = 'setup:code';
const CODE_TTL_MS = 24 * 60 * 60 * 1000;

/** 코드는 Kv에 둔다: Redis면 서버 여러 대가 같은 코드를 쓰고, 재시작해도 같은 코드를 다시 출력한다 */
export class SetupGate {
  constructor(
    private readonly db: DB,
    private readonly kv: Kv = new MemoryKv(),
    private readonly log: (msg: string) => void = console.log,
  ) {}

  async needsSetup(): Promise<boolean> {
    const [{ n }] = await this.db.select({ n: count() }).from(admins);
    return n === 0;
  }

  /** 관리자가 없으면 설정 코드를 만들어(이미 있으면 그대로) 서버 로그에 출력한다 */
  async prepare(): Promise<void> {
    if (!(await this.needsSetup())) {
      await this.kv.del(KEY);
      return;
    }
    const fresh = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    const created = await this.kv.set(KEY, fresh, { pxMs: CODE_TTL_MS, nx: true });
    if (!created && this.printed) return;   // 이 서버가 이미 출력한 코드
    const code = created ? fresh : ((await this.kv.get(KEY)) ?? fresh);
    this.printed = true;
    const shown = `${code.slice(0, 4)}-${code.slice(4)}`;
    this.log(
      [
        '',
        '┌──────────────────────────────────────────────┐',
        '│  관리자 초기 설정이 필요합니다                │',
        `│  설정 코드: ${shown}                        │`,
        '│  관리자 화면(http://localhost:5174)에서 입력  │',
        '└──────────────────────────────────────────────┘',
        '',
      ].join('\n'),
    );
  }

  private printed = false;

  async verify(input: string): Promise<boolean> {
    const code = await this.kv.get(KEY);
    if (!code) return false;
    const a = Buffer.from(normalize(input));
    const b = Buffer.from(code);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /**
   * 첫 owner 생성. 동시에 두 요청이 와도 한 명만 만들어지도록 트랜잭션 잠금 안에서 다시 확인한다.
   * 성공하면 설정 코드는 사라진다.
   */
  async createOwner(input: { email: string; name: string; password: string; ip: string }): Promise<'created' | 'already'> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);
    const result = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(7101)`);
      const [{ n }] = await tx.select({ n: count() }).from(admins);
      if (n > 0) return 'already' as const;
      const [a] = await tx.insert(admins).values({ email, name: input.name.trim(), role: 'owner', passwordHash }).returning({ id: admins.id });
      await writeAudit(tx, { action: 'setup.owner_created', adminId: a.id, adminEmail: email, ip: input.ip });
      return 'created' as const;
    });
    if (result === 'created') await this.kv.del(KEY);
    return result;
  }
}
