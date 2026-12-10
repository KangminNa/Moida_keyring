# 웹 ↔ 네이티브 브릿지 약속 (v1)

WebView(front)와 네이티브(Android/iOS)가 주고받는 메시지 형식. JS 쪽 구현은 `moida_web/front/src/core/bridge/native.ts`.
지금 정의된 것은 **푸시(FCM)**와 **키링 BLE**다. 저장소 등도 같은 틀에 메서드만 추가한다.

## 1. 통로

| 방향 | Android | iOS |
|---|---|---|
| JS → 네이티브 | `window.MoidaAndroid.postMessage(json: String)` (`@JavascriptInterface`) | `window.webkit.messageHandlers.moida.postMessage(json)` |
| 네이티브 → JS | `webView.evaluateJavascript("window.__moidaBridge.receive($json)", null)` | `webView.evaluateJavaScript("window.__moidaBridge.receive(\(json))")` |

- `$json`은 JSON 객체 그대로 넣는다 (문자열로 감싸도 JS가 처리함).
- `@JavascriptInterface`는 UI 스레드가 아닌 곳에서 불린다. `evaluateJavascript`는 **메인 스레드에서** 부른다.
- JS 객체 이름 `MoidaAndroid`가 있으면 JS는 "네이티브 앱"으로 판단한다. **신뢰하는 주소(앱 화면 주소 / 개발 서버)에만** 넣는다. Android는 `WebViewCompat.addWebMessageListener`(허용 origin 지정)를 쓴다.

## 2. 메시지

```jsonc
// JS → 네이티브 (요청)
{ "id": 12, "method": "push.getToken", "params": {} }

// 네이티브 → JS (응답: 요청마다 정확히 한 번, 30초 안에)
{ "id": 12, "ok": true,  "result": { "token": "fcm-token…" } }
{ "id": 12, "ok": false, "error": { "code": "NO_PLAY_SERVICES", "message": "…" } }

// 네이티브 → JS (이벤트: 아무 때나)
{ "event": "push.opened", "data": { "type": "notice", "noticeId": "7" } }
```

모르는 `method`에는 `{ok:false, error:{code:"UNKNOWN_METHOD"}}`로 답한다.

## 3. 메서드

| method | params | result | 설명 |
|---|---|---|---|
| `app.ready` | – | `{}` | 웹 화면 준비 완료. **이때까지 쌓아 둔 이벤트를 보낸다** (특히 알림을 눌러 앱이 열린 경우의 `push.opened`) |
| `push.requestPermission` | – | `{status: "granted" \| "denied" \| "unavailable"}` | Android 13+는 `POST_NOTIFICATIONS` 권한 요청. 12 이하는 바로 granted. Play 서비스 없으면 unavailable |
| `push.getToken` | – | `{token: string \| null}` | `FirebaseMessaging.getInstance().token` |
| `ble.requestPermission` | – | `{status: "granted" \| "denied" \| "off" \| "unavailable"}` | Android 12+ 근처 기기 권한(BLUETOOTH_SCAN·CONNECT), 11 이하 위치 권한. 블루투스가 꺼져 있으면 켜기 창 |
| `ble.scan` | `{ms?}` | `{devices: [{address, name, serial, rssi, last}]}` | 주변 키링 목록(가까운 순, 기본 4초). `serial` = 광고에 실린 serial 뒷자리 6글자, `rssi` 0 = 지금 연결된 키링, `last` = 전에 연결한 키링. 등록 화면의 키링 고르기 |
| `ble.connect` | `{address?}` | `{name, mtu}` | `address`(ble.scan에서 고른 키링)가 있으면 그 키링(연결 중인 다른 키링은 끊음). 없으면: 이미 연결돼 있으면 그대로, 아니면 전에 쓰던 키링, 없으면 가장 가까운 `MOIDA-KEY`(10초 검색). foreground service 시작. 오류: `NO_PERMISSION` `BLUETOOTH_OFF` `NOT_FOUND` `CONNECT_FAILED` |
| `ble.disconnect` | – | `{}` | 사용자가 끊음. 다시 연결하지 않고 서비스도 멈춤 |
| `ble.status` | – | `{state, name}` | |
| `ble.write` | `{data}` | `{}` | 프레임 하나(base64)를 RX에 응답 있는 쓰기. 프레임 나누기·ACK는 웹(`frames.ts`)이 한다 |
| `ble.readIdentity` | – | `{value}` | 등록 정보 JSON. 본딩 전이면 본딩 → 안드로이드가 숫자 확인 창. 오류: `BOND_FAILED` `NOT_SUPPORTED`(옛 펌웨어) |
| `notify.status` | – | `{access, enabled, senderOnly, apps}` | 폰 알림 → 키링 설정. `access` = 설정 > 알림 접근 허용 여부, `apps` = 보낼 앱 패키지 |
| `notify.configure` | `{enabled?, senderOnly?, apps?}` | `notify.status`와 같음 | 준 값만 바꾼다. 네이티브에 저장(백그라운드에서 읽음) |
| `notify.openAccess` | – | `{}` | 알림 접근 설정 화면을 띄운다. 돌아오면 웹이 `notify.status`를 다시 부른다 |
| `notify.apps` | – | `{apps: [{package, label, icon}]}` | 홈 화면 앱 목록 (`icon` = 72px PNG data URL) |
| `widgets.configure` | `{baseUrl, token, expiresAt, gate}` 또는 `{token: null}` | `{}` | 백그라운드 위젯 갱신용 토큰(서버 `POST /widgets/feed-token`, 30일, `GET /widgets` 전용). 앱을 켤 때·로그인할 때마다 웹이 새로 넘긴다. `baseUrl`은 절대 주소(웹이 페이지 주소 기준으로 풀어 넘김. 상대 주소가 오면 네이티브가 `WEB_APP_URL` 기준으로 푼다). `null`이면 지움(등록 해제) |

