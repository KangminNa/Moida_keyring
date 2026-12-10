# 코드 규칙 (moida_web · moida_android)

새 코드를 쓰거나 고칠 때 지키는 규칙. "이미 있는 것을 쓴다"가 기본이다 — 아래 표에 있는 일은 새로 만들지 말고 그 함수를 쓴다.

## 1. 어디에 무엇을 두나

| 위치 | 두는 것 |
| --- | --- |
| `shared/src` | 앱(front)과 서버가 **같은 값**을 써야 하는 것: 어댑터 응답 형식, 지하철 호선(`transit.ts`), 헤더 이름(`gate.ts`), API 응답 타입, 키링 프로토콜(`protocol.ts`), 기능 카탈로그·템플릿(`functions/`), 위젯 만들기(`widgets.ts`), 계산만 하는 어댑터(`adapters/basic.ts`), base64(`bytes.ts`) |
| `shared/test-vectors` | 언어가 달라 코드를 같이 쓸 수 없는 규격(TS ↔ Kotlin)의 테스트 벡터. 양쪽 테스트가 같은 파일을 읽는다 |
| `server/src/lib` | 프레임워크와 무관한 작은 도구: `crypto`, `time`, `mask` |
| `server/src/http` | Hono 공통: `respond.ts`(오류 응답·본문 검사), `security.ts`(IP·User-Agent·요청 제한) |
| `server/src/adapters` | 외부 API 하나당 파일 하나. 서울 API 공통 처리는 `seoulApi.ts` |
| `server/src/admin`, `app-api`, `lookup` | 입구(라우터)별 폴더 |
| `server/src/domain` | 여러 입구가 함께 쓰는 업무 규칙 (예: `revokeKeyringSessions`) |
| `front/src/core` | 화면과 무관한 로직 (테스트 대상) |
| `front/src/ui` | React 화면 |

같은 상수·타입이 두 곳에 생기면 `shared`로 옮긴다. 주석에 "서버의 X와 같은 값"이라고 적어야 한다면 이미 옮길 때다.

## 2. 서버

### 오류 응답
- 형식은 하나: `{ error: 'CODE', message?: '한국어 문장' }`.
- 항상 `apiError(c, status, message?, code?)` (`http/respond.ts`)로 보낸다. `c.json({ error }, 4xx)`를 직접 쓰지 않는다.
- `error`는 앱이 분기하는 **코드**(대문자·밑줄). 뒤에 `:설명`을 붙일 수 있다 (`MISSING_KEY:DATA_GO_KR_KEY`).
- `message`는 사람이 읽는 문장. 앱은 `message`가 있으면 그대로 보여 준다.

### 앱 로그인 확인
- 라우트는 `requireApp(authenticate, ...)` (`http/appAuth.ts`)로 막는다. `c.var.keyringId`가 생긴다.
- `NO_TOKEN`은 `TOKEN_INVALID`로 알린다(`authErrorCode`). 앱이 토큰을 갱신해 다시 시도하게 하려는 것이다.

### 위젯
- 위젯은 서버가 만든다 (ARCHITECTURE D2). 만드는 코드는 `@moida/shared`의 `renderAll`·`previewOne` 하나뿐이다.
- 서버(`widgets/render.ts`)는 그 위에 호출 한도(`quotaCall`)와 마지막 위젯 보관(KV)만 더한다.
- 새 기능의 어댑터는 서버(`adapters/index.ts`)에 반드시 등록한다. 등록 전 둘러보기에 쓸 가짜 데이터는 `front/src/core/adapters/local`에 둔다.

### 요청 본문
- `parseBody(c, zodSchema)`로 검사한다. 실패하면 400 `BAD_REQUEST`와 어느 칸이 틀렸는지 알려 주는 `message`가 나간다.

### 기록
- 감사·보안 로그는 `writeAudit` (`admin/audit.ts`) 하나로 쓴다.
  - 관리자 요청 안에서는 `audit(db, c, action, target, detail)`.
  - 로그인 실패·차단 같은 보안 사건은 `securityLogger`.
- action 이름은 `영역.동작` (`auth.login_failed`, `security.ip_blocked`, `gate.login`).
- IP는 `clientIp(c)`, User-Agent는 `userAgent(c)`로 얻는다. 헤더를 직접 읽지 않는다.

### 시간
- `MINUTE_MS`, `HOUR_MS`, `DAY_MS`, `kstDay()`, `kstHour()` 등은 `lib/time.ts`에서 가져온다. `60_000`, `86_400_000` 같은 숫자를 새로 쓰지 않는다.

### 외부 API
- 서울 버스·지하철은 `seoulApi.ts`의 다음 것들을 쓴다.
  - 주소: `SEOUL_BUS_BASE`, `SEOUL_SUBWAY_BASE`
  - 시간 제한: `UPSTREAM_TIMEOUT_MS`
  - 응답 해석: `parseBusEnvelope`, `parseSubwayEnvelope`
- 외부 오류 코드는 `UPSTREAM_HTTP_<status>`, `UPSTREAM_TIMEOUT`, `MISSING_KEY:<이름>`으로 통일한다.

### 요청 제한
- `rateLimit(limiter, bucket, perMinute, keyOf?)`를 쓴다. 한도 숫자는 코드에 넣지 말고 관리자 설정(`settings/configs.ts`)에 둔다.

### 세션 끊기
- 키링 세션은 `revokeKeyringSessions`, 관리자 세션은 `revokeAdminSessions`로 끊는다. `update(...).set({ revokedAt })`를 직접 쓰지 않는다.

