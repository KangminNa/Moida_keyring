# MOIDA KEY 서버 ERD

- 기준: `moida_web/server/src/db/schema.ts` (2026-12-05). 스키마를 바꾸면 이 문서도 같이 고친다.
- 설계 배경: [APP_DESIGN.md](APP_DESIGN.md) §7, [ARCHITECTURE.md](ARCHITECTURE.md) D8 — **키링이 계정**, 키링당 폰 1대, 이메일은 연락처(필수·인증)

## 1. 전체 그림

```mermaid
erDiagram
    keyrings ||--o{ keyring_sessions : "세션 (살아 있는 건 1개)"
    phones   ||--o{ keyring_sessions : "접속한 폰"
    keyrings ||--o{ installed_functions : "설치한 기능"
    keyrings ||--o{ agreements : "약관 동의 기록"
    keyrings ||--o{ email_codes : "이메일 인증 코드"
    keyrings |o--o{ inquiries : "문의 (키링 삭제 시 null)"
    inquiries ||--o{ inquiry_messages : "답변"
    functions ||--o{ function_versions : "버전"
    admins ||--o{ admin_sessions : "로그인 세션"
    notices ||--o{ notice_reads : "읽음"
    keyrings ||--o{ notice_reads : "읽은 알림"

    keyrings {
        uuid id PK
        text serial UK "칩 고유 번호"
        text claim_secret_hash "공장 초기화 때 바뀌는 비밀값의 해시"
        text name
        text email "연락처 (인증 후 저장)"
        timestamptz email_verified_at
        bool marketing_opt_in
        timestamptz marketing_opt_in_at
        text hw_model
        text fw_version
        text display_type
        text status "active | suspended"
        timestamptz created_at
        timestamptz last_seen_at
    }
    phones {
        uuid id PK "앱이 만든 기기 UUID"
        text platform "android | ios | web"
        text app_version
        text push_token
        text push_platform
        timestamptz push_updated_at
        timestamptz created_at
        timestamptz last_seen_at
    }
    keyring_sessions {
        uuid id PK
        uuid keyring_id FK
        uuid phone_id FK
        text refresh_token_hash
        text previous_refresh_hash "재사용 감지용"
        timestamptz expires_at
        timestamptz rotated_at
        timestamptz revoked_at
        text revoke_reason "replaced | logout | admin | reset | reuse"
        timestamptz created_at
        timestamptz last_used_at
    }
    installed_functions {
        uuid id PK
        uuid keyring_id FK
        text function_id "카탈로그가 DB로 오면 FK"
        int function_version
        jsonb settings "정류장, 디데이 날짜 등"
        bool enabled
        smallint slot "키링 위젯 칸"
        int sort_order
        timestamptz created_at
        timestamptz updated_at
    }
    agreements {
        uuid id PK
        uuid keyring_id FK
        uuid phone_id
        text kind "terms | privacy | age14 | marketing"
        text version
        bool agreed
        timestamptz agreed_at
    }
    email_codes {
        uuid id PK
        uuid keyring_id FK
        text email "인증 중인 주소"
        text code_hash
        timestamptz expires_at
        smallint attempts
        timestamptz used_at
        timestamptz created_at
    }
    inquiries {
        bigserial id PK "문의 번호"
        uuid keyring_id FK
        uuid phone_id
        text email "보낼 당시 주소"
        text category
        text title
        text body
        jsonb context "앱·펌웨어 버전, 플랫폼"
        text status "open | in_progress | answered | closed"
        text admin_memo
        timestamptz created_at
        timestamptz updated_at
    }
    inquiry_messages {
        uuid id PK
        bigint inquiry_id FK
        text author "user | admin"
        uuid admin_id
        text body
        timestamptz emailed_at
        timestamptz created_at
    }
    functions {
        text id PK "slug"
        text name
        text category
        text status
        timestamptz created_at
    }
    function_versions {
        text function_id PK, FK
        int version PK
        jsonb definition "기능 정의서"
        text min_app_version
        timestamptz published_at
    }
    admins {
        uuid id PK
        text email UK
        text name
        text password_hash "scrypt"
        text role "owner | operator | viewer"
        text status "active | disabled"
        timestamptz created_at
        timestamptz last_login_at
    }
    admin_sessions {
        uuid id PK
        uuid admin_id FK
        text token_hash UK
        timestamptz expires_at
        text ip
        text user_agent
        timestamptz created_at
        timestamptz revoked_at
    }
    admin_audit_logs {
        bigserial id PK
        uuid admin_id
        text admin_email "관리자 삭제돼도 남도록"
        text action
        text target_type
        text target_id
        jsonb detail
        text ip
        timestamptz created_at
    }
    email_logs {
        uuid id PK
        text to
        text template
        text subject
        uuid keyring_id
        text status "sent | failed"
        text error
        smallint attempts
        timestamptz created_at
    }
    app_configs {
        text key PK "auth.app, inquiry, mail.templates …"
        jsonb value
        bool is_public
        uuid updated_by
        timestamptz updated_at
    }
    secrets {
        text name PK "DATA_GO_KR_KEY, SMTP_PASS …"
        text ciphertext "AES-256-GCM"
        text iv
        text tag
        smallint key_version
        text last4
        uuid updated_by
        timestamptz updated_at
    }
```

## 2. 묶음별 설명

