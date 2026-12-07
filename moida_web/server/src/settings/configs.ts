// 설정값 (비밀이 아닌 값) — 관리자 콘솔에서 관리, DB app_configs에 JSON으로 저장.
// 코드에 숫자를 박지 않고 가능한 한 여기로 모은다. 키마다 zod 스키마·기본값·화면 표시용 설명이 있다.

import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { appConfigs } from '../db/schema';

const mailText = (subject: string, text: string) =>
  z.object({ subject: z.string().min(1).default(subject), text: z.string().min(1).default(text) }).prefault({});

const FOOTER = '\n\n—\nMOIDA KEY\n이 메일은 발신 전용입니다. 문의는 앱의 [설정 > 문의하기]를 이용해 주세요.';

export const CONFIG_DEFS = {
  // ---------------------------------------------------------------- 앱에 공개
  'app.remote': {
    label: '앱 원격 설정',
    group: 'app',
    isPublic: true,
    fields: {
      minAppVersion: '최소 앱 버전 (이보다 낮으면 업데이트 요구)',
      notice: '공지 배너',
      maintenance: '점검 모드',
      features: '기능 플래그',
      noticePollMinutes: '앱이 새 알림을 확인하는 주기(분)',
    },
    schema: z.object({
      minAppVersion: z.string().default('0.0.0'),
      notice: z.object({ text: z.string(), level: z.enum(['info', 'warn']) }).nullable().default(null),
      maintenance: z.object({ on: z.boolean(), message: z.string() }).default({ on: false, message: '' }),
      features: z.record(z.string(), z.boolean()).default({}),
      noticePollMinutes: z.number().int().min(1).max(1440).default(5),
    }),
  },
  terms: {
    label: '약관',
    group: 'app',
    isPublic: true,
    fields: {
      version: '약관 버전 (바꾸면 앱이 다시 동의를 받음)',
      required: '필수 동의 항목 (terms, privacy, age14, marketing 중)',
      termsUrl: '이용약관 주소',
      privacyUrl: '개인정보 처리방침 주소',
    },
    schema: z.object({
      version: z.string().min(1).default('2026-12'),
      required: z.array(z.enum(['terms', 'privacy', 'age14', 'marketing'])).default(['terms', 'privacy', 'age14']),
      termsUrl: z.string().default(''),
      privacyUrl: z.string().default(''),
    }),
  },

  // ---------------------------------------------------------------- 인증·보안
  'auth.app': {
    label: '앱 로그인(키링 세션)',
    group: 'auth',
    isPublic: false,
    fields: {
      accessTokenMinutes: 'Access token 유효 시간(분)',
      refreshTokenDays: 'Refresh token 유효 기간(일). 쓸 때마다 새로 발급',
      notifyNewDevice: '다른 폰이 키링을 이어받으면 이메일 알림',
    },
    schema: z.object({
      accessTokenMinutes: z.number().int().min(1).max(1440).default(15),
      refreshTokenDays: z.number().int().min(1).max(365).default(90),
      notifyNewDevice: z.boolean().default(true),
    }),
  },
  'auth.emailCode': {
    label: '이메일 인증 코드',
    group: 'auth',
    isPublic: false,
    fields: {
      length: '코드 자릿수',
      ttlMinutes: '유효 시간(분)',
      resendSeconds: '재전송 대기(초)',
      maxAttempts: '틀릴 수 있는 횟수 (넘으면 새 코드 필요)',
      dailyLimit: '키링당 하루 발송 한도',
    },
    schema: z.object({
      length: z.number().int().min(4).max(10).default(6),
      ttlMinutes: z.number().int().min(1).max(120).default(10),
      resendSeconds: z.number().int().min(0).max(3600).default(60),
      maxAttempts: z.number().int().min(1).max(20).default(5),
      dailyLimit: z.number().int().min(1).max(100).default(10),
    }),
  },
  'auth.admin': {
    label: '관리자 로그인',
    group: 'auth',
    isPublic: false,
    fields: {
      sessionHours: '로그인 유지 시간(시간)',
      maxFails: '잠금까지 실패 횟수',
      lockMinutes: '잠금 시간(분)',
      passwordMinLength: '비밀번호 최소 길이',
      requestsPerMinute: '관리자 API: IP 하나가 1분에 보낼 수 있는 요청 수',
      suspiciousLimit: '이상 접근 차단: 실패 응답(401·403·404·429)이 몇 번 쌓이면 IP를 막을지',
      suspiciousWindowMinutes: '이상 접근 차단: 실패 응답을 세는 시간(분)',
      banMinutes: '이상 접근 차단: IP를 막는 시간(분)',
    },
    schema: z.object({
      sessionHours: z.number().int().min(1).max(168).default(8),
      maxFails: z.number().int().min(1).max(50).default(5),
      lockMinutes: z.number().int().min(1).max(1440).default(10),
      passwordMinLength: z.number().int().min(8).max(64).default(10),
      requestsPerMinute: z.number().int().min(30).max(10000).default(300),
      suspiciousLimit: z.number().int().min(5).max(1000).default(30),
      suspiciousWindowMinutes: z.number().int().min(1).max(1440).default(10),
      banMinutes: z.number().int().min(1).max(10080).default(60),
    }),
  },

  // ---------------------------------------------------------------- 문의
  inquiry: {
    label: '문의',
    group: 'inquiry',
    isPublic: true,
    fields: {
      categories: '문의 종류 (id·이름)',
      titleMaxLength: '제목 최대 글자 수',
      bodyMaxLength: '내용 최대 글자 수',
      dailyLimitPerKeyring: '키링당 하루 문의 수',
      forwardToSupport: '운영 메일함으로 전달',
      sendReceipt: '사용자에게 접수 확인 메일',
      requireVerifiedEmail: '이메일 인증을 마친 키링만 문의 가능',
    },
    schema: z.object({
      categories: z
        .array(z.object({ id: z.string().regex(/^[a-z][a-z0-9_]*$/), label: z.string().min(1) }))
        .min(1)
        .default([
          { id: 'question', label: '문의' },
          { id: 'feature', label: '기능 요청' },
          { id: 'bug', label: '오류 신고' },
        ]),
      titleMaxLength: z.number().int().min(10).max(500).default(100),
      bodyMaxLength: z.number().int().min(100).max(50000).default(5000),
      dailyLimitPerKeyring: z.number().int().min(1).max(1000).default(10),
      forwardToSupport: z.boolean().default(true),
      sendReceipt: z.boolean().default(true),
      requireVerifiedEmail: z.boolean().default(true),
    }),
  },

  // ---------------------------------------------------------------- 메일
  'mail.smtp': {
    label: '메일 (SMTP)',
    group: 'mail',
    isPublic: false,
    fields: {
      host: 'SMTP 호스트',
      port: '포트',
      secure: 'TLS로 바로 연결(465)',
      user: '계정',
      from: '보내는 주소',
      supportInbox: '운영 메일함 (문의 받을 곳)',
      retries: '실패 시 재시도 횟수',
    },
    schema: z.object({
      host: z.string().default(''),
      port: z.number().int().min(1).max(65535).default(587),
      secure: z.boolean().default(false),
      user: z.string().default(''),
      from: z.string().default(''),
      supportInbox: z.string().default(''),
      retries: z.number().int().min(1).max(10).default(3),
    }),
  },
  'mail.templates': {
    label: '메일 문구',
    group: 'mail',
    isPublic: false,
    fields: {
      verifyCode: '이메일 인증 코드 — {{code}}, {{minutes}}',
      newDevice: '새 기기에서 키링 등록 — {{keyringName}}, {{platform}}, {{time}}',
      inquiryReceived: '문의 접수 확인 (사용자) — {{id}}, {{title}}, {{body}}',
      inquiryForward: '문의 전달 (운영 메일함) — {{id}}, {{category}}, {{title}}, {{body}}, {{email}}, {{keyringId}}, {{context}}',
      inquiryReply: '문의 답변 (사용자) — {{id}}, {{title}}, {{reply}}',
      test: '테스트 메일',
    },
    schema: z.object({
      verifyCode: mailText(
        '[MOIDA KEY] 이메일 인증 코드 {{code}}',
        '인증 코드: {{code}}\n\n앱에 이 코드를 입력해 주세요. {{minutes}}분 동안 유효합니다.\n요청하지 않았다면 이 메일은 무시해도 됩니다.' + FOOTER,
      ),
      newDevice: mailText(
        '[MOIDA KEY] 새 기기에서 키링이 등록되었습니다',
        '"{{keyringName}}" 키링이 새 기기({{platform}})에서 등록되었습니다. ({{time}})\n이전 기기의 연결은 끊어졌습니다.\n\n본인이 한 것이 아니라면 키링 버튼을 10초 길게 눌러 공장 초기화해 주세요.' + FOOTER,
      ),
      inquiryReceived: mailText(
        '[MOIDA KEY] 문의 #{{id}} 접수: {{title}}',
        '문의가 접수되었습니다. 답변은 이 이메일로 보내 드립니다.\n\n— 문의 #{{id}} "{{title}}"\n{{body}}' + FOOTER,
      ),
      inquiryForward: mailText(
        '[문의 #{{id}}][{{category}}] {{title}}',
        '{{body}}\n\n—\n보낸 사람: {{email}}\n키링: {{keyringId}}\n{{context}}\n\n이 메일에 답장하면 사용자에게 갑니다. 처리 상태는 관리자 콘솔에서 바꿔 주세요.',
      ),
      inquiryReply: mailText(
        '[MOIDA KEY] 문의 #{{id}} 답변: {{title}}',
        '문의하신 내용에 답변드립니다.\n\n{{reply}}\n\n— 문의 #{{id}} "{{title}}"' + FOOTER,
      ),
      test: mailText('[MOIDA KEY] 테스트 메일', '관리자 콘솔에서 보낸 테스트 메일입니다. 이 메일이 받은편지함에 왔다면 SMTP 설정이 정상입니다.' + FOOTER),
    }),
  },

  // ---------------------------------------------------------------- 푸시 (FCM)
  push: {
    label: '푸시 알림 (FCM)',
    group: 'push',
    isPublic: false,
    fields: {
      enabled: '푸시 보내기 (끄면 앱 알림 게시만 하고 푸시는 보내지 않음)',
      includeBody: '알림 본문을 푸시에 표시 (끄면 "새 알림이 있습니다"만 — 잠금 화면 노출 방지)',
      hiddenBodyText: '본문을 숨길 때 대신 보여 줄 문구',
      bodyMaxLength: '푸시 본문 최대 글자 수',
      androidChannelId: 'Android 알림 채널 ID (앱 코드와 같아야 함)',
      adQuietStartHour: '광고성 푸시 금지 시작 (한국 시간, 시)',
      adQuietEndHour: '광고성 푸시 금지 끝 (한국 시간, 시)',
      adOptOutText: '광고성 푸시 끝에 붙는 수신 거부 안내 (법적 필수)',
      concurrency: '동시에 보내는 요청 수',
    },
    schema: z.object({
      enabled: z.boolean().default(false),
      includeBody: z.boolean().default(true),
      hiddenBodyText: z.string().min(1).max(100).default('새 알림이 있습니다'),
      bodyMaxLength: z.number().int().min(10).max(500).default(100),
      androidChannelId: z.string().min(1).max(64).default('moida_notices'),
      adQuietStartHour: z.number().int().min(0).max(23).default(21),
      adQuietEndHour: z.number().int().min(0).max(23).default(8),
      adOptOutText: z.string().max(100).default('수신 거부: 앱 > 내 정보 > 마케팅 수신 끄기'),
      concurrency: z.number().int().min(1).max(100).default(20),
    }),
  },

  // ---------------------------------------------------------------- 어댑터·한도·보관
  adapters: {
    label: '어댑터',
    group: 'adapters',
    isPublic: false,
    fields: {},
    schema: z
      .record(
        z.string(),
        z.object({
          enabled: z.boolean().default(true),
          source: z.enum(['live', 'mock']).default('live'),
          ttlOverride: z.number().int().positive().nullable().default(null),
        }),
      )
      .default({}),
  },
  limits: {
    label: '한도',
    group: 'limits',
    isPublic: false,
    fields: {
      adapterCallsPerKeyringPerDay: '키링 하나가 하루(한국 시간 자정 기준)에 어댑터를 부를 수 있는 횟수',
      maxInstalledFunctions: '키링당 설치 기능 최대 개수 (키링 위젯 칸 수 이하)',
      settingsMaxBytes: '기능 하나의 설정값 최대 크기(바이트)',
      keyringNameMaxLength: '키링 이름 최대 글자 수',
      publicRequestsPerMinute: '앱 API: IP 하나가 1분에 보낼 수 있는 요청 수',
      claimPerMinutePerIp: '키링 등록: IP 하나가 1분에 시도할 수 있는 횟수',
      lookupPerMinute: '버스·지하철 검색(설정 화면): 키링 하나가 1분에 검색할 수 있는 횟수',
      requestBodyMaxKb: '요청 본문 최대 크기(KB)',
      adaptersRequireAuth: '어댑터(버스·지하철·날씨) 호출에 앱 로그인 필요 — 끄면 누구나 호출 가능(개발용)',
    },
    schema: z.object({
      adapterCallsPerKeyringPerDay: z.number().int().positive().default(5000),
      maxInstalledFunctions: z.number().int().min(1).max(32).default(8),
      settingsMaxBytes: z.number().int().min(256).max(65536).default(4096),
      keyringNameMaxLength: z.number().int().min(4).max(100).default(20),
      publicRequestsPerMinute: z.number().int().min(10).max(100000).default(120),
      claimPerMinutePerIp: z.number().int().min(1).max(1000).default(10),
      lookupPerMinute: z.number().int().min(5).max(1000).default(30),
      requestBodyMaxKb: z.number().int().min(8).max(10240).default(64),
      adaptersRequireAuth: z.boolean().default(true),
    }),
  },
  retention: {
    label: '보관 기간',
    group: 'limits',
    isPublic: false,
    fields: {
      phoneInactiveDays: '접속 없는 폰 세션 삭제(일)',
      keyringInactiveDays: '접속 없는 키링 데이터 삭제(일)',
      inquiryKeepDays: '처리 끝난 문의 보관(일)',
      emailLogKeepDays: '메일 발송 기록 보관(일)',
      auditLogKeepDays: '감사 로그 보관(일)',
      endedSessionKeepDays: '끊긴·만료된 로그인 세션 기록 보관(일)',
      archivedNoticeKeepDays: '보관 처리한 알림 보관(일)',
      cleanupEnabled: '정리 작업 자동 실행',
      cleanupHourKst: '정리 작업 실행 시각 (한국 시간, 0~23시)',
    },
    schema: z.object({
      phoneInactiveDays: z.number().int().min(7).default(180),
      keyringInactiveDays: z.number().int().min(30).default(365),
      inquiryKeepDays: z.number().int().min(30).default(365),
      emailLogKeepDays: z.number().int().min(7).default(90),
      auditLogKeepDays: z.number().int().min(90).default(730),
      endedSessionKeepDays: z.number().int().min(1).default(30),
      archivedNoticeKeepDays: z.number().int().min(7).default(180),
      cleanupEnabled: z.boolean().default(true),
      cleanupHourKst: z.number().int().min(0).max(23).default(4),
    }),
  },
} as const;

