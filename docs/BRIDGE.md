# 웹 ↔ 네이티브 브릿지 약속 (v1)

WebView(front)와 네이티브(Android/iOS)가 주고받는 메시지 형식. JS 쪽 구현은 `moida_web/front/src/core/bridge/native.ts`.
지금 정의된 것은 **푸시(FCM)** 뿐이다. BLE·저장소도 같은 틀에 메서드만 추가한다.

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

## 4. 이벤트

| event | data | 언제 |
|---|---|---|
| `push.tokenRefresh` | `{token}` | `FirebaseMessagingService.onNewToken` |
| `push.received` | 푸시 `data` 그대로 | 앱이 **켜져 있을 때** 푸시 수신 (`onMessageReceived`). JS가 알림 목록을 새로 받고 키링에도 표시 |
| `push.opened` | 푸시 `data` 그대로 | 사용자가 알림을 눌러 앱을 열었을 때. JS가 알림 화면(`#/notices`)으로 이동 |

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