### DB 변경
- `schema.ts`를 고치면 `npm run db:generate`로 마이그레이션을 만든다.
- 만들어진 `drizzle/*.sql`, `meta/*`를 **함께 커밋**한다. 빠지면 운영 DB에 표·열이 생기지 않는다 (2026-12 사고).

## 3. 앱 (front)

- 오류 문구는 `errorMessage(e)` (`core/server/errors.ts`) 하나로 만든다. 순서는 다음과 같다.
  1. 상황별 문구
  2. 서버 `message`
  3. 코드별 문구(`MESSAGES`)
- 오류 코드는 `isCode(e, 'CODE')`로 확인한다. 코드 뒤에 `:설명`이 붙어 있어도 앞부분만 비교한다.
- 새 오류 코드가 생기면 `MESSAGES`에 문구를 넣는다.
- 서버 응답 타입은 `@moida/shared`에서 가져온다. 앱 안에 같은 interface를 다시 선언하지 않는다.
- 위젯은 `WidgetSource`(`core/widgets.ts`)에서만 받는다. 런타임에서 정의서를 직접 실행하지 않는다.
  - 등록 후: `serverWidgetSource`
  - 등록 전: `LocalWidgetSource` (가짜 데이터)
- 앱은 외부 API를 직접 부르지 않는다. 날씨·사용자 API 등도 서버 어댑터가 부른다.
- 키링 연결은 `BaseLink`(`core/bridge/types.ts`)를 상속한다. 상태는 `setState`·`setInfo`로만 바꾼다.
- 로그인에 따라 켜고 끄는 것은 `LoginWatcher`(`core/server/login.ts`)에 넣는다. `session.subscribe`를 직접 쓰지 않는다.

## 4. 안드로이드 (moida_android)

- 브릿지 메서드는 `bridge.handleAsync(method, scope) { params -> JSONObject }`로 등록한다.
  - 실패는 `throw BridgeException(code)`로 알린다. BLE 오류(`BleError`)도 이것을 상속한다.
  - 콜백 API는 suspend로 감싸서 쓴다 (`Permissions.request`, `Push.token`).
- 앱 전체에 하나인 객체는 `companion object : AppSingleton<T>(::T)`로 만든다.
- 네이티브는 키링 메시지 형식을 모른다. 서버가 만든 바이트(`GET /widgets`의 `sync`·`message`)를 프레임으로 나눠 보내기만 한다.
- 프레임 나누기를 바꾸면 `shared/test-vectors/frames.json`도 고친다. 웹(vitest)과 안드로이드(`FramesTest`) 테스트가 같은 파일을 읽는다.
- 예외: 폰 알림 ALERT는 폰에서만 생기므로 네이티브가 직접 만든다 (`notify/AlertMessage.kt`). 형식을 바꾸면 `shared/test-vectors/alert.json`을 다시 만들고(웹 `encodeAlert`) 양쪽 테스트(`core.test.ts`, `AlertMessageTest`)를 돌린다.
- 키링에 보내는 일은 `KeyringMessenger.get(ctx)` 하나로 한다 (순번·잠금 공유).
- 확인: `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug` (JAVA_HOME = Android Studio의 jbr)

## 5. 펌웨어 (hardware)

- 화면은 128×64 OLED 하나다. 컨트롤러(SH1106·SSD1306)는 `menuconfig > MOIDA KEY > Display`로 고른다. `main.c`는 `display.h`의 함수(무엇을 보여 줄지)만 부른다.
- OLED 화면 배치는 웹 `front/src/core/display/render.ts`·`format.ts`·`sprites.ts`를 C로 옮긴 것(`display_oled.c`)이다. 한쪽을 고치면 다른 쪽도 고친다.
- 글꼴은 `tools/gen_font.py`로 만든 `main/fonts/moida_fonts.bin`을 쓴다. 손으로 고치지 않는다.
- 프로토콜 필드를 늘리면 `widget_store.h`의 `STORE_VERSION`을 올린다 (예전 저장값을 버린다).
- 확인: `idf.py build`.

## 6. 관리자 화면 (admin)

- 상태 표시는 `<Badge value={원래 값} />`로 한다. 한국어 이름은 `lib.tsx`의 `LABEL`에 둔다. 번역한 값을 넘기지 않는다.
- 데이터 읽기는 `useLoad`, 버튼 동작은 `useAction`을 쓴다.

## 7. 임시 코드

- 출시 전에 지울 코드는 파일 첫 줄에 `// ⚠ 임시: <무엇> — <언제 지우나>`를 쓰고, 지우는 방법을 적는다.
- `grep -rn "⚠ 임시"`로 모두 찾을 수 있어야 한다. 지금 있는 임시 코드: 앱 테스트 게이트 (`server/src/app-api/gate.ts`, `front/src/core/server/gate.ts`, `front/src/ui/GateScreen.tsx`), 펌웨어 개발용 자동 초기화 (`hardware/main/dev_reset.c`, `menuconfig`의 MOIDA_DEV_RESET).

## 8. 이름·문서

- 주석과 사용자 문구는 한국어. 앱 문구는 "~해요/~하세요", 관리자 문구는 "~합니다".
- 파일 맨 위 주석에는 이 파일이 **무엇을 왜** 하는지 적는다. 엔드포인트 목록이 있는 라우터는 경로를 주석에 적는다.
- 고친 뒤 확인은 아래 두 가지를 모든 워크스페이스에서 한다.
  - `npx tsc --noEmit`
  - `npx vitest run`
