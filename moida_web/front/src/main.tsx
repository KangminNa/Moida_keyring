import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RoutingAdapterClient } from './core/adapters/client';
import { WebRuntime } from './core/runtime';
import { ServerApi } from './core/server/api';
import { SessionStore } from './core/server/session';
import { FunctionSync } from './core/server/sync';
import { NoticeService } from './core/server/notices';
import { PushService } from './core/server/push';
import { NativeBridge } from './core/bridge/native';
import { App } from './ui/App';
import { raster } from './ui/raster';
import { go } from './ui/router';
import { detectPlatform, type Services } from './ui/services';
import './ui/styles.css';

// 지금은 JS 런타임. 네이티브 앱에서는 WebRuntime → NativeRuntime, localStorage → 네이티브 저장소로 바꾼다.
const storage = localStorage;
const session = new SessionStore(storage);
const api = new ServerApi(import.meta.env.VITE_API_URL ?? 'http://localhost:8787', session, (code) =>
  go(code === 'NO_SESSION' ? '/welcome' : `/replaced?code=${encodeURIComponent(code)}`, { replace: true }),
);

// 버스·지하철·날씨는 서버 어댑터(키·캐시·한도), 키링 등록 전에는 앱 안 가짜 데이터
const adapters = new RoutingAdapterClient((name, params) => api.adapter(name, params), () => !!session.get());
const runtime = new WebRuntime(adapters, storage);
runtime.mirror.raster = raster;   // 미리보기 화면에 글자를 그리는 변환기
const sync = new FunctionSync(runtime, api, () => !!session.get());
const notices = new NoticeService(api, runtime, storage);
// 네이티브 브릿지 (브라우저에서는 available=false → 푸시 기능은 조용히 꺼짐)
const bridge = new NativeBridge();
const push = new PushService(bridge, api, storage, {
  onOpened: (data) => {
    if (data.type === 'notice') {
      go('/notices');
      void notices.refresh();
    }
  },
  onReceived: () => void notices.refresh(),
});

const services: Services = { runtime, api, session, sync, notices, push, storage, appVersion: __APP_VERSION__, platform: detectPlatform() };

runtime.start();
sync.start();
void push.ready();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App s={services} />
  </StrictMode>,
);