## 4. 이벤트

| event | data | 언제 |
|---|---|---|
| `push.tokenRefresh` | `{token}` | `FirebaseMessagingService.onNewToken` |
| `push.received` | 푸시 `data` 그대로 | 앱이 **켜져 있을 때** 푸시 수신 (`onMessageReceived`). JS가 알림 목록을 새로 받고 키링에도 표시 |
| `push.opened` | 푸시 `data` 그대로 | 사용자가 알림을 눌러 앱을 열었을 때. JS가 알림 화면(`#/notices`)으로 이동 |
| `ble.state` | `{state, name?}` | 연결 상태가 바뀔 때 (`connecting` = 끊겨서 다시 연결하는 중 포함) |
| `ble.notify` | `{data}` | 키링 TX 알림(ACK·HELLO) 한 건, base64 |
| `notify.posted` | `{dwell, label, title, value}` | 앱 화면이 떠 있을 때 고른 앱의 새 알림. 웹이 ALERT로 키링에 보낸다 (백그라운드면 네이티브가 직접 보낸다) |
| `widgets.tokenInvalid` | – | 백그라운드 갱신 중 서버가 위젯 토큰을 거절함(세션 끊김 등). 웹이 새 토큰을 받아 `widgets.configure` |

**키링 연결 유지 (Android):** 연결은 `ble/KeyringLink.kt`(앱 전체에 하나)가 갖고, `ble/KeyringService.kt`(foreground service, connectedDevice)가 프로세스를 살려 둔다.
앱이 백그라운드여도 연결이 유지되고, 끊기면 키링이 다시 보일 때 자동으로 다시 연결한다. 시스템이 프로세스를 죽였다 살리면(START_STICKY) 전에 쓰던 키링에 다시 연결한다.
**백그라운드 위젯 갱신 (Android, `ble/WidgetFeed.kt`):** 위젯은 서버가 만든다 (ARCHITECTURE D2).
앱 화면이 떠 있으면 웹이 `GET /widgets`를 받아 키링에 보내고, 앱이 백그라운드·꺼짐이면 이 서비스 안에서 네이티브가 같은 응답을 받아 보낸다
(서버가 알려 준 `nextRefreshSec`마다). 네이티브는 정의서를 모르고 서버가 준 WIDGET_PUT 바이트(`message`)를 그대로 보낸다.
네이티브가 다시 맡을 때(앱이 백그라운드로 감·다시 연결됨·칸 구성이 바뀜)는 서버가 준 `sync`(`GET /widgets?tz=분`: 시계 → 전체 삭제) 뒤 모든 위젯, 그 뒤로는 바뀐 칸만. 네이티브는 메시지 형식을 모른다.
프레임 seq는 웹이 0부터, 네이티브가 128부터 쓴다 (`ble/KeyringMessenger.kt`, 앱 전체에 하나: 위젯 갱신과 폰 알림이 같이 쓴다).
**폰 알림 (Android, `notify/NotificationRelay.kt`):** 사용자가 고른 앱의 새 알림을 ALERT로 보낸다(진행 중 알림·묶음 요약·10초 안의 같은 내용은 건너뜀, 키링이 연결돼 있을 때만).
위젯과 같은 규칙: 앱 화면이 떠 있으면 `notify.posted`로 웹에 넘기고, 백그라운드면 네이티브가 ALERT 바이트를 만들어 보낸다 (`notify/AlertMessage.kt`, 웹 `encodeAlert`와 같은 바이트: `shared/test-vectors/alert.json`).
refresh token은 네이티브에 넘기지 않는다: 두 쪽이 같이 쓰면 서로 교체해 서버가 재사용으로 보고 세션을 끊는다.

