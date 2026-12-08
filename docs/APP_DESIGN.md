# MOIDA KEY 앱 화면 · 키링 등록(=로그인) · 관리자 콘솔 설계

- 상태: **설계 v3 (2026-12-05), 확정 — 구현 전**. v2: 이메일·문의 추가 / v3: 키링 1대 = 폰 1대, API 키·SMTP는 관리자 콘솔에서 관리, 이메일 필수.
- 관련: [ARCHITECTURE.md](ARCHITECTURE.md) D8, [SERVER_ERD.md](SERVER_ERD.md), [SCREENS.md](SCREENS.md)(키링 화면)

---

## 1. 핵심: 키링이 계정이다 (D8 수정)

이메일·비밀번호 회원가입은 없다. **키링 등록이 곧 로그인**이다.

| | 내용 |
|---|---|
| 신원 | 키링(serial). 데이터의 주인도 키링 |
| 비밀번호 역할 | 키링 안의 **claim secret**. 키링을 실제로 들고 BLE 보안 연결(숫자 확인)을 해야만 읽을 수 있다 |
| 앱(폰) | 키링에 접근 권한을 받은 기기. **키링 하나에 폰 한 대.** 한 폰이 키링 여러 개는 가능 |
| 폰 교체·재설치 | 같은 키링을 다시 등록 → secret이 같으므로 설정 복원. **기존 폰의 세션은 끊기고 새 폰이 이어받는다** + 등록 이메일로 "새 기기에서 등록됨" 알림 |
| 양도·분실 대비 | 키링 공장 초기화(버튼 10초) → secret이 바뀜 → 다음 등록자는 새로 시작, 이전 설정·접근 권한 모두 삭제 |
| 앱 사용 조건 | 등록된 키링이 하나 이상 있어야 홈에 들어갈 수 있다 |
| **연락처** | **키링마다 이메일 1개 — 필수, 인증 필수.** 신원이 아니라 연락 수단: 인증 코드, 문의 답변, 서비스 공지. 같은 이메일로 키링 여러 개 가능 |

### 받아들이는 점
- 키링을 주운 사람도 연결·등록할 수 있다(= 그 키링의 설정을 볼 수 있다). 키링 화면에 이미 보이는 정보라 위험은 낮다. 필요하면 나중에 "앱 잠금 PIN" 옵션.
- 키링 없이는 앱을 쓸 수 없다. 개발 중에는 가상 키링을 등록 대상으로 쓴다. (출시 후 "둘러보기" 데모 모드는 별도 결정)
- 키링을 잃어버리면 그 설정도 잃는다. (설정 내보내기는 나중에)
- 이메일로 키링을 되찾을 수는 없다(이메일은 연락처일 뿐). 나중에 "이메일로 키링 묶기"가 필요하면 그때 계정 개념을 추가한다.

---

## 2. WebView 화면 목록

### 흐름

```
[시작] ─ 등록된 키링 세션 있음 ─▶ [홈]
   └─ 없음 ─▶ [환영·약관] ─▶ [준비] ─▶ [찾기] ─▶ [숫자 확인] ─┬─ 새 키링 ─▶ [이름·이메일] ─▶ [이메일 인증] ─▶ [완료] ─▶ [홈]
                                                            └─ 내가 쓰던 키링 ─▶ [복원 안내] ─▶ [홈]
[홈] ─▶ [기능 추가] ─▶ [기능 설정]
[홈] ─▶ [키링 목록] ─▶ [키링 추가 = 등록 흐름] / [키링 상세]
[홈] ─▶ [설정] ─▶ [이메일 변경] / [문의하기] / [내 문의]
```

### 화면

