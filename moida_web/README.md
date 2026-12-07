# moida_web

MOIDA KEY의 웹 쪽 코드. npm workspaces로 묶여 있다.

| 폴더 | 패키지 | 내용 |
|---|---|---|
| [front/](front/) | `@moida/front` | WebView 앱 (Vite + React + TS). 기능 추가·설정·키링 미리보기, JS 런타임, 가상 키링 |
| [server/](server/) | `@moida/server` | API·어댑터 서버 (Node + Hono + PostgreSQL/Drizzle). 외부 API 변환·캐시, 기기·키링·설정 저장 |
| [admin/](admin/) | `@moida/admin` | 관리자 콘솔 (Vite + React). 회원(키링)·문의·환경설정(API 키·메일·어댑터·원격 설정)·감사 로그·관리자 계정 |
| [shared/](shared/) | `@moida/shared` | front와 server가 함께 쓰는 타입 (어댑터 응답 규격 등) |

## 시작

```sh
cd moida_web
npm install
npm run dev            # DB + 앱 API(:8787) + 관리자 API(:8788, 이 컴퓨터에서만) + 관리자 화면(:5174)
npm run dev:all        # 위 + 앱 front(:5173)
```

`npm run dev`가 순서대로 하는 일:
0. 이 프로젝트의 이전 서버·화면 프로세스가 포트를 쓰고 있으면 끔 (다른 프로그램이면 끄지 않고 알림)
1. `server/.env`가 없으면 만들고, 비어 있는 `SECRETS_MASTER_KEY`를 채움 (이미 있는 값은 그대로)
2. Docker로 Postgres를 띄우고 준비될 때까지 기다림 (`127.0.0.1:5433`)
3. DB 마이그레이션
4. 서버와 관리자 화면을 함께 실행 (Ctrl+C 한 번에 같이 종료)

**처음 한 번:** 관리자가 없으면 서버 로그에 `설정 코드: ABCD-EFGH` 상자가 나온다. http://localhost:5174 에서 그 코드를 넣고 첫 관리자(소유자)를 만든다. 이후 관리자는 화면의 [관리자 계정]에서 추가한다.

| 명령 | 내용 |
|---|---|
| `npm run dev:server` / `dev:admin` / `dev:front` | 하나씩 실행 |
| `npm run stop` | 남아 있는 이 프로젝트의 서버·화면 프로세스 끄기 (`npm run dev`도 시작 전에 자동으로 함) |
| `npm run db:up` / `db:down` | DB만 켜기 / 끄기 (데이터는 볼륨에 남음) |
| `npm run db:migrate` | 마이그레이션 |
| `npm run admin:reset-password -- --email …` | 관리자 비밀번호 재설정 (다른 owner가 없을 때. 서버 터미널에서만) |
| `npm run typecheck` / `npm test` | 전체 타입 검사 / 테스트 |

## 개발 vs 운영

| | 개발 (`npm run dev`) | 운영 (`npm run prod:up`) |
|---|---|---|
| Postgres·Redis | Docker (`server/docker-compose.yml`, 이 PC에서만 5433·6380) | Docker (`docker-compose.yml`, 바깥에 포트 안 엶) |
| API 서버 | 이 PC에서 Node로 실행, 저장하면 자동 재시작 | Docker 이미지 (`Dockerfile`의 `server` 단계), 시작할 때 마이그레이션 |
| 관리자 화면 | Vite 개발 서버 :5174 → 관리자 API :8788 | 빌드 결과를 nginx가 제공 :8081 (이 서버 127.0.0.1에만), `/admin` API도 같은 주소 |
| 앱 API 입구 | :8787 직접 | nginx :8080 → 서버 (TLS는 그 앞단에서) |
| 앱 화면 | Vite :5173 (`dev:all`) | nginx가 앱 API와 같은 도메인의 `/`에서 제공 (Android WebView가 이 주소를 연다) |
| 캐시·요청 제한·로그인 잠금 | Redis (`REDIS_URL` 없으면 메모리) | Redis |

### 운영 실행
```sh
cd moida_web
npm install                       # package-lock.json 갱신 (이미지가 이 lock으로 설치)
npm run db:generate -w @moida/server   # 스키마를 바꿨다면 마이그레이션 파일을 먼저 만들어 둔다
cp .env.example .env              # 비밀번호·키·포트 채우기 (docker compose가 알아서 읽는다)
npm run prod:up                   # 빌드 + 실행
npm run prod:logs                 # 서버 로그. 관리자가 없으면 "설정 코드" 상자가 나온다
```
- 기존 프록시(80·443)가 도메인별로 넘긴다: 앱 도메인 → `127.0.0.1:PUBLIC_PORT`, 관리자 도메인 → `127.0.0.1:ADMIN_PORT_LOCAL`
- 프록시는 `X-Forwarded-For`를 넘겨야 한다 (로그인 잠금·IP 차단이 사용자별로 동작)
- 끄기 `npm run prod:down` (데이터는 볼륨에 남음), 상태 `npm run prod:ps`

## 규칙

- front와 server가 둘 다 알아야 하는 형식(어댑터 응답, 나중에 기능 정의서)은 `shared`에 둔다.
- 외부 API 키·SMTP 설정은 **관리자 콘솔에서 관리**한다(DB 암호화). front·admin 코드에는 넣지 않는다.
- 서버 데이터 설계: [docs/SERVER_ERD.md](../docs/SERVER_ERD.md)