export type ConfigKey = keyof typeof CONFIG_DEFS;
export type ConfigValue<K extends ConfigKey> = z.infer<(typeof CONFIG_DEFS)[K]['schema']>;
export const isConfigKey = (s: string): s is ConfigKey => s in CONFIG_DEFS;

export interface ConfigReader {
  get<K extends ConfigKey>(key: K): Promise<ConfigValue<K>>;
}

/** 저장 전 검증. 문제가 있으면 사람이 읽을 수 있는 메시지 */
export function validateConfig<K extends ConfigKey>(key: K, value: unknown): { ok: true; value: ConfigValue<K> } | { ok: false; error: string } {
  const r = CONFIG_DEFS[key].schema.safeParse(value);
  if (r.success) return { ok: true, value: r.data as ConfigValue<K> };
  return { ok: false, error: r.error.issues.map((i) => `${i.path.join('.') || '(값)'}: ${i.message}`).join(', ') };
}

/** 기본값 = 빈 객체를 스키마로 채운 값 (각 필드의 default가 들어감) */
export const configDefault = <K extends ConfigKey>(key: K): ConfigValue<K> => CONFIG_DEFS[key].schema.parse({}) as ConfigValue<K>;

const CACHE_MS = 30_000;

export class ConfigStore implements ConfigReader {
  private cache = new Map<string, { value: unknown; at: number }>();