| ID | 화면 | 내용 | 이번 범위 |
|---|---|---|---|
| **R0** | 시작 | 저장된 세션 확인 → 홈 / 등록. 원격 설정(최소 앱 버전·공지·점검) 확인 | ● |
| **R1** | 환영·약관 | 서비스 소개 한 줄, 약관 동의(필수: 이용약관·개인정보 처리방침·만 14세 이상 / 선택: 마케팅 알림). 처음 한 번만 | ● |
| **R2** | 준비 | "키링을 켜고 폰 가까이 두세요", 블루투스 켜기·권한 요청 | ● |
| **R3** | 찾기 | 주변 `MOIDA-KEY` 목록(신호 세기 순, serial 뒷자리 표시), 다시 찾기 | ● |
| **R4** | 숫자 확인 | 키링 화면의 숫자와 앱의 숫자가 같은지 확인 → 보안 연결 → 서버 등록 | ● |
| **R5a** | 이름·이메일 (새 키링) | 이름(기본값 "내 키링"), 이메일, 광고성 정보 수신 동의(선택) | ● |
| **R5c** | 이메일 인증 | 6자리 코드(10분 유효), 재전송 60초 제한, 5회 틀리면 새 코드 | ● |
| **R5b** | 복원 안내 (등록된 적 있는 키링) | "이전 설정 N개를 불러왔어요", 등록된 이메일 일부 표시(`so***@example.com`) | ● |
| **R6** | 완료 | 새 키링이면 추천 기능 바로 추가(날씨·버스) 또는 건너뛰기 | ● |
| **H1** | 홈 | 선택된 키링의 화면 미리보기·연결 상태·위젯 목록 (기존 화면 확장) | ● 기존 |
| **F1** | 기능 추가 | 카탈로그 | 기존 |
| **F2** | 기능 설정 | 설정 폼 + 미리보기 | 기존 |
| **K1** | 키링 목록 | 내 키링들 전환, "키링 추가"(→ R2) | ○ 다음 |
| **K2** | 키링 상세 | 이름 변경, 펌웨어 정보, 키링 초기화, 이 폰에서 등록 해제 | ○ 다음 |
| **S1** | 설정 | 이메일 변경(재인증), 광고성 수신 동의 변경, 약관 보기, 버전, 앱 초기화 | ○ 다음 |
| **S3** | 문의하기 | 종류(문의·기능 요청·오류 신고), 제목, 내용. 앱·펌웨어 버전·키링 ID·플랫폼 자동 첨부(보내기 전 표시) | ● |
| **S4** | 내 문의 | 보낸 문의와 상태(접수·처리 중·답변 완료), 답변 내용 | ○ 다음 |
| **S2** | 개발자 옵션 | 데이터 소스(로컬 mock / 서버), 서버 주소, 가상 키링 공장 초기화 — 디버그 빌드만 | ○ 다음 |

이번 범위 **13개**(새 10 + 기존 3), 다음 단계 5개.

### 화면 이동
- 해시 라우팅(`#/register/scan` 등). Android 뒤로가기 → `history.back()`, 첫 화면이면 앱 종료(브릿지 `app.exit`).
- 등록 흐름 중간 이탈 시 확인창. R4 이후에는 뒤로가기로 되돌리지 않는다(이미 서버 등록됨).

---

## 3. 세션(인증) 설계

### 등록 = 세션 발급
`POST /keyrings/claim` 한 번으로 등록과 로그인을 같이 한다.

```json
요청 {
  "serial": "MK1-3F9A21",
  "claimSecret": "…(키링이 준 32바이트 base64)",
  "phone": { "id": "기기 UUID", "platform": "android", "appVersion": "0.1.0" },
  "keyring": { "hwModel": "esp32-oled", "fwVersion": "0.2.0", "display": "oled128x64" },
  "name": "내 키링",
  "agreements": [{ "kind": "terms", "version": "2026-12" }, { "kind": "privacy", "version": "2026-12" }, { "kind": "age14", "version": "1" }]
}
응답 { "keyringId": "…", "restored": true, "installedCount": 3, "accessToken": "…", "refreshToken": "…" }
```

| 서버 판단 | 결과 |
|---|---|
| 처음 보는 serial | 키링 생성, 이 폰에 세션 → 201, `restored: false` |
| 있는 serial, secret 같음, 같은 폰 | 재등록(앱 재설치 등) → 세션 새로 발급 → 200, `restored: true` |
| 있는 serial, secret 같음, **다른 폰** | 폰 교체 → **기존 폰 세션 폐기**, 새 폰에 세션 → 200, `restored: true` + 등록 이메일로 "새 기기에서 키링이 등록되었습니다(본인이 아니면 키링 공장 초기화)" 메일 |
| 있는 serial, secret 다름 | 실물 공장 초기화가 있었음 → **이전 세션 전부 폐기, 설치 기능 삭제**, secret 교체 → 201, `restored: false` |

### 토큰
| 토큰 | 수명 | 저장 | 비고 |
|---|---|---|---|
| Access token (JWT: keyring_id, phone_id) | 15분 | 메모리 | `Authorization: Bearer` |
| Refresh token | 90일, 사용 시 교체 | 지금 localStorage → 브릿지 생기면 Keystore/Keychain | 서버에는 해시만. 재사용 감지 시 그 세션 폐기 |

