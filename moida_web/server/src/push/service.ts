// 푸시 발송 규칙 — 누구에게, 언제, 무엇을.
//   · 대상: 지금 로그인된(끊기지 않은) 폰 중 푸시 토큰이 있는 것. 키링 1개 = 폰 1대.
//   · 광고성: 마케팅 수신 동의 키링만, 제목 앞 "(광고)", 금지 시간(기본 21~8시, 한국 시간)에는 보내지 않음, 수신 거부 방법 안내.
//   · 무효 토큰(앱 삭제 등)은 지워서 다음부터 보내지 않음.
//   · 결과는 notices.push_result에 남겨 관리자 화면에서 본다.
// 설정은 전부 관리자 화면 > 환경설정 > 푸시.

import { and, eq, gt, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { DB } from '../db/client';
import { keyringSessions, keyrings, notices, phones } from '../db/schema';
import type { ConfigReader, ConfigValue } from '../settings/configs';
import type { SecretStore } from '../settings/secrets';
import { FcmClient, pool, type PushMessage } from './fcm';

export interface PushResult {
  at: string;
  total: number;
  sent: number;
  failed: number;
  invalidRemoved: number;
  /** 보내지 못한 이유 (설정 꺼짐, 키 없음, 금지 시간 등) */
  error?: string;
  /** 실패 사유 몇 개 (원인 파악용) */
  samples?: string[];
}

type Target = { type: 'all' } | { type: 'keyrings'; ids: string[] };

const kstHour = (d = new Date()) => (d.getUTCHours() + 9) % 24;

/** start~end(끝 미포함) 사이인지. 21~8처럼 자정을 넘는 구간도 처리. 같으면 금지 시간 없음 */
export function inQuietHours(hour: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

export function buildMessage(
  n: { id: number; title: string; body: string; isAd: boolean; showOnKeyring: boolean; keyringText: string | null },
  cfg: ConfigValue<'push'>,
): PushMessage {
  let body = cfg.includeBody ? n.body.replace(/\s+/g, ' ').trim() : cfg.hiddenBodyText;
  if (body.length > cfg.bodyMaxLength) body = `${body.slice(0, cfg.bodyMaxLength - 1)}…`;
  if (n.isAd && cfg.adOptOutText) body = `${body}\n${cfg.adOptOutText}`;
  return {
    title: n.isAd ? `(광고) ${n.title}` : n.title,
    body,
    androidChannelId: cfg.androidChannelId,
    data: {
      type: 'notice',
      noticeId: String(n.id),
      showOnKeyring: n.showOnKeyring ? '1' : '0',
      keyringText: n.keyringText ?? '',
    },
  };
}

export class PushService {
  private client: { raw: string; fcm: FcmClient } | null = null;

  constructor(
    private readonly db: DB,
    private readonly configs: ConfigReader,
    private readonly secrets: SecretStore,
  ) {}

  /** 저장된 서비스 계정으로 발송기 준비 (키가 바뀌면 새로 만든다) */
  private async fcm(): Promise<FcmClient> {
    const raw = await this.secrets.get('FCM_SERVICE_ACCOUNT');
    if (!raw) throw new Error('FCM 서비스 계정 키가 없습니다 (환경설정 > API 키).');
    if (this.client?.raw !== raw) this.client = { raw, fcm: new FcmClient(raw) };
    return this.client.fcm;
  }

  /** 보낼 폰 목록 */
  async tokensFor(target: Target, adOnly: boolean): Promise<{ phoneId: string; token: string }[]> {
    if (target.type === 'keyrings' && target.ids.length === 0) return [];
    const rows = await this.db
      .select({ phoneId: phones.id, token: phones.pushToken })
      .from(keyringSessions)
      .innerJoin(phones, eq(phones.id, keyringSessions.phoneId))
      .innerJoin(keyrings, eq(keyrings.id, keyringSessions.keyringId))
      .where(
        and(
          isNull(keyringSessions.revokedAt),
          gt(keyringSessions.expiresAt, new Date()),
          isNotNull(phones.pushToken),
          eq(keyrings.status, 'active'),
          adOnly ? eq(keyrings.marketingOptIn, true) : undefined,
          target.type === 'keyrings' ? inArray(keyrings.id, target.ids) : undefined,
        ),
      );
    // 같은 폰이 두 번 나오지 않게
    const seen = new Map<string, string>();
    for (const r of rows) if (r.token) seen.set(r.phoneId, r.token);
    return [...seen].map(([phoneId, token]) => ({ phoneId, token }));
  }

  private async deliver(list: { phoneId: string; token: string }[], msg: PushMessage, cfg: ConfigValue<'push'>): Promise<PushResult> {
    const res: PushResult = { at: new Date().toISOString(), total: list.length, sent: 0, failed: 0, invalidRemoved: 0 };
    const fcm = await this.fcm();
    const invalid: string[] = [];
    const samples = new Set<string>();
    await pool(list, cfg.concurrency, async ({ phoneId, token }) => {
      try {
        const r = await fcm.send(token, msg);
        if (r.ok) return void res.sent++;
        res.failed++;
        if (r.invalidToken) invalid.push(phoneId);
        else if (samples.size < 5) samples.add(r.error);
      } catch (err) {
        res.failed++;
        if (samples.size < 5) samples.add(err instanceof Error ? err.message.slice(0, 120) : String(err));
      }
    });
    if (invalid.length) {
      await this.db.update(phones).set({ pushToken: null, pushUpdatedAt: new Date() }).where(inArray(phones.id, invalid));
      res.invalidRemoved = invalid.length;
    }
    if (samples.size) res.samples = [...samples];
    return res;
  }

  /**
   * 알림 하나를 푸시로 보내고 결과를 기록한다.
   * force=false(게시할 때 자동)면 이미 보낸 알림은 건너뛴다. 다시 보내기는 force=true.
   */
  async sendNotice(id: number, force = false): Promise<PushResult | null> {
    const [n] = await this.db.select().from(notices).where(eq(notices.id, id)).limit(1);
    if (!n || !n.sendPush) return null;
    if (!force && n.pushedAt) return null;
    const cfg = await this.configs.get('push');
    const stop = (error: string): PushResult => ({ at: new Date().toISOString(), total: 0, sent: 0, failed: 0, invalidRemoved: 0, error });

    let result: PushResult;
    if (!cfg.enabled) result = stop('푸시가 꺼져 있습니다 (환경설정 > 푸시).');
    else if (n.status !== 'published') result = stop('게시 중인 알림만 보낼 수 있습니다.');
    else if (n.startsAt && n.startsAt > new Date()) result = stop('게시 시작 전입니다. 시작 시각 이후에 "푸시 다시 보내기"를 누르세요.');
    else if (n.isAd && inQuietHours(kstHour(), cfg.adQuietStartHour, cfg.adQuietEndHour))
      result = stop(`광고성 푸시 금지 시간입니다 (${cfg.adQuietStartHour}시~${cfg.adQuietEndHour}시). 이후에 다시 보내세요.`);
    else {
      try {
        const list = await this.tokensFor(n.target as Target, n.isAd);
        result = await this.deliver(list, buildMessage(n, cfg), cfg);
      } catch (err) {
        result = stop(err instanceof Error ? err.message.slice(0, 200) : String(err));
      }
    }
    await this.db
      .update(notices)
      .set({ pushResult: result, pushedAt: result.error ? n.pushedAt : new Date() })
      .where(eq(notices.id, id));
    console.log(`[push] notice #${id} ${result.error ?? `sent ${result.sent}/${result.total}`}`);
    return result;
  }

  /** 관리자 화면 테스트: 한 키링에 바로 보낸다 (금지 시간·마케팅 동의와 무관, 켜기/끄기와도 무관) */
  async sendTest(keyringId: string, title: string, body: string): Promise<PushResult> {
    const cfg = await this.configs.get('push');
    const list = await this.tokensFor({ type: 'keyrings', ids: [keyringId] }, false);
    if (list.length === 0) {
      return { at: new Date().toISOString(), total: 0, sent: 0, failed: 0, invalidRemoved: 0, error: '이 키링에 연결된 폰의 푸시 토큰이 없습니다 (앱에서 알림 권한을 허용했는지 확인).' };
    }
    const msg = buildMessage({ id: 0, title, body, isAd: false, showOnKeyring: false, keyringText: null }, { ...cfg, includeBody: true });
    msg.data = { type: 'test' };
    return this.deliver(list, msg, cfg);
  }
}

/** 토큰 하나를 실제로 보내지 않고 검사 (키 테스트용) */
export async function validateServiceAccount(raw: string): Promise<string> {
  const fcm = new FcmClient(raw);
  await fcm.accessToken();
  // 가짜 토큰으로 validate_only 호출: 프로젝트·권한이 맞으면 "토큰이 잘못됨" 오류가 온다
  const r = await fcm.send('moida-key-test-token', { title: 't', body: 't', data: {}, androidChannelId: 'test' }, true);
  if (r.ok || /INVALID_ARGUMENT|UNREGISTERED/.test(r.error)) return fcm.projectId;
  throw new Error(`FCM 발송 권한 확인 실패: ${r.error} (Firebase 콘솔에서 Cloud Messaging API(V1)가 켜져 있는지 확인)`);
}
