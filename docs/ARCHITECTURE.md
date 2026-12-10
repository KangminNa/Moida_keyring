# MOIDA KEY 설계 문서

사용자가 원하는 기능을 직접 추가해 작은 화면에 표시하는 개인용 스마트 키링 플랫폼.

- 문서 버전: v0 (2026-12-05)
- 상태: 구조 확정, 세부 규격은 구현하면서 갱신

---

## 1. 확정된 설계 결정

| # | 결정 | 이유 |
|---|---|---|
| D1 | 앱 UI는 **WebView**(iOS·Android 공통), BLE·백그라운드·알림 수집은 **네이티브**(Swift/Kotlin) | 기능 추가는 웹으로 빠르게 배포하고, 백그라운드에서 멈추면 안 되는 일은 네이티브가 맡음 |
| D2 | 기능(Function)은 코드가 아니라 **선언형 정의서(JSON)**, 위젯은 **서버가 만든다** (`GET /widgets`). WebView는 기능 고르기·설정·미리보기 화면, 네이티브는 서버가 준 위젯(WIDGET_PUT 바이트)을 키링에 실어 나르기만 한다. 등록 전 둘러보기에서만 앱 안 가짜 데이터로 만든다 | 실행 로직이 한곳(서버, `@moida/shared` 정의서·템플릿)에 있으면 앱 화면과 백그라운드 갱신 결과가 같고, 기능을 고쳐도 앱·네이티브 업데이트가 필요 없다 (2026-12-08 수정: 처음엔 네이티브 실행기가 정의서를 실행) |
| D3 | 복잡한 외부 API는 **어댑터 서버**가 받아서 단순한 JSON으로 변환 | 위젯 만들기를 "JSON 받아 값 추출"로 단순하게 유지, 인증키를 서버에 보관 |
| D4 | 어댑터 서버는 **캐싱 구조** | 공공 API의 인증키별 일일 호출 한도. 호출 수가 사용자 수가 아니라 조회 대상(정류장 등) 수에 비례하도록 |
| D5 | ESP32는 **화면 템플릿 몇 가지만** 앎. 어떤 기능인지는 모름 | 기능이 늘어나도 펌웨어는 바뀌지 않도록 |
| D6 | 시간 값은 **절대 시각**(epoch)으로 전달 | 연결이 끊겨도 기기가 스스로 카운트다운하고 만료를 판단 |
| D7 | iOS 알림은 **ESP32가 ANCS로 직접** 수신, Android는 Notification Listener → 앱 → ESP32 | iOS 일반 앱은 다른 앱의 알림을 읽을 수 없지만 BLE 기기는 ANCS로 받을 수 있음 |
| D8 | **키링이 계정이다.** 이메일·비밀번호 가입 없음. 키링 등록(BLE 보안 연결 + claim secret) = 로그인. 데이터의 주인은 키링, 폰은 세션을 받은 기기(**키링당 폰 1대**, 새 폰이 이어받음). 키링마다 이메일 필수(연락처). 설정은 `settings` JSON 하나로 (디데이 포함). 공장 초기화 시 secret이 바뀌어 이전 데이터 삭제 | 가입 절차 없이 실물 소유로 신원 증명, 폰 교체 시 복원. 상세: [APP_DESIGN.md](APP_DESIGN.md), [SERVER_ERD.md](SERVER_ERD.md) (2026-12-05 수정: 처음엔 기기 UUID가 주인) |

## 2. 전체 구조

```
┌──────────────── 스마트폰 앱 ────────────────┐
│ WebView (자주 바뀜, 서버 배포)               │
│   기능 카탈로그 · 설정 화면 · 화면 미리보기   │
│   설치 목록을 서버에 올림, 위젯은 서버에서 받음│
│ ─────────────── 브릿지 ───────────────────── │
│ 네이티브 (거의 안 바뀜, 스토어 배포)          │
│   BLE 연결 유지(foreground service)          │
│   백그라운드: 서버 위젯 받아 키링에 전달      │
│   알림 수집(Android)                         │
└───────┬───────────────────────────┬─────────┘
        │ BLE (프로토콜 §5)          │ HTTPS  GET /widgets
        ▼                           ▼
   ESP32 키링                 서버: 정의서 실행 → 위젯
   템플릿 렌더링                어댑터(캐시) → 외부 API
   위젯 저장 · 순환 표시
   ANCS(iOS 알림)
```

### 어디를 고쳐야 하는가