- 세션 단위 = (키링, 폰). **키링당 살아 있는 세션은 1개**(DB 제약). 폰이 키링을 여러 개 가지면 키링마다 토큰 쌍을 가진다.
- 기존 폰은 다음 API 호출 때 `401 SESSION_REPLACED`를 받고 "다른 기기에서 이 키링을 등록했어요" 화면으로 간다.
- claim secret은 **서버에 해시만**, 앱에는 저장하지 않는다(등록 때만 쓰고 버림).
- 소셜 로그인·이메일은 없음. 나중에 "여러 키링을 한 계정으로 묶기"가 필요하면 그때 계정을 추가한다.

### API
| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | `/keyrings/claim` | 등록 = 세션 발급 |
| POST | `/auth/refresh` | 토큰 갱신 |
| POST | `/auth/logout` | 이 폰에서 이 키링 등록 해제(세션 폐기) |
| GET / PATCH | `/keyrings/me` | 키링 정보·이름 변경 |
| DELETE | `/keyrings/me` | 키링 초기화(서버 데이터 삭제 + 모든 세션 폐기) |
| GET / PUT | `/keyrings/me/functions` | 설치 기능 동기화 (목록은 앱에서 바꾸고 서버에 통째로 올린다) |
| GET | `/widgets` | 서버가 만든 이 키링의 위젯 전체 `{items:[{instanceId, slot, widget, message(WIDGET_PUT base64), error?, ttl}], serverTime, nextRefreshSec}`. 앱 화면과 네이티브 백그라운드 갱신이 함께 쓴다 |
| POST | `/widgets/preview` | `{functionId, settings}` → 위젯 하나 (설정 화면 미리보기·방금 바꾼 기능) |
| PUT | `/keyrings/me/email` | 이메일 등록·변경 → 인증 코드 발송 |
| POST | `/keyrings/me/email/verify` | 코드 확인 |
| POST | `/inquiries` | 문의 보내기 (DB 저장 + 운영 메일함 발송 + 접수 확인 메일) |
| GET | `/inquiries/mine` | 내 문의 목록·답변 |
| GET | `/config` | 앱 원격 설정 (인증 불필요) |

---

## 3-1. 이메일 발송

- 서버에서 **운영 중인 SMTP 서버**로 발송 (nodemailer). 설정: SMTP 호스트·포트·TLS·계정·비밀번호, 발신 주소, 운영 메일함 — **모두 관리자 콘솔(환경설정 · 메일)에서 관리**한다 (§5 설정값 관리).
- 발송 실패에 대비해 발송 기록(`email_logs`)을 남기고, 실패 시 3회까지 재시도.
- 발신 도메인에 **SPF·DKIM·DMARC**가 없으면 스팸함으로 가기 쉽다 → 메일 서버 쪽 확인 필요.
- 개발 환경: `MAIL_TRANSPORT=console`이면 실제 발송 대신 서버 로그에 내용(코드) 출력.

| 메일 | 받는 사람 | 비고 |
|---|---|---|
| 이메일 인증 코드 | 사용자 | 6자리, 10분 |
| 문의 접수 확인 | 사용자 | 문의 번호, 내용 요약 |
| 문의 전달 | 운영 메일함(`SUPPORT_INBOX`) | **Reply-To = 사용자 이메일** → 메일 앱에서 바로 답장 가능. 제목에 `[문의 #123]` |
| 문의 답변 | 사용자 | 관리자 콘솔에서 답장한 경우 |
| 새 기기 등록 알림 | 사용자 | 다른 폰이 키링을 이어받았을 때. 본인이 아니면 공장 초기화 안내 |
| 서비스 공지 | 인증된 이메일 전체 | 점검·약관 변경 등. 수신 동의 불필요 |
| 광고성 정보 | **수신 동의자만** | 정보통신망법: 제목에 "(광고)", 수신 거부 링크 필수 |

## 4. 키링 등록 — 기기 쪽

```
앱(WebView)          네이티브(브릿지)          키링(ESP32)               서버
R2 권한 ───────────▶ ble.requestPermission
R3 찾기 ───────────▶ ble.scan ◀──────────── 광고 "MOIDA-KEY" + serial 뒷자리
R4 연결 ───────────▶ ble.connect + 본딩 ◀──▶ 화면에 확인 숫자 (Numeric Comparison)
   숫자 일치 확인
   ────────────────▶ IDENTITY 특성 읽기 ────▶ serial, hw, fw, display, claim secret (보안 연결일 때만)
   POST /keyrings/claim ───────────────────────────────────────────────────▶ §3 판단
   ◀───────────────────────────────────────────────────────────────────── 토큰, restored
R5/R6 → 홈: TIME_SYNC + 위젯 전송 ───────▶
```