## 5. 서버가 보내는 푸시 내용

```jsonc
{
  "notification": { "title": "(광고) 이벤트", "body": "…" },
  "data": { "type": "notice", "noticeId": "7", "showOnKeyring": "1", "keyringText": "점검 23시" },   // 테스트 푸시는 {type:"test"}
  "android": { "priority": "high", "notification": { "channel_id": "moida_notices" } }
}
```

- **채널 ID**는 관리자 > 환경설정 > 푸시의 값과 같아야 한다 (기본 `moida_notices`). 앱 시작 때 채널을 만든다.
- 앱이 백그라운드면 `notification` 부분은 OS가 알아서 띄운다. 그것을 누르면 런처 Activity가 `intent.extras`에 `data` 값을 담아 열린다 → 그 값으로 `push.opened`.
- 앱이 포그라운드면 `onMessageReceived`가 불린다 → `push.received` 이벤트 (필요하면 직접 알림도 띄움).
- 나중에 백그라운드 BLE가 붙으면 `showOnKeyring == "1"`일 때 네이티브가 바로 키링에 `keyringText`를 보낼 수 있다.

## 6. Android 준비

코드는 되어 있다 (`moida_android/app/src/main/java/kr/ai/moida/keyring/`):
`bridge/MoidaBridge.kt`(통로), `push/Push.kt`(채널·권한·토큰), `push/MoidaMessagingService.kt`(수신), `MainActivity.kt`(메서드 등록·알림 눌러 열기).
`window.MoidaAndroid`는 앱 화면 주소(`WEB_APP_URL`, 디버그면 `WEB_DEV_URL`)의 메인 프레임에만 들어간다 (`WebViewCompat.addWebMessageListener`).

남은 일 (Firebase 콘솔):
1. Android 앱 등록 → 패키지 이름 **`kr.ai.moida.keyring`** → `google-services.json`을 `moida_android/app/`에 넣는다.
   없으면 빌드는 되지만 푸시는 `unavailable`이다 (빌드 로그에 경고).
2. 프로젝트 설정 > 서비스 계정 > **새 비공개 키 생성** → JSON 내용을 관리자 > 환경설정 > API 키 > `FCM_SERVICE_ACCOUNT`에 붙여 넣고 연결 테스트.
3. 관리자 > 환경설정 > 푸시 > "푸시 보내기" 켜기 → 테스트 푸시로 확인.

`google-services.json`(앱용)과 서비스 계정 키(서버용, **비밀**)는 다른 파일이다. 둘 다 저장소에 올리지 않는다 (`google-services.json`은 .gitignore). 빌드하는 컴퓨터마다 Firebase 콘솔(프로젝트 `moida-719c2`)에서 받아 `moida_android/app/`에 둔다.

## 7. iOS (나중에)

APNs 인증 키(.p8)를 Firebase 콘솔에 올리고, FirebaseMessaging으로 토큰을 받는다. 브릿지 메서드·이벤트는 위와 같다.
