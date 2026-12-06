# Moida_keyring (MOIDA KEY)

사용자가 원하는 기능을 직접 추가해 작은 화면에 표시하는 개인용 스마트 키링 플랫폼.
설계 전체는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 참고.

## 폴더 구조

| 폴더 | 내용 | 상태 |
|---|---|---|
| [hardware/](hardware/) | ESP32 펌웨어 (ESP-IDF 프로젝트) | BLE 수신·위젯 표시 구현 |
| [moida_web/](moida_web/) | 웹: `front/` WebView 앱, `server/` API·어댑터·푸시 서버, `admin/` 관리자 콘솔, `shared/` 공통 타입 | front·server·admin 구현 |
| [moida_android/](moida_android/) | Android 네이티브 (WebView 셸, 직접 만든 브릿지, BLE, 백그라운드, 알림 수집) | WebView로 `moida_web/front/dist` 표시. 브릿지 없음 |
| `ios/` | iOS 네이티브 (WKWebView 셸, 직접 만든 브릿지, BLE, 백그라운드) | 아직 없음 |
| [docs/](docs/) | 설계 문서 (구조, 화면, ERD, 브릿지 약속) | |

## 펌웨어 빌드

```sh
cd hardware
source ~/.espressif/tools/activate_idf_v6.1.1.sh
idf.py build
idf.py -p /dev/cu.usbserial-0001 flash monitor
```

VS Code 작업(Tasks)과 디버그 설정은 `hardware/`에서 실행되도록 맞춰져 있다.

## Android 앱 빌드

웹 앱을 먼저 빌드해야 APK에 들어간다 (`moida_web/front/dist` → assets).

```sh
cd moida_web && npm install && npm run build:front
cd ../moida_android && ./gradlew assembleDebug   # 또는 Android Studio에서 Run
```

디버그 빌드는 PC Chrome의 `chrome://inspect`에서 WebView를 디버깅할 수 있다.
