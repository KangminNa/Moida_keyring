# Moida_keyring (MOIDA KEY)

사용자가 원하는 기능을 직접 추가해 작은 화면에 표시하는 개인용 스마트 키링 플랫폼.
설계 전체는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), 코드 규칙은 [docs/CONVENTIONS.md](docs/CONVENTIONS.md) 참고.

## 폴더 구조

| 폴더 | 내용 | 상태 |
|---|---|---|
| [hardware/](hardware/) | ESP32 펌웨어 (ESP-IDF 프로젝트) | BLE 수신·위젯 표시 구현 |
| [moida_web/](moida_web/) | 웹: `front/` WebView 앱, `server/` API·어댑터·푸시 서버, `admin/` 관리자 콘솔, `shared/` 공통 타입 | front·server·admin 구현 |
| [moida_android/](moida_android/) | Android 네이티브 (WebView 셸, 직접 만든 브릿지, BLE, 백그라운드, 알림 수집) | WebView로 서버의 앱 화면(https://keyring.moida.ai.kr/) 표시. 브릿지 없음 |
| `ios/` | iOS 네이티브 (WKWebView 셸, 직접 만든 브릿지, BLE, 백그라운드) | 아직 없음 |
| [docs/](docs/) | 설계 문서 (구조, 화면, ERD, 브릿지 약속) | |

## 펌웨어 빌드

```sh
cd hardware
source ~/.espressif/tools/activate_idf_v6.1.1.sh
idf.py build
idf.py -p /dev/cu.usbserial-0001 flash monitor
```

VS Code 작업(Tasks)과 디버그 설정은 `hardware/`에서 실행되도록 맞춰져 있습니다

개발 중에는 **새 펌웨어를 올린 뒤 처음 켤 때 키링이 공장 초기화**된다(claim secret·폰 연결·위젯 삭제). 폰에서는 앱의 등록 해제와 블루투스 설정의 `MOIDA-KEY` 기기 삭제를 한 뒤 다시 등록한다.
claim secret을 남기려면(다시 등록하면 서버 설정 복원) 또는 끄려면 `idf.py menuconfig` > MOIDA KEY > 개발용: 새 펌웨어를 올린 뒤 처음 켤 때. 출시 전에 끈다 (`main/dev_reset.c`).

## Android 앱 빌드

앱 화면은 APK에 넣지 않고 서버에서 받는다 (`https://keyring.moida.ai.kr/`, `moida.webAppUrl` gradle 속성으로 변경).
화면을 고치면 서버에 배포하는 것만으로 앱에 반영된다.

```sh
cd moida_android && ./gradlew assembleDebug   # 또는 Android Studio에서 Run
```

디버그 빌드도 기본은 운영 서버 화면을 연다. PC의 개발 화면으로 테스트하려면 `~/.gradle/gradle.properties`에 `moida.webDevUrl=http://localhost:5173/`을 넣는다 (`adb reverse tcp:5173 tcp:5173`, `adb reverse tcp:8787 tcp:8787` 필요).

디버그 빌드는 PC Chrome의 `chrome://inspect`에서 WebView를 디버깅할 수 있다.
