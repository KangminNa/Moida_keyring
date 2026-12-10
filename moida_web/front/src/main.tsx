import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LocalAdapterClient } from './core/adapters/client';
import { WebRuntime } from './core/runtime';
import { serverWidgetSource } from './core/widgets';
import { ServerApi } from './core/server/api';
import { SessionStore } from './core/server/session';
import { FunctionSync } from './core/server/sync';
import { NoticeService } from './core/server/notices';
import { PushService } from './core/server/push';
import { BackgroundFeed } from './core/server/feed';
import { LoginWatcher } from './core/server/login';
import { PhoneNotify } from './core/phoneNotify';
import { NativeBridge } from './core/bridge/native';
import { App } from './ui/App';
import { Gate } from './ui/GateScreen';
import { raster } from './ui/raster';
import { go } from './ui/router';
import { detectPlatform, type Services } from './ui/services';
import './ui/styles.css';

// 지금은 JS 런타임. 네이티브 앱에서는 WebRuntime → NativeRuntime, localStorage → 네이티브 저장소로 바꾼다.
const storage = localStorage;
const session = new SessionStore(storage);
const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:8787';
const api = new ServerApi(apiUrl, session, (code) =>
  go(code === 'NO_SESSION' ? '/welcome' : `/replaced?code=${encodeURIComponent(code)}`, { replace: true }),
);

// 등록 전 둘러보기용 가짜 데이터 (등록 후 위젯은 서버가 만든다)
const adapters = new LocalAdapterClient();
// 네이티브 브릿지 (브라우저에서는 available=false → 푸시·네이티브 BLE는 조용히 꺼짐)
const bridge = new NativeBridge();
const runtime = new WebRuntime(adapters, storage, bridge);
runtime.mirror.raster = raster;   // 미리보기 화면에 글자를 그리는 변환기
const sync = new FunctionSync(runtime, api, () => !!session.get());
// 로그인(키링 등록)하면: 위젯은 서버가 만들고, 앱이 백그라운드일 때는 네이티브가 서버 위젯을 키링에 보낸다(위젯 전용 토큰).
// 등록 전 둘러보기에서는 앱 안 가짜 데이터로
const serverWidgets = serverWidgetSource(api);
const feed = new BackgroundFeed(bridge, api);
const login = new LoginWatcher(session, [
  { onLogin: () => runtime.setWidgetSource(serverWidgets), onLogout: () => runtime.setWidgetSource(null) },
  { onLogin: () => void feed.ensure(), onLogout: () => void feed.clear() },
]);
const notices = new NoticeService(api, runtime, storage);
const push = new PushService(bridge, api, storage, {
  onOpened: (data) => {
    if (data.type === 'notice') {
      go('/notices');
      void notices.refresh();
    }
  },
  onReceived: () => void notices.refresh(),
});

// 폰 알림 → 키링 (안드로이드 앱. 앱 화면이 떠 있을 때 네이티브가 넘긴 알림을 보낸다)
const phoneNotify = new PhoneNotify(bridge, (a) => runtime.sendAlert(a));

const services: Services = { runtime, api, session, sync, notices, push, phoneNotify, storage, appVersion: __APP_VERSION__, platform: detectPlatform() };

// 서버와 주고받는 일은 테스트 게이트(관리자 로그인)를 통과한 뒤에 시작한다 (⚠ 임시, ui/GateScreen.tsx)
let started = false;
const start = () => {
  if (started) return;
  started = true;
  login.start();
  runtime.start();
  sync.start();
  void push.ready();
  phoneNotify.start();
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gate baseUrl={apiUrl} onOpen={start}>
      <App s={services} />
    </Gate>
  </StrictMode>,
);
