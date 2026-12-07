# moida_web/front

WebView에서 돌아가는 앱 UI. iOS와 Android가 같은 코드를 쓴다. (Vite + React + TypeScript)

- 맡는 일: 기능 카탈로그, 설정 화면, 키링 화면 미리보기, 기능 정의서(JSON) 관리
- 맡지 않는 일 (앱 단계에서): BLE 연결 유지, 백그라운드 갱신, 알림 수집 → 네이티브([../android](../android), [../ios](../ios))

## 실행

```sh
cd moida_web
npm install                 # workspace 전체 (front·server·shared) 한 번에
npm run dev:front           # http://localhost:5173
npm test -w @moida/front    # 프로토콜·가상 키링·화면·템플릿·런타임 테스트
npm run build:front         # front/dist (운영에서는 Docker web 이미지가 빌드해 nginx로 제공)
```

앱은 **서버(`npm run dev` — :8787)가 떠 있어야** 시작된다: 시작 → 약관 → 키링 등록(=로그인) → 이메일 인증 → 홈.
하드웨어 없이 개발할 때는 등록 단계에서 **가상 키링**을 고른다. 키링 화면(미리보기)에 뜬 6자리와 앱의 숫자를 확인하면 서버에 등록된다.
서버 없이 화면만 볼 때는 시작 화면의 **서버 없이 둘러보기 (개발용)**.

| 확인하고 싶은 것 | 방법 |
|---|---|
| 새 키링 등록 | 처음 실행 → 가상 키링 |
| 같은 키링 재등록(복원) | 홈 → 등록 해제 → 다시 등록 (설정 N개 불러옴) |
| 폰 교체 (다른 폰이 이어받음) | 다른 브라우저(또는 시크릿 창)에서 같은 가상 키링을 쓸 수 없으므로, 관리자 화면 > 회원 > 세션 끊기로 확인 |
| 공장 초기화 후 새 주인 | 홈 → 가상 키링 공장 초기화 → 등록 해제 → 다시 등록 |
| 문의 | 홈 → 문의하기 → 관리자 화면 > 문의에서 확인·답장 → 내 문의 |

서버 주소는 `.env`의 `VITE_API_URL` (기본 `http://localhost:8787`). **Android 앱(WebView)**에서는 `adb reverse tcp:8787 tcp:8787`도 해야 한다(개발 서버용 5173과 함께).

## 구조

```
src/
├── core/                    UI와 무관한 로직 (네이티브로 옮길 때 기준이 되는 코드)
│   ├── protocol.ts          BLE 프로토콜 v1 인코딩/디코딩 (펌웨어는 아직 v0)
│   ├── display/             128×64 화면 렌더러 — docs/SCREENS.md 규칙 (펌웨어가 따라 구현할 기준)
│   │   ├── bitmap.ts        1비트 화면 버퍼, 글자 그리기·말줄임·줄바꿈
│   │   ├── canvasText.ts    브라우저용 글자 변환기 (캔버스 → 흑백)
│   │   ├── format.ts        남은 시간·도착 상태·탈것 위치·디데이 계산
│   │   ├── sprites.ts       버스·열차·표지판·날씨 아이콘 픽셀 그림
│   │   └── render.ts        템플릿별 화면, 알림, 시계, 첫 화면
│   ├── emulator.ts          가상 키링 — 메시지 처리·순환·1분 이내 고정·알림 대기열
│   ├── runtime.ts           KeyRuntime 인터페이스 + WebRuntime (UI의 유일한 입구)
│   ├── store.ts             설치한 기능 저장 (localStorage)
│   ├── bridge/              키링 연결: webBluetooth / virtual (native 예정)
│   ├── functions/           기능 정의서 타입·템플릿 치환·기본 카탈로그
│   └── adapters/            어댑터 클라이언트 (local 지금 / http 서버 생기면)
└── ui/                      화면 (홈·기능 추가·설정)
```

### 네이티브로 넘어갈 때 바뀌는 곳

| 지금 | 앱 단계 |
|---|---|
| `WebRuntime`: JS가 기능을 실행·스케줄링 | `NativeRuntime`: 같은 `KeyRuntime` 인터페이스로 설치·설정만 네이티브에 넘김 |
| `WebBluetoothLink` / `VirtualLink` | 네이티브 BLE (직접 만든 브릿지로 호출) |
| `LocalAdapterClient` | `HttpAdapterClient` (어댑터 서버) |

UI 코드(`src/ui`)는 바꾸지 않는다. `src/main.tsx`에서 무엇을 끼울지만 바꾼다.

### 기능 추가하기

[src/core/functions/catalog.ts](src/core/functions/catalog.ts)에 정의서를 추가한다. 설정 화면은 `settings`로 자동 생성된다.
데이터 가공이 필요하면 어댑터를 만든다 (지금은 [src/core/adapters/local](src/core/adapters/local), 나중엔 서버).

- 날씨: Open-Meteo 실제 데이터
- 버스·지하철·점심: 가짜 데이터 (실제 API는 어댑터 서버에서 처리, D3·D4)
- 화면 배치는 [docs/SCREENS.md](../docs/SCREENS.md). 미리보기 글꼴은 근사치(실제 기기는 픽셀 폰트)

## web-console

Chrome의 Web Bluetooth로 키링에 위젯을 직접 보내 보는 단일 파일 테스트 페이지.
[web-console/index.html](web-console/index.html)을 Chrome에서 열면 된다.

## 앱에 넣을 때 (예정)

프레임워크 없이 **브릿지를 직접 만든다.**
Android `WebView` / iOS `WKWebView`가 `npm run build` 결과물(`dist/`)을 로드하고,
JS ↔ 네이티브 호출은 직접 정의한 브릿지로 주고받는다. 네이티브 프로젝트는 저장소 루트의 `android/`, `ios/`에 둔다.