| 하고 싶은 일 | 고칠 곳 | 앱 스토어 업데이트 |
|---|---|---|
| 새 기능 추가 (새 API, 새 표시) | 어댑터 + 기능 정의서 | 불필요 |
| 설정 화면, 카탈로그 UI 변경 | WebView | 불필요 |
| 새 OS 능력 (걸음 수, 캘린더 등) | 네이티브 | 필요 |
| 새 화면 템플릿 | 펌웨어 | 펌웨어 업데이트 필요 |

## 3. 기능 정의서 (Function Definition)

WebView가 설치·설정하고 서버가 실행한다 (`@moida/shared`의 카탈로그·템플릿, 서버 `widgets/render.ts`).

```json
{
  "id": "bus-arrival",
  "version": 1,
  "name": "버스 도착 정보",
  "settings": [
    { "key": "stationId", "label": "정류장", "type": "station_picker" },
    { "key": "route",     "label": "버스 번호", "type": "text" }
  ],
  "trigger": { "type": "interval" },
  "fetch":   { "adapter": "bus-seoul", "params": { "station": "{{settings.stationId}}", "route": "{{settings.route}}" } },
  "display": {
    "template": "countdown",
    "dwell": 5,
    "expireAfter": 900,
    "fields": { "title": "BUS {{data.route}}", "target": "{{data.arrival_at}}", "sub": "{{data.station_name}}" }
  }
}
```

| 키 | 의미 |
|---|---|
| `settings` | WebView가 이 목록으로 설정 화면을 자동 생성 |
| `trigger.type` | `interval`(주기는 어댑터 응답의 `ttl`을 따름), `on_notification`, `manual` |
| `fetch.adapter` | 어댑터 서버의 어댑터 이름. 외부 API를 직접 부르지 않음 |
| `display.template` | ESP32 템플릿 (§5.4) |
| `display.fields` | `{{settings.키}}`는 사용자 설정, `{{data.경로}}`는 어댑터 응답. 설정값을 먼저 치환한 뒤 data를 치환하므로 사용자가 설정값에 `{{data.*}}`를 쓸 수 있다(커스텀 API). `"{{data.rows}}"`처럼 placeholder 하나뿐이면 숫자·배열을 그대로 쓴다 |
| `display.expireAfter` | 마지막 갱신 후 이 시간(초)이 지나면 키링이 이 위젯을 건너뜀 (오래된 버스 정보 방지) |

구현: `moida_web/shared/src/functions/` (정의서 타입·템플릿·카탈로그·`runFunction`). 서버(`server/src/widgets/render.ts`)가 실행하고, 앱은 등록 전 둘러보기에서만 같은 코드를 쓴다. 네이티브는 정의서를 모른다.

서버가 MVP에서 지원할 동작: `interval` 트리거, 어댑터 호출, `{{ }}` 치환. `on_notification`(폰 알림)은 폰에서만 생기므로 네이티브가 직접 ALERT로 보낸다. 이 외의 가공은 모두 어댑터에서 한다.

## 4. 어댑터 서버

### 4.1 응답 규격 (모든 어댑터 공통)

```json
{
  "ok": true,
  "fetched_at": 1764900000,
  "ttl": 30,
  "data": { "route": "3412", "station_name": "우리집앞", "arrival_at": 1764900180 }
}
```

| 키 | 의미 |
|---|---|
| `ttl` | 다음 갱신까지 걸릴 초. **서버가 갱신 주기를 정한다** (버스가 곧 오면 짧게, 막차 이후 길게) |
| `data` | 가공이 끝난 값. 시각은 epoch 초 (D6) |
| 실패 시 | `{ "ok": false, "error": "UPSTREAM_TIMEOUT", "ttl": 60 }`. 앱은 기존 화면을 유지 |

### 4.2 캐싱 (D4)

```
요청 → 캐시 키 계산 (어댑터 + 조회 대상. 예: bus-seoul:station=12345)
     → 캐시에 있고 만료 전이면 바로 응답
     → 없으면 외부 API 1회 호출 → 캐시에 저장 → 응답
```

- 캐시 키에는 **사용자 정보를 넣지 않는다.** 같은 정류장을 보는 사용자는 같은 캐시를 공유한다.
- 사용자별 필터(특정 노선만 등)는 캐시된 원본에서 응답 직전에 적용한다.
- 같은 키로 요청이 동시에 몰리면 외부 호출은 1회만 하고 나머지는 그 결과를 기다린다 (request coalescing).
- 외부 API 장애 시 만료된 캐시라도 `fetched_at`과 함께 돌려준다 (stale-while-error).

### 4.3 기타