### 4.1 펌웨어 (구현: `hardware/main/identity.c`, `ble_link.c`)
- **serial** = `MK1-` + 칩 MAC 뒤 3바이트 (칩마다 고정). 광고 제조사 데이터에 뒷자리 6글자.
- **claim secret** = 32바이트 난수(base64url), 처음 켤 때 만들어 NVS에 저장.
- **보안 연결:** LE Secure Connections + 숫자 확인(Numeric Comparison) + 본딩(NVS에 저장).
  - 확인 숫자는 키링 화면에 표시한다. 화면이 없으면 시리얼 로그 `PAIRING CODE 123456`.
  - 키링에는 아직 확인 버튼이 없어 키링 쪽은 자동으로 "같음"을 보낸다. 비교와 확인은 폰에서 한다.
- **IDENTITY 특성**(읽기, 암호화·인증 필요)으로 serial·모델·펌웨어 버전·화면 종류·claim secret을 준다. 보안 연결이 아니면 스택이 거절한다.
- **새 폰 본딩은 "등록 대기" 중에만 받는다.** 근처의 남이 몰래 본딩해 secret을 읽어 가지 못하게 하기 위해서다.
  - 본딩된 폰이 없으면(처음, 공장 초기화 뒤) 항상 받는다.
  - 그 밖에는 **버튼을 짧게 누르면 120초** 동안 받는다 (폰 교체). 본딩이 끝나면 대기도 끝난다.
  - 이미 본딩된 폰은 언제든 다시 연결된다.
- **공장 초기화:** 버튼을 10초 누른다 → claim secret 재생성, 위젯·본딩 삭제, 재시작. 2초가 지나면 화면에 남은 시간이 나온다.
- 버튼은 지금 개발 보드의 BOOT 버튼(GPIO0)이다.

### 4.2 웹 개발 단계
- **가상 키링이 serial·claim secret을 흉내** 낸다. 브라우저마다 고정값(localStorage), 개발자 옵션의 "가상 키링 공장 초기화"로 새 secret.
- 숫자 확인 화면도 가상 키링 화면(미리보기)에 숫자를 띄워 같은 흐름으로 확인.
- 실제 키링: Chrome Web Bluetooth는 IDENTITY 특성을 읽으면 OS가 숫자 확인을 띄운다 (앱 구현 예정) → 앱에서는 브릿지.

### 4.3 브릿지 규격 (네이티브 직접 구현 — 약속만 정함)

```ts
// WebView → 네이티브
{ id: "r12", method: "ble.scan", params: { timeoutMs: 8000 } }
// 네이티브 → WebView: 응답
{ id: "r12", ok: true, result: [{ deviceId, name, serialTail, rssi }] }
// 네이티브 → WebView: 이벤트 (id 없음)
{ event: "ble.pairing", data: { deviceId, code: "4821" } }
```

| method | 설명 |
|---|---|
| `ble.requestPermission` | 블루투스(Android 12+ `BLUETOOTH_SCAN/CONNECT`, 11 이하 위치) |
| `ble.scan` | `MOIDA-KEY` 검색 |
| `ble.connect` / `ble.disconnect` | 연결·본딩. 숫자 비교는 `ble.pairing` 이벤트 + `ble.confirmPairing(true/false)` |
| `ble.send` | 프로토콜 메시지 전송 → 응답·ACK |
| `storage.get` / `set` / `remove` | 안전한 저장소 (refresh token) |
| `app.info` / `app.exit` | phone id·플랫폼·앱 버전 / 종료 |

웹에서는 같은 인터페이스를 Web Bluetooth와 가상 키링으로 구현해 두고, 브릿지가 생기면 갈아 끼운다.

---

## 5. 관리자 콘솔

### 위치·접근
- **별도 웹 앱** `moida_web/admin` (front와 같은 Vite + React). 서버 `/admin/*`.
- 관리자 계정은 `admins` 테이블 (이메일 + 비밀번호, **OTP 없음** — 2026-12-05 결정). 비밀번호 10자 이상·영문+숫자, 5회 실패 시 10분 잠금. 세션 8시간. 가능하면 IP 제한.
- 권한: `owner`(전부) / `operator`(조회·변경) / `viewer`(조회).
- 모든 변경·민감 정보 조회는 **감사 로그**.