### 사용자 쪽 (키링 = 계정)
| 테이블 | 역할 | 규칙 |
|---|---|---|
| `keyrings` | 회원. 데이터의 주인 | `serial` 유일. `claim_secret_hash`가 바뀌면(공장 초기화) 이전 데이터 삭제 후 새 주인 |
| `phones` | 앱 설치 1건 | 키링과 직접 연결하지 않고 세션으로 연결 |
| `keyring_sessions` | (키링, 폰) 로그인 세션 = refresh token | **`revoked_at IS NULL`인 행은 키링당 1개** (부분 유일 인덱스) → 새 폰이 등록하면 이전 세션 `replaced` |
| `installed_functions` | 키링에 설치한 기능과 설정 | `(keyring_id, slot)` 유일. 설정은 `settings` JSON 하나 (디데이도 여기). 서버가 이 목록으로 위젯을 만든다(`GET /widgets`). 마지막으로 만든 위젯은 KV `widget:last:<instanceId>`(1일)에 두고 갱신 실패 때 "갱신 실패" 표시로 다시 준다 |
| `agreements` | 약관 동의 기록 | 키링 초기화 때도 지우지 않음 (법정 보관) |
| `email_codes` | 이메일 인증 코드 | 코드는 해시만. 키링 초기화 때 삭제 |
| `inquiries` / `inquiry_messages` | 문의와 답변 | 키링이 삭제돼도 문의는 남음 (`keyring_id` → null) |

### 기능 카탈로그 (준비만)
`functions` / `function_versions` — 지금 카탈로그는 공용 코드(`shared/src/functions/catalog.ts`, 앱·서버 공용)에 있다. DB로 옮기면 `installed_functions(function_id, function_version)`에 FK를 건다.

### 운영 쪽
| 테이블 | 역할 | 규칙 |
|---|---|---|
| `admins` | 관리자 계정 (회원과 별도) | 이메일 유일, 비밀번호 scrypt |
| `admin_sessions` | 관리자 로그인 | 토큰은 해시만, 기본 8시간(설정) |
| `admin_audit_logs` | 감사 로그 | 지우는 API 없음. 관리자 이메일을 복사해 둠 |
| `app_configs` | 관리자 콘솔 설정값 | 키별 zod 스키마 검증 후 저장. `is_public`이면 `GET /config`로 앱에 공개 |
| `secrets` | API 키·SMTP 비밀번호 | 암호화 저장, 화면엔 `last4`만 |
| `email_logs` | 메일 발송 기록 | 받는 사람은 화면에서 가림 |
| `notices` | 관리자가 보내는 앱 알림 | 대상 `target`(전체/키링 목록 JSON), 게시 기간, "키링에도 표시" 문구. 상태 draft → published → archived. `send_push`면 게시할 때 FCM 푸시, `is_ad`면 광고 규칙(마케팅 동의자만·"(광고)"·금지 시간). 결과는 `push_result`·`pushed_at` |
| `notice_reads` | 키링별 읽음 표시 | (알림, 키링) 기본 키. 알림·키링 삭제 시 함께 삭제 |

### 정기 정리 (`src/jobs/cleanup.ts`, 관리자 화면 > 한도·보관)
매일 설정한 시각(한국 시간)에 한 번, 서버 여러 대여도 한 대만 실행. 오래 안 쓴 폰 삭제, 끝난 세션 기록 삭제, 오래 안 쓴 키링은 데이터 비우기, 쓴·만료된 인증 코드, 끝난 관리자 세션, 처리 끝난 문의, 메일 기록, 감사 로그, 내린 알림. 기간은 모두 `retention` 설정값.

## 3. 삭제 규칙 (FK)

| 지우는 것 | 같이 지워지는 것 |
|---|---|
| `keyrings` 행 (지금은 지우는 경로가 없음 — 보관 기간 정리 작업에서만) | `keyring_sessions`, `installed_functions`, `agreements`, `email_codes` / `inquiries.keyring_id`는 null |
| `phones` 행 | `keyring_sessions` |
| `inquiries` 행 | `inquiry_messages` |
| `admins` 행 | `admin_sessions` (감사 로그는 남음) |

사용자의 "키링 초기화"(`DELETE /keyrings/me`), 공장 초기화 후 재등록, 관리자의 "데이터 비우기"(`DELETE /admin/keyrings/:id`)는 모두 `keyrings` 행을 지우지 않고 **비운다**(`src/domain/keyring.ts` `resetKeyring`: 설치 기능·인증 코드·이메일 삭제, 세션 끊기). 약관 동의 기록과 문의를 보존하기 위해서다.

## 4. DB에 두지 않는 것

| 데이터 | 위치 |
|---|---|
| 어댑터 응답 캐시, 불러오기 잠금 | Redis (`REDIS_URL` 없으면 서버 메모리) — 키 `moida:cache:*`, `moida:lock:*` |
| 요청 수 제한 카운터 | Redis — `moida:rl:*` |
| 관리자 로그인 실패 횟수·잠금 | Redis — `moida:fail:*`, `moida:lock:*` |
| 첫 관리자 설정 코드 | Redis — `moida:setup:code` (24시간) |
| 알림 내용(카카오톡 등) | 저장하지 않음 |
| 앱 access token | 저장하지 않음 (서명으로 확인, 세션은 DB로 확인) |
| 사용자 본인의 API 키 | 기기 |
