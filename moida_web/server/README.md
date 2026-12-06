# moida_web/server

API·어댑터·관리자 서버. Node.js + TypeScript + [Hono](https://hono.dev), DB는 PostgreSQL + [Drizzle ORM](https://orm.drizzle.team).

## 실행

`moida_web`에서 `npm run dev` 한 번이면 된다 (.env 준비 → DB → 마이그레이션 → 서버 + 관리자 화면). [../README.md](../README.md) 참고.

첫 관리자는 관리자 화면에서 만든다: 관리자가 없으면 서버 로그에 **설정 코드**가 찍히고, http://localhost:5174 의 초기 설정 화면에 그 코드를 넣어야 소유자 계정을 만들 수 있다(서버가 열려 있는 동안 남이 먼저 가져가지 못하게). 터미널에서 만들고 싶으면 `npm run admin:create -- --email … --name …`.

스키마(`src/db/schema.ts`)를 바꿨으면 `npm run db:generate`로 마이그레이션 파일을 만든 뒤 `npm run dev`(또는 `db:migrate`).

로그인 후 **환경설정 → API 키**에서 공공데이터포털·서울 열린데이터·카카오 키와 `SMTP_PASS`를, **환경설정 → 메일**에서 SMTP 서버·보내는 주소·운영 메일함을 넣는다. 실제 발송은 `.env`의 `MAIL_TRANSPORT=smtp`(기본 `console`은 서버 로그에 출력).

## .env에 두는 값 / 관리자 콘솔에서 관리하는 값

| `.env` (서버 기동) | 관리자 콘솔 (DB) |
|---|---|
| `PORT`, `DATABASE_URL`, `CORS_ORIGINS` | API 키 (AES-256-GCM 암호화, 끝 4자리만 표시) |
| `SECRETS_MASTER_KEY` (비밀값 암호화 키 — 잃어버리면 저장된 키를 못 읽음) | SMTP 서버·계정·비밀번호, 보내는 주소, 운영 메일함 |
| `MAIL_TRANSPORT` (`smtp` / `console`) | 어댑터 켜기/끄기·갱신 주기, 앱 원격 설정, 호출 한도 |
| `SEED_*` (선택: 첫 배포 때 DB가 비었으면 한 번 옮겨 담음) | 토큰·세션 유효 시간, 이메일 인증 코드 규칙, 관리자 로그인 잠금·비밀번호 길이 |
| | 약관 버전·필수 항목, 문의 종류·글자 수·하루 한도, 메일 문구(제목·본문), 보관 기간, 설치 기능 개수 |

숫자·문구 기준을 새로 만들 때는 코드에 박지 말고 `src/settings/configs.ts`의 `CONFIG_DEFS`에 기본값·설명과 함께 추가한다. 관리자 화면이 자동으로 편집 폼을 만든다.

콘솔에서 바꾼 값은 서버 재시작 없이 30초 안에 반영된다.

## 구조

```
src/
├── index.ts            서버 시작 (DB·설정·메일 연결, SEED_* 옮기기)
├── app.ts              공개 라우트: /health, /config, /adapters/:name + /admin·앱 API 연결
├── app-api/
│   ├── session.ts      앱 세션: 키링당 1개, access token(서명) + refresh token(교체·재사용 감지)
│   └── routes.ts       키링 등록(=로그인), 토큰 갱신·로그아웃, 내 키링, 이메일 인증, 설치 기능 동기화, 문의
├── env.ts              .env 검증
├── cache.ts            어댑터 캐시: TTL, 동시 요청 합치기(서버 안 + 서버 사이 잠금), 장애 시 이전 값
├── infra/kv.ts         짧은 상태 저장소: Redis(REDIS_URL) 또는 메모리. Redis 장애 시 메모리로 대신
├── adapters/           외부 API 하나 = 어댑터 하나 (키는 관리자 콘솔 값 사용)
├── admin/
│   ├── auth.ts         관리자 로그인(이메일+비밀번호), 세션, 권한, 감사 로그, 실패 잠금
│   └── routes.ts       /admin/* (대시보드, 회원(키링), 문의, 환경설정, 메일, 감사 로그, 관리자 계정)
├── settings/
│   ├── secrets.ts      비밀값 저장소 (암호화)
│   └── configs.ts      설정값 저장소 (키별 zod 스키마·기본값)
├── mail/               SMTP 발송(nodemailer)·발송 기록·본문
├── lib/crypto.ts       scrypt 비밀번호, 토큰, AES-GCM
├── lib/token.ts        앱 access token 서명 (마스터 키에서 HKDF로 파생)
└── db/                 스키마(docs/APP_DESIGN.md §7)·연결
scripts/create-admin.ts 첫 관리자 만들기
```

## 보안 구성

| 항목 | 내용 |
|---|---|
| **서버 두 개** | 앱 API `:8787`(공개)과 관리자 API `:8788`(비공개)을 다른 포트로 띄운다. 공개 서버에는 `/admin` 경로가 아예 없다 |
| 관리자 접근 제한 | 관리자 서버는 기본 `127.0.0.1`에서만 열린다. 운영에서는 VPN·내부망 주소로 `ADMIN_HOST`를 정하고 `ADMIN_ALLOWED_IPS`(CIDR 가능)로 한 번 더 제한. 이 값들은 일부러 `.env`에만 둔다(관리자 화면에서 잘못 저장해 잠기는 일 방지) |
| 클라이언트 IP | 기본은 실제 접속 주소. `X-Forwarded-For`는 `TRUST_PROXY=true`(리버스 프록시 뒤)일 때만 믿는다 — 헤더 위조로 IP 제한·요청 수 제한을 피하지 못하게 |
| CORS | 앱 API는 앱 주소(`CORS_ORIGINS`)만, 관리자 API는 관리자 화면 주소(`ADMIN_CORS_ORIGINS`)만 |
| 요청 수 제한 | 앱 API 전체 IP당 분당 N회, 키링 등록은 따로 더 좁게 (관리자 화면 > 한도·보관) |
| 요청 크기 | 본문 최대 크기 제한 (관리자 화면 > 한도·보관) |
| 보안 헤더 | 다른 사이트에 끼워 넣기 금지, MIME 추측 금지, Referrer 없음, HSTS. 관리자 쪽은 검색 제외·캐시 금지 추가 |
| 오류·로그 | 500 응답에 내부 내용을 넣지 않고, 로그에는 쿼리 값(이메일 등)을 남기지 않는다 |
| 정보 노출 | 공개 `/health`는 상태만. 키링 등록 응답으로 serial 등록 여부를 알 수 없음 |

운영 배포 때 남은 일: HTTPS(리버스 프록시), 관리자 화면 정적 파일도 내부망에서만 제공, 관리자 토큰을 httpOnly 쿠키로(관리자 화면·API를 같은 주소로 묶을 때), 마스터 키 보관(KMS 등), DB 백업, 의존성 취약점 점검.

## 권한

| 역할 | 할 수 있는 것 |
|---|---|
| owner | 전부 + API 키 변경, 관리자 계정 관리, 감사 로그 |
| operator | 조회 + 키링 정지·세션 끊기·삭제, 문의 상태·답장, 설정값 변경, 테스트 메일 |
| viewer | 조회만 |

## 어댑터 (외부 데이터)

| 이름 | 원본 | 키 (관리자 화면 > API 키) | 캐시 단위 | 앱이 넘기는 값 |
|---|---|---|---|---|
| `weather` | Open-Meteo (키 없음, 비상업 무료) | — | 좌표(약 1km) | `loc` = "지역|위도,경도" |
| `bus-seoul` | 서울 버스 `getStationByUid` (XML) | `DATA_GO_KR_KEY` | 정류소 번호 | `arsId`(5자리), `route`("3412" 또는 "3412, 320") |
| `subway-seoul` | 서울 실시간 지하철 `realtimeStationArrival` (JSON) | `SEOUL_OPEN_DATA_KEY` | 역 이름 | `station`, `line`("2"), `dir`(방면) |

- **키 발급**: 공공데이터포털에서 "서울특별시_정류소정보조회 서비스" 활용 신청 → 인증키(Encoding/Decoding 아무거나). 서울 열린데이터광장에서 "실시간 지하철 인증키" 신청 (일반 인증키와 다름).
- 같은 정류장·역을 보는 사용자는 노선·방면이 달라도 캐시를 공유한다. 사용자별 노선·방면은 `select`가 골라 낸다.
- 관리자 화면 > 어댑터 > 출처를 **가짜 데이터**로 바꾸면 키 없이 동작한다 (개발·장애 대응).
- 호출은 앱 로그인(키링 세션)이 필요하고 키링별 하루 한도가 있다 (한도·보관 탭). 개발 중 끄려면 `adaptersRequireAuth`.
- 실제 응답 형식은 공개 문서 기준으로 맞췄고 예시 응답으로 테스트한다 (`src/adapters/adapters.test.ts`). 실제 키로 처음 호출할 때 결과를 확인할 것.

## 앱 알림 · 정리 작업 · 키 테스트

| 기능 | 위치 | 내용 |
|---|---|---|
| 앱 알림 | 관리자 화면 > 앱 알림, `src/notices/` | 작성 → 게시 → 앱이 주기적으로 받아 감(`GET /notices`), 읽음 표시. 대상(전체/키링), 게시 기간, "키링에도 표시" |
| 정리 작업 | 관리자 화면 > 한도·보관, `src/jobs/cleanup.ts` | 보관 기간 지난 데이터 정리. 매일 자동 + "지금 실행"(owner). 결과는 Redis에 기록 |
| API 키 연결 테스트 | 관리자 화면 > API 키 | 저장된 값 또는 저장 전 새 값으로 실제 API를 한 번 불러 확인 (값은 기록하지 않음) |

## 어댑터 추가

1. `src/adapters/<이름>.ts`에 `ServerAdapter` 구현. 필요한 키는 `requires`에 (`DATA_GO_KR_KEY` 등) — 콘솔에 없으면 503 `MISSING_KEY`.
2. `cacheKey`에는 조회 대상만 (사용자 정보 X → 캐시 공유). 사용자별 필터는 `select`.
3. `src/adapters/index.ts`에 등록. 이름은 front 카탈로그의 `fetch.adapter`와 같게.

## 다음 작업

- 경기도·다른 지역 버스 어댑터 (같은 출력 형식으로 `bus-gyeonggi` 등)
- 푸시 알림 (FCM/APNs): 네이티브 브릿지에서 푸시 토큰을 등록하면 `notices`에 "푸시로도 보내기"를 붙인다
- 보관 기간(retention)에 따른 정기 정리 작업