  constructor(private readonly db: DB) {}

  async get<K extends ConfigKey>(key: K): Promise<ConfigValue<K>> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as ConfigValue<K>;
    const [row] = await this.db.select().from(appConfigs).where(eq(appConfigs.key, key)).limit(1);
    // 저장된 값이 스키마와 안 맞으면(스키마 변경 등) 기본값으로
    const parsed = row ? validateConfig(key, row.value) : null;
    const value = parsed?.ok ? parsed.value : configDefault(key);
    this.cache.set(key, { value, at: Date.now() });
    return value;
  }

  async set<K extends ConfigKey>(key: K, value: ConfigValue<K>, adminId: string | null): Promise<void> {
    const row = { key, value, isPublic: CONFIG_DEFS[key].isPublic, updatedBy: adminId, updatedAt: new Date() };
    await this.db.insert(appConfigs).values(row).onConflictDoUpdate({ target: appConfigs.key, set: row });
    this.cache.delete(key);
  }

  async all(): Promise<{ key: ConfigKey; label: string; group: string; isPublic: boolean; fields: Record<string, string>; value: unknown; updatedAt: Date | null }[]> {
    const rows = await this.db.select().from(appConfigs);
    return (Object.keys(CONFIG_DEFS) as ConfigKey[]).map((key) => {
      const r = rows.find((x) => x.key === key);
      const parsed = r ? validateConfig(key, r.value) : null;
      const def = CONFIG_DEFS[key];
      return {
        key,
        label: def.label,
        group: def.group,
        isPublic: def.isPublic,
        fields: def.fields as Record<string, string>,
        value: parsed?.ok ? parsed.value : configDefault(key),
        updatedAt: r?.updatedAt ?? null,
      };
    });
  }
}