### 메뉴
"회원" = 등록된 키링(과 그 키링에 접근하는 폰)이다.

| 메뉴 | 기능 |
|---|---|
| **대시보드** | 등록 키링 수·신규 등록·활성(최근 7일 접속), 폰 수, 어댑터 호출·캐시 적중률·오류율, 외부 API 남은 한도 |
| **회원(키링) 관리** | serial·이름·이메일·ID 검색 / 상세: 등록일, 펌웨어, 최근 접속, 연결된 폰(플랫폼·앱 버전·최근 접속)과 이전 폰 기록, 설치 기능·설정, 약관 동의 내역 / 조치: 정지·해제, 특정 폰 또는 전체 세션 끊기, 서버 데이터 초기화 |
| **폰 관리** | 앱 버전·플랫폼 분포, 오래된 폰 정리 현황 |
| **환경설정 · API 키** | 외부 API 키 등록·교체. **쓰기 전용**(끝 4자리만 표시), DB 암호화 저장, 즉시 반영, "연결 테스트" |
| **환경설정 · 어댑터** | 어댑터별 켜기/끄기, 출처(mock/실제), 기본 갱신 주기, 키링별 호출 한도 |
| **환경설정 · 앱 원격 설정** | 최소 앱 버전, 공지 배너, 기능 플래그, 점검 모드, 약관 버전 |
| **환경설정 · 메일** | SMTP 서버·계정(비밀번호는 쓰기 전용), 발신 주소, 운영 메일함, "테스트 메일 보내기" |
| **문의 관리** | 목록(종류·상태·접수일 필터), 상세(내용 + 자동 첨부 정보 + 키링 바로가기), 상태 변경, 콘솔에서 답장(사용자에게 메일 + 내 문의에 표시), 내부 메모 |
| **메일 발송** (다음) | 서비스 공지 / 광고성(동의자만) 일괄 발송, 발송 기록 |
| **기능 카탈로그** (다음) | 기능 정의서 버전 게시·숨김 |
| **감사 로그** | owner만 |

### 설정값 관리
- **API 키·SMTP 설정·어댑터 설정·원격 설정은 관리자 콘솔이 기준이다.** DB(`secrets`, `app_configs`)에 저장, 비밀값은 AES-GCM 암호화.
- `.env`에는 **서버를 띄우는 데 필요한 값만**: DB 주소, 암호화 마스터 키(`SECRETS_MASTER_KEY`), 포트, CORS. 
- 처음 배포할 때만 `.env`에 API 키·SMTP 값이 있으면 DB가 비어 있을 때 한 번 옮겨 담는다(seed). 이후에는 `.env` 값을 무시한다.
- 서버는 DB 값을 메모리에 캐시(30초) → 관리자가 바꾸면 재시작 없이 반영. 바꿀 때마다 감사 로그.
- 비밀값은 콘솔에 다시 보여 주지 않는다(끝 4자리만). 교체만 가능.
- 앱: 시작 시 `GET /config` (공개 값만), 5분 캐시.

---

## 6. 초기화·삭제

| 동작 | 어디서 | 결과 |
|---|---|---|
| 이 폰에서 등록 해제 | 앱 K2 | 이 (키링, 폰) 세션만 폐기. 다른 폰·설정은 유지 |
| 키링 초기화 | 앱 K2 | 서버의 키링 설정·모든 세션 삭제 + 키링 위젯 삭제 (claim secret은 그대로 → 다시 등록하면 빈 상태로 시작) |
| 키링 공장 초기화 | 키링 버튼 10초 | secret 교체 → 다음 등록 때 서버가 이전 데이터 삭제 |
| 앱 초기화 | 앱 S1 | 이 폰의 모든 키링 세션 폐기 + 로컬 저장소 삭제 |
| 이메일 삭제 | 키링 초기화 / 공장 초기화 후 재등록 | 이메일·인증 기록 삭제. 문의 기록은 처리 완료 후 1년 보관 뒤 삭제 |
| 미사용 정리 | 서버 정기 작업 | 180일 접속 없는 폰 세션 삭제, 1년 접속 없는 키링 데이터 삭제(공지 후) |

약관 동의 기록은 법정 보관 기간 동안 유지. 만 14세 미만은 법정대리인 동의가 필요하므로 MVP는 "만 14세 이상" 확인으로 제한. 이용약관·개인정보 처리방침 문서는 별도 작성(법률 검토 권장).

---

