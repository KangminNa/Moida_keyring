import { z } from 'zod';

// .env가 있으면 읽는다 (Node 21.7+). 배포 환경에서는 실제 환경변수를 쓴다.
try {
  process.loadEnvFile('.env');
} catch {
  // .env 없음
}

const bool = z
  .string()
  .default('false')
  .transform((v) => ['1', 'true', 'yes'].includes(v.trim().toLowerCase()));

/**
 * .env에는 서버를 띄우는 데 필요한 값만 둔다. API 키·SMTP·숫자 기준은 관리자 콘솔에서 관리한다.
 * 단, 관리자 접근 제한(포트·바인드 주소·IP 허용 목록)은 일부러 .env에 둔다:
 * 관리자 화면에서 잘못 저장해 스스로 접속을 막는 일을 피하기 위해서다.
 */
const schema = z.object({
  // ---- 앱 API (공개) ----
  PORT: z.coerce.number().int().default(8787),
  HOST: z.string().default('0.0.0.0'),
  /** 앱(WebView) 주소만 (쉼표로 구분) */
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173,https://appassets.androidplatform.net'),

  // ---- 관리자 API (비공개) ----
  ADMIN_PORT: z.coerce.number().int().default(8788),
  /** 기본 127.0.0.1 = 이 컴퓨터에서만 접속. 운영에서는 VPN·내부망 주소로만 연다 */
  ADMIN_HOST: z.string().default('127.0.0.1'),
  /** 관리자 화면 주소만. 브라우저는 localhost와 127.0.0.1을 다른 주소로 보므로 둘 다 */
  ADMIN_CORS_ORIGINS: z.string().default('http://localhost:5174,http://127.0.0.1:5174'),
  /** 관리자 API에 접속할 수 있는 IP (쉼표, CIDR 가능. 예: 10.0.0.0/8,203.0.113.7). 비우면 바인드 주소로만 제한 */
  ADMIN_ALLOWED_IPS: z.string().default(''),

  /** 리버스 프록시 뒤에 둘 때만 true: X-Forwarded-For로 클라이언트 IP를 판단 */
  TRUST_PROXY: bool,

  DATABASE_URL: z.string().default('postgres://moida:moida@localhost:5433/moida'),
  /** 캐시·요청 수 제한·로그인 잠금 저장소. 비우면 서버 메모리 (서버 한 대·개발용) */
  REDIS_URL: z.string().default(''),
  /** 비밀값 암호화 키 (32바이트 base64). 생성: openssl rand -base64 32 */
  SECRETS_MASTER_KEY: z.string().default(''),
  /** ⚠ 임시 테스트 게이트: admin = 관리자 계정으로 로그인한 폰만 앱 API 사용 (app-api/gate.ts). 출시 전에 지운다 */
  APP_GATE: z.enum(['off', 'admin']).default('off'),
  /** smtp | console (개발: 메일 대신 로그 출력) */
  MAIL_TRANSPORT: z.enum(['smtp', 'console']).default('console'),
  /** 첫 배포 때 DB로 옮길 초기값 (선택) */
  SEED_DATA_GO_KR_KEY: z.string().default(''),
  SEED_SEOUL_OPEN_DATA_KEY: z.string().default(''),
  SEED_KAKAO_REST_KEY: z.string().default(''),
  SEED_SMTP_PASS: z.string().default(''),
  SEED_FCM_SERVICE_ACCOUNT: z.string().default(''),
});

export const env = schema.parse(process.env);
export type Env = typeof env;

export const splitList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
