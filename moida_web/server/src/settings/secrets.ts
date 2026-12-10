// 비밀값 (API 키, SMTP 비밀번호) — 관리자 콘솔에서 관리, DB에 AES-256-GCM으로 저장.
// 평문은 서버 메모리에서만 쓰고, 관리자 화면에는 끝 4자리만 보여 준다.

import { eq } from 'drizzle-orm';
import type { DB } from '../db/client';
import { secrets } from '../db/schema';
import { last4, seal, unseal } from '../lib/crypto';
import type { Env } from '../env';

export const SECRET_DEFS = [
  { name: 'DATA_GO_KR_KEY', label: '공공데이터포털 인증키', help: '서울 버스 도착(서울특별시_정류소정보조회 서비스 활용신청 필요). Encoding·Decoding 키 어느 쪽이든 됨' },
  { name: 'SEOUL_OPEN_DATA_KEY', label: '서울 실시간 지하철 인증키', help: '서울 열린데이터광장의 "실시간 지하철 인증키" (일반 인증키와 다름)' },
  { name: 'KAKAO_REST_KEY', label: '카카오 REST API 키', help: '장소·정류장 검색 (카카오 로컬)' },
  { name: 'NEIS_KEY', label: 'NEIS 교육정보 인증키', help: '점심 메뉴(학교 급식) 검색·식단. 없어도 되지만 한 번에 5건까지만 받아요. open.neis.go.kr에서 무료 발급' },
  { name: 'SMTP_PASS', label: 'SMTP 비밀번호', help: '메일 발송 계정 비밀번호' },
  { name: 'FCM_SERVICE_ACCOUNT', label: 'FCM 서비스 계정 키 (JSON)', help: 'Firebase 콘솔 > 프로젝트 설정 > 서비스 계정 > 새 비공개 키 생성으로 받은 JSON 파일 내용 전체' },
] as const;

export type SecretName = (typeof SECRET_DEFS)[number]['name'];
export const isSecretName = (s: string): s is SecretName => SECRET_DEFS.some((d) => d.name === s);

/** 어댑터 등 읽기만 하는 쪽이 쓰는 인터페이스 */
export interface SecretReader {
  get(name: SecretName): Promise<string>;
}

export interface SecretInfo {
  name: SecretName;
  label: string;
  help: string;
  isSet: boolean;
  last4: string | null;
  updatedAt: Date | null;
}

const CACHE_MS = 30_000;

export class SecretStore implements SecretReader {
  private cache = new Map<string, { value: string; at: number }>();

  constructor(private readonly db: DB, private readonly key: Buffer) {}

  async get(name: SecretName): Promise<string> {
    const hit = this.cache.get(name);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const [row] = await this.db.select().from(secrets).where(eq(secrets.name, name)).limit(1);
    const value = row ? unseal(row, this.key) : '';
    this.cache.set(name, { value, at: Date.now() });
    return value;
  }

  async set(name: SecretName, value: string, adminId: string | null): Promise<void> {
    const sealed = seal(value, this.key);
    const row = { name, ...sealed, keyVersion: 1, last4: last4(value), updatedBy: adminId, updatedAt: new Date() };
    await this.db.insert(secrets).values(row).onConflictDoUpdate({ target: secrets.name, set: row });
    this.cache.delete(name);
  }

  async remove(name: SecretName): Promise<void> {
    await this.db.delete(secrets).where(eq(secrets.name, name));
    this.cache.delete(name);
  }

  async list(): Promise<SecretInfo[]> {
    const rows = await this.db.select({ name: secrets.name, last4: secrets.last4, updatedAt: secrets.updatedAt }).from(secrets);
    return SECRET_DEFS.map((d) => {
      const r = rows.find((x) => x.name === d.name);
      return { ...d, isSet: !!r, last4: r?.last4 ?? null, updatedAt: r?.updatedAt ?? null };
    });
  }

  /** 첫 배포: DB에 값이 없을 때만 .env의 SEED_* 값을 옮겨 담는다 */
  async seedFromEnv(env: Env): Promise<SecretName[]> {
    const seeds: [SecretName, string][] = [
      ['DATA_GO_KR_KEY', env.SEED_DATA_GO_KR_KEY],
      ['SEOUL_OPEN_DATA_KEY', env.SEED_SEOUL_OPEN_DATA_KEY],
      ['KAKAO_REST_KEY', env.SEED_KAKAO_REST_KEY],
      ['SMTP_PASS', env.SEED_SMTP_PASS],
      ['FCM_SERVICE_ACCOUNT', env.SEED_FCM_SERVICE_ACCOUNT],
    ];
    const done: SecretName[] = [];
    for (const [name, value] of seeds) {
      if (!value) continue;
      const [row] = await this.db.select({ name: secrets.name }).from(secrets).where(eq(secrets.name, name)).limit(1);
      if (row) continue;
      await this.set(name, value, null);
      done.push(name);
    }
    return done;
  }
}