## 7. ERD 변경 (SERVER_ERD.md에 반영 예정)

```
keyrings ─┬─< keyring_sessions >─ phones
          ├─< installed_functions
          ├─< agreements
          ├─< email_codes
          └─< inquiries ─< inquiry_messages
email_logs
admins ─< admin_audit_logs
app_configs, secrets
```

| 테이블 | 변경 | 주요 컬럼 |
|---|---|---|
| **keyrings** | 수정: 주인 컬럼 제거 → 키링이 곧 주인 | id, serial(unique), claim_secret_hash, name, **email, email_verified_at, marketing_opt_in, marketing_opt_in_at**, hw_model, fw_version, display_type, status(active·suspended), created_at, last_seen_at |
| **phones** | 수정: token_hash 제거 | id(기기 UUID), platform, app_version, push_token, created_at, last_seen_at |
| **keyring_sessions** | 신규 (= refresh token). **살아 있는 세션은 키링당 1개** (`revoked_at IS NULL`인 행에 keyring_id 부분 유일 인덱스) | id, keyring_id, phone_id, refresh_token_hash, expires_at, rotated_at, revoked_at, created_at, last_used_at |
| **agreements** | 신규 | keyring_id, phone_id, kind(terms·privacy·age14·marketing), version, agreed, agreed_at |
| installed_functions | 그대로 | (keyring_id 기준) |
| functions / function_versions | 그대로 | |
| **email_codes** | 신규 | id, keyring_id, email, code_hash, expires_at, attempts, used_at, created_at |
| **inquiries** | 신규 | id(번호), keyring_id, phone_id, email(보낼 때 값), category(question·feature·bug), title, body, context(json: 앱·펌웨어 버전, 플랫폼), status(open·in_progress·answered·closed), admin_memo, created_at, updated_at |
| **inquiry_messages** | 신규 | id, inquiry_id, author(user·admin), admin_id, body, emailed_at, created_at |
| **email_logs** | 신규 | id, to, template, keyring_id, status(sent·failed), error, attempts, created_at |
| **admins** | 신규 | id, email, name, password_hash, role, status, last_login_at |
| **admin_sessions** | 신규 | id, admin_id, token_hash, expires_at(8시간), ip, user_agent, revoked_at |
| **admin_audit_logs** | 신규 | id, admin_id, action, target_type, target_id, detail(json), ip, created_at |
| **app_configs** | 신규 | key, value(json), is_public, description, updated_by, updated_at |
| **secrets** | 신규 | name, ciphertext, iv, key_version, last4, updated_by, updated_at (서버 마스터 키로 AES-GCM) |

---

## 8. 결정 사항 (2026-12-05 확정)

| # | 항목 | 결정 |
|---|---|---|
| 1 | 둘러보기(데모) 모드 | 이번 범위 제외. 개발 중에는 가상 키링 등록으로 대체 |
| 2 | 키링당 폰 | **1대.** 새 폰이 등록하면 이어받고 기존 폰 세션 폐기 + 이메일 알림. 폰 1대가 키링 여러 개는 가능 |
| 3 | 앱 잠금 PIN | 나중에 |
| 4 | 관리자 콘솔 | **별도 앱** `moida_web/admin` + `admins` 별도 테이블. OTP 없음(이메일+비밀번호) |
| 5 | API 키·SMTP | **관리자 콘솔에서 관리** (DB 암호화). `.env`는 서버 기동 값 + 첫 배포 seed만 |
| 6 | 이메일 | **필수 + 인증** |
| 7 | 문의 | 앱 안 문의 화면 → DB 저장 + 운영 메일함 전달(Reply-To = 사용자) |
| 8 | 발신 주소·운영 메일함 | 관리자 콘솔에서 입력 (구현 시 빈 값으로 시작) |

## 9. 작업 순서

1. 서버: ERD 변경 + `/keyrings/claim`, `/auth/refresh`, `/auth/logout`, `/keyrings/me*`(이메일 인증 포함), `/inquiries`, `/config` + 메일 발송(SMTP / 개발용 console)
2. front: 해시 라우팅 + 세션 저장 + R0~R6(이메일 인증 포함), S3 문의하기, 가상 키링에 serial·claim secret·확인 숫자 흉내, 홈을 "선택된 키링" 기준으로
3. 서버: admins·감사 로그·app_configs·secrets + `/admin/*`
4. admin: 로그인 → 회원(키링) 관리 → 문의 관리 → 환경설정(API 키·어댑터·원격 설정·메일) → 대시보드
