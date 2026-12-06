// 서버 DB 스키마 — docs/APP_DESIGN.md §7 (v3: 키링이 계정, 키링당 폰 1대, 이메일 필수)
// 변경 후: npm run db:generate → npm run db:migrate

import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow();
const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);

// ---------------------------------------------------------------- 사용자 쪽

/** 키링 = 계정(회원). 데이터의 주인 */
export const keyrings = pgTable(
  'keyrings',
  {
    id: id(),
    serial: text('serial').notNull(),
    claimSecretHash: text('claim_secret_hash').notNull(),   // 공장 초기화 때 바뀌는 비밀값의 해시
    name: text('name').notNull().default('내 키링'),
    email: text('email'),                                    // 등록 완료 시 필수 (인증 전에는 null 가능)
    emailVerifiedAt: ts('email_verified_at'),
    marketingOptIn: boolean('marketing_opt_in').notNull().default(false),
    marketingOptInAt: ts('marketing_opt_in_at'),
    hwModel: text('hw_model'),
    fwVersion: text('fw_version'),
    displayType: text('display_type'),                       // oled128x64 | lcd1602
    status: text('status').notNull().default('active'),     // active | suspended
    createdAt: createdAt(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('keyrings_serial_uq').on(t.serial), index('keyrings_email_idx').on(t.email)],
);

/** 앱 설치 1건 (기기 UUID) */
export const phones = pgTable('phones', {
  id: uuid('id').primaryKey(),                               // 앱이 만든 UUID
  platform: text('platform').notNull(),                      // android | ios | web
  appVersion: text('app_version'),
  pushToken: text('push_token'),                 // FCM 토큰. 알림 권한을 거부하거나 무효가 되면 null
  pushPlatform: text('push_platform'),           // android | ios
  pushUpdatedAt: ts('push_updated_at'),
  createdAt: createdAt(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
});

/** (키링, 폰) 세션 = refresh token. 키링당 살아 있는 세션은 1개 */
export const keyringSessions = pgTable(
  'keyring_sessions',
  {
    id: id(),
    keyringId: uuid('keyring_id').notNull().references(() => keyrings.id, { onDelete: 'cascade' }),
    phoneId: uuid('phone_id').notNull().references(() => phones.id, { onDelete: 'cascade' }),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    /** 직전 refresh token 해시. 이미 교체된 토큰이 다시 오면(탈취 의심) 세션을 끊는다 */
    previousRefreshHash: text('previous_refresh_hash'),
    expiresAt: ts('expires_at').notNull(),
    rotatedAt: ts('rotated_at'),
    revokedAt: ts('revoked_at'),
    revokeReason: text('revoke_reason'),                     // replaced | logout | admin | reset | reuse
    createdAt: createdAt(),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [
    uniqueIndex('keyring_sessions_one_active').on(t.keyringId).where(sql`${t.revokedAt} is null`),
    index('keyring_sessions_phone_idx').on(t.phoneId),
  ],
);

/** 약관 동의 기록 (법정 보관) */
export const agreements = pgTable(
  'agreements',
  {
    id: id(),
    keyringId: uuid('keyring_id').notNull().references(() => keyrings.id, { onDelete: 'cascade' }),
    phoneId: uuid('phone_id'),
    kind: text('kind').notNull(),                            // terms | privacy | age14 | marketing
    version: text('version').notNull(),
    agreed: boolean('agreed').notNull(),
    agreedAt: createdAt(),
  },
  (t) => [index('agreements_keyring_idx').on(t.keyringId)],
);

/** 이메일 인증 코드 */
export const emailCodes = pgTable('email_codes', {
  id: id(),
  keyringId: uuid('keyring_id').notNull().references(() => keyrings.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  attempts: smallint('attempts').notNull().default(0),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

/** 문의·요청·오류 신고 */
export const inquiries = pgTable(
  'inquiries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),    // 문의 번호
    keyringId: uuid('keyring_id').references(() => keyrings.id, { onDelete: 'set null' }),
    phoneId: uuid('phone_id'),
    email: text('email').notNull(),                          // 보낼 당시 이메일
    category: text('category').notNull(),                    // question | feature | bug
    title: text('title').notNull(),
    body: text('body').notNull(),
    context: jsonb('context').notNull().default({}),         // 앱·펌웨어 버전, 플랫폼 등
    status: text('status').notNull().default('open'),        // open | in_progress | answered | closed
    adminMemo: text('admin_memo'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('inquiries_status_idx').on(t.status, t.createdAt)],
);

export const inquiryMessages = pgTable('inquiry_messages', {
  id: id(),
  inquiryId: bigint('inquiry_id', { mode: 'number' }).notNull().references(() => inquiries.id, { onDelete: 'cascade' }),
  author: text('author').notNull(),                          // user | admin
  adminId: uuid('admin_id'),
  body: text('body').notNull(),
  emailedAt: ts('emailed_at'),
  createdAt: createdAt(),
});

/** 메일 발송 기록 */
export const emailLogs = pgTable(
  'email_logs',
  {
    id: id(),
    to: text('to').notNull(),
    template: text('template').notNull(),                    // verify_code | inquiry_received | ...
    subject: text('subject').notNull(),
    keyringId: uuid('keyring_id'),
    status: text('status').notNull(),                        // sent | failed
    error: text('error'),
    attempts: smallint('attempts').notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [index('email_logs_created_idx').on(t.createdAt)],
);

// ---------------------------------------------------------------- 기능

export const functions = pgTable('functions', {
  id: text('id').primaryKey(),                               // slug: bus-arrival
  name: text('name').notNull(),
  category: text('category').notNull(),
  status: text('status').notNull().default('active'),        // active | hidden
  createdAt: createdAt(),
});

export const functionVersions = pgTable(
  'function_versions',
  {
    functionId: text('function_id').notNull().references(() => functions.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    definition: jsonb('definition').notNull(),
    minAppVersion: text('min_app_version'),
    publishedAt: ts('published_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.functionId, t.version] })],
);

export const installedFunctions = pgTable(
  'installed_functions',
  {
    id: id(),
    keyringId: uuid('keyring_id').notNull().references(() => keyrings.id, { onDelete: 'cascade' }),
    functionId: text('function_id').notNull(),
    functionVersion: integer('function_version').notNull(),
    settings: jsonb('settings').notNull().default({}),
    enabled: boolean('enabled').notNull().default(true),
    slot: smallint('slot').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // 기능 카탈로그가 아직 앱 코드에 있어 function_versions FK는 카탈로그를 DB로 옮길 때 건다
  (t) => [index('installed_keyring_idx').on(t.keyringId), uniqueIndex('installed_keyring_slot_uq').on(t.keyringId, t.slot)],
);

// ---------------------------------------------------------------- 운영

/** 관리자 계정 (회원과 별도) */
export const admins = pgTable(
  'admins',
  {
    id: id(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull(),                            // owner | operator | viewer
    status: text('status').notNull().default('active'),     // active | disabled
    createdAt: createdAt(),
    lastLoginAt: ts('last_login_at'),
  },
  (t) => [uniqueIndex('admins_email_uq').on(t.email)],
);

/** 관리자 로그인 세션 (8시간) */
export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: id(),
    adminId: uuid('admin_id').notNull().references(() => admins.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [uniqueIndex('admin_sessions_token_uq').on(t.tokenHash)],
);

/** 감사 로그: 관리자의 모든 변경·민감 정보 조회 */
export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    adminId: uuid('admin_id'),
    adminEmail: text('admin_email'),
    action: text('action').notNull(),                        // secret.set, keyring.suspend, ...
    targetType: text('target_type'),
    targetId: text('target_id'),
    detail: jsonb('detail').notNull().default({}),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_created_idx').on(t.createdAt)],
);

/** 설정값 (어댑터, 앱 원격 설정, 메일 등). 비밀이 아닌 값 */
export const appConfigs = pgTable('app_configs', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  isPublic: boolean('is_public').notNull().default(false),   // GET /config로 앱에 내려주는지
  updatedBy: uuid('updated_by'),
  updatedAt: updatedAt(),
});

/** 비밀값 (API 키, SMTP 비밀번호). AES-256-GCM 암호화 */
export const secrets = pgTable('secrets', {
  name: text('name').primaryKey(),
  ciphertext: text('ciphertext').notNull(),                  // base64
  iv: text('iv').notNull(),                                  // base64
  tag: text('tag').notNull(),                                // base64 (GCM 인증 태그)
  keyVersion: smallint('key_version').notNull().default(1),
  last4: text('last4').notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------- 앱 알림 (관리자가 보냄)

/** 관리자가 작성하는 앱 알림. 앱이 열려 있을 때 받아 가고, 원하면 키링 화면에도 띄운다 (푸시는 네이티브 연동 후) */
export const notices = pgTable(
  'notices',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    level: text('level').notNull().default('info'),              // info | important
    /** {"type":"all"} | {"type":"keyrings","ids":["uuid",…]} */
    target: jsonb('target').notNull().default({ type: 'all' }),
    showOnKeyring: boolean('show_on_keyring').notNull().default(false),
    keyringText: text('keyring_text'),                          // 키링 화면용 짧은 문구
    sendPush: boolean('send_push').notNull().default(false),    // 게시할 때 푸시로도 (FCM)
    isAd: boolean('is_ad').notNull().default(false),            // 광고성: 마케팅 동의자만, "(광고)", 금지 시간 발송 불가
    pushResult: jsonb('push_result'),                           // {total,sent,failed,invalidRemoved,error?}
    pushedAt: ts('pushed_at'),
    status: text('status').notNull().default('draft'),           // draft | published | archived
    startsAt: ts('starts_at'),                                  // 없으면 게시 즉시
    endsAt: ts('ends_at'),                                      // 없으면 계속
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    publishedAt: ts('published_at'),
  },
  (t) => [index('notices_status_idx').on(t.status, t.publishedAt)],
);

/** 키링별 읽음 표시 */
export const noticeReads = pgTable(
  'notice_reads',
  {
    noticeId: bigint('notice_id', { mode: 'number' }).notNull().references(() => notices.id, { onDelete: 'cascade' }),
    keyringId: uuid('keyring_id').notNull().references(() => keyrings.id, { onDelete: 'cascade' }),
    readAt: ts('read_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.noticeId, t.keyringId] })],
);