- 어댑터 하나 = 외부 API 하나. 서버리스(Cloudflare Workers, Supabase Edge Functions 등)로 어댑터 단위 배포.
- 앱 설치 시 기기 토큰을 발급하고, 토큰별로 호출 횟수를 제한해 남용을 막는다.

## 5. BLE 프로토콜 v0 (앱 ⇄ ESP32)

> **v1 (웹·펌웨어 0.3.0 구현, HELLO proto_ver=1):** 필드 6~14(LABEL, ICON, NEXT_TARGET, STOPS_LEFT, KIND, LINE, NOW_AT, UPDATED_AT, REFRESH), 템플릿 5 TRACK·6 DDAY, WIDGET_PUT 헤더의 flags(1=갱신 실패, 2=가운데 정렬), ALERT에 LABEL(앱 이름)·대기열 최대 5개. 기준 코드: `moida_web/shared/src/protocol.ts`, 화면: [SCREENS.md](SCREENS.md). 아래는 v0 원문.

### 5.1 GATT

| 항목 | UUID | 속성 |
|---|---|---|
| 서비스 | `4d4f4944-4100-4b45-5900-000000000000` | |
| RX (앱 → 기기) | `4d4f4944-4100-4b45-5900-000000000001` | Write, Write Without Response |
| TX (기기 → 앱) | `4d4f4944-4100-4b45-5900-000000000002` | Notify |
| IDENTITY (등록 정보) | `4d4f4944-4100-4b45-5900-000000000003` | Read — **암호화 + 인증(MITM) 필요**. 읽으려 하면 폰 OS가 보안 연결(숫자 확인)을 시작한다 |

기기 이름: `MOIDA-KEY`. 광고의 제조사 데이터(회사 ID `0xFFFF`) 뒤 6바이트 = serial 뒷자리(ASCII). 모든 정수는 little-endian.

IDENTITY 값(UTF-8 JSON, 앱의 `DeviceIdentity`와 같은 이름):
`{"serial":"MK1-D5073C","claimSecret":"<base64url 43자>","hwModel":"esp32-lcd1602","fwVersion":"0.3.0","display":"lcd1602"}` (OLED: `esp32-oled12864`, `oled128x64`)
등록 규칙(본딩 허용 시점·공장 초기화)은 [APP_DESIGN.md](APP_DESIGN.md) §4.1.

### 5.2 분할 전송 (프레임)

메시지 하나가 MTU보다 클 수 있으므로 RX에 쓰는 모든 데이터는 프레임 단위로 보낸다.

```
[0] seq        메시지 번호 (0~255 순환)
[1] index      이 프레임의 순번 (0부터)
[2] count      전체 프레임 수 (1 이상)
[3..] chunk    메시지 조각
```

- 기기는 같은 `seq`의 조각을 `index` 순서대로 이어 붙이고, `index == count-1`이면 메시지를 처리한다.
- 순서가 어긋나거나 `seq`가 바뀌면 이전 조립을 버린다.
- 메시지 최대 크기 1024 바이트. 조각 크기는 `MTU - 3 - 3`.
- 처리 후 기기는 TX로 ACK를 보낸다.

### 5.3 메시지

첫 바이트가 메시지 종류.

**앱 → 기기**

| 코드 | 이름 | 본문 |
|---|---|---|
| `0x01` | TIME_SYNC | `u32 epoch_utc`, `i16 tz_offset_min` |
| `0x10` | WIDGET_PUT | `u8 id`, `u8 template`, `u8 dwell_s`, `u8 flags`, `u32 expires_at`(0=없음), 필드 목록 |
| `0x11` | WIDGET_DEL | `u8 id` (`0xFF` = 전체 삭제) |
| `0x20` | ALERT | `u8 dwell_s`, 필드 목록. 순환을 끊고 즉시 표시 |

필드 목록: `[u8 key][u8 len][len 바이트]`의 반복. 문자열은 UTF-8.

| key | 이름 | 형식 |
|---|---|---|
| 1 | TITLE | 문자열 |
| 2 | VALUE | 문자열 |
| 3 | SUB | 문자열 |
| 4 | TARGET | `u32` epoch |
| 5 | ROW | 문자열, 여러 번 가능 (최대 4) |

**기기 → 앱 (TX Notify)**

| 코드 | 이름 | 본문 |
|---|---|---|
| `0x81` | ACK | `u8 seq`, `u8 status` (0 성공, 1 형식 오류, 2 저장 공간 부족, 3 크기 초과, 4 알 수 없는 메시지) |
| `0x82` | HELLO | `u8 proto_ver`, `u8 display_type`(1=LCD1602, 2=OLED128x64), `u8 max_widgets`, `u8 time_synced`. 구독 직후 전송 |

예정: `0x83 BUTTON`(버튼 이벤트), `0x84 WAKE`(iOS 앱을 주기적으로 깨우는 신호).

### 5.4 화면 템플릿

| 코드 | 이름 | 사용 필드 | 예 |
|---|---|---|---|
| 1 | TEXT | TITLE, VALUE | 점심 메뉴 |
| 2 | BIG | TITLE, VALUE, SUB | 날씨 12℃ 맑음 |
| 3 | COUNTDOWN | TITLE, TARGET, SUB | 버스 3분. **기기가 남은 시간을 직접 계산** |
| 4 | LIST | TITLE, ROW×N | 버스 여러 노선 |

## 6. ESP32 펌웨어

| 모듈 | 파일 | 역할 |
|---|---|---|
| BLE Link | `hardware/main/ble_link.c` | NimBLE GATT 서버, 프레임 조립, ACK/HELLO 전송 |
| Protocol | `hardware/main/protocol.c` | 메시지 해석 → 위젯 저장소 / 시계 갱신 |
| Widget Store | `hardware/main/widget_store.c` | 위젯 보관(최대 8개), NVS에 저장해 재부팅 후에도 유지. 알림 대기열(최대 5개) |
| Display | `hardware/main/display.h` | 무엇을 보여 줄지(위젯·알림·시계·등록 안내). 화면 종류는 `menuconfig > MOIDA KEY > Display` |
| └ LCD | `display_lcd.c`, `lcd1602.c` | 1602 LCD (16×2, ASCII만) |
| └ OLED | `display_oled.c`, `gfx.c`, `oled_font.c`, `oled_panel.c` | 128×64 SH1106/SSD1306 (I2C, 기본 SDA 21·SCL 22). 레이아웃은 웹 `core/display/render.ts`를 옮긴 것 (한쪽을 고치면 다른 쪽도) |
| 글꼴 | `hardware/main/fonts/moida_fonts.bin` | Galmuri9·11·14 (OFL) 한글 11,172자 + 영문·기호, 약 600KB. `hardware/tools/gen_font.py`로 만든다. OLED일 때만 펌웨어에 들어간다 |
| Main | `hardware/main/main.c` | 250ms 주기로 화면 갱신, `dwell_s`마다 다음 위젯으로 전환, 알림 우선(버튼을 짧게 누르면 닫기) |

**연결이 끊겼을 때의 동작:** 저장된 위젯을 계속 순환하고, COUNTDOWN은 기기 시계로 계속 줄어들며, `expires_at`이 지난 위젯은 건너뛴다.

**화면:** 1602 LCD는 ASCII만 표시할 수 있어서 한글은 `?`로 나온다. OLED(128×64)를 고르면 기기 안의 한글 글꼴로 [SCREENS.md](SCREENS.md) 레이아웃을 그린다 (기기 쪽 템플릿. 카운트다운·디데이를 기기가 계산하므로 비트맵 전송 방식은 쓰지 않는다).

## 7. 개발 순서

| 단계 | 내용 | 상태 |
|---|---|---|
| 1 | ESP32 BLE 수신 + 템플릿 렌더링 (1602 LCD), 키링 등록(보안 연결·IDENTITY) | 구현, 1602 LCD 실기기 확인 |
| 2 | Chrome Web Bluetooth 연결 (웹 앱 안) | 구현 |
| 3 | WebView 앱 (`moida_web/front/`): 기능 추가·설정·미리보기, 가상 키링 | 구현 (브라우저에서 동작 확인) |
| 3-1 | OLED + 한글 표시 (프로토콜 v1, 펌웨어 0.3.0) | 구현·빌드 완료, OLED 실기기 확인 전 (화면은 PC에서 그려 확인) |
| 4 | 서버: 어댑터 + 캐시 (날씨, 버스, 지하철, 사용자 API) | 구현 |
| 5 | 안드로이드 앱 셸: WebView + 브릿지 + 네이티브 BLE + 키링 고르기 | 구현 (에뮬레이터 확인, 실기기 확인 전) |
| 6 | 백그라운드 갱신 (서버 `GET /widgets` → 네이티브 → 키링) | 구현, 실기기 확인 전 |
| 7 | 알림: Android Notification Listener | 구현, 실기기 확인 전. iOS ANCS는 iOS 앱과 함께 |
| 8 | 사용자 커스텀 API (Level 2, `http-json`) | 구현 |
| 9 | iOS 앱, 배터리·전력 최적화, PCB, 케이스 | |
