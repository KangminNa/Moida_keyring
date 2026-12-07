import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PublicConfig } from '../core/server/api';
import { HomeScreen } from './HomeScreen';
import { CatalogScreen } from './CatalogScreen';
import { SetupScreen } from './SetupScreen';
import { ReplacedScreen, StartScreen } from './StatusScreens';
import {
  ConfirmScreen,
  DoneScreen,
  EmailCodeScreen,
  PrepareScreen,
  ProfileScreen,
  RestoredScreen,
  ScanScreen,
  WelcomeScreen,
} from './register/RegisterScreens';
import { InquiryMineScreen, InquiryNewScreen } from './inquiry/InquiryScreens';
import { NoticeScreen } from './NoticeScreen';
import { back, go, useRoute } from './router';
import { LAST_LINK_KEY, type AppState, type RegisterFlow, type Services } from './services';

/** 등록(로그인) 없이 볼 수 있는 화면 */
const OPEN = new Set(['start', 'welcome', 'register', 'replaced']);
/** register 안에서도 등록 후(세션 필요)인 단계 */
const REGISTER_AFTER_CLAIM = new Set(['profile', 'email', 'restored', 'done']);

export function App({ s }: { s: Services }) {
  const snap = useSyncExternalStore(s.runtime.subscribe, s.runtime.getSnapshot);
  const session = useSyncExternalStore(
    (cb) => s.session.subscribe(cb),
    () => s.session.get()?.keyringId ?? null,
  );
  const route = useRoute();
  const notice = useSyncExternalStore(s.notices.subscribe, s.notices.getState);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [flow, setFlowState] = useState<RegisterFlow>({ agreements: [] });
  const [offline, setOffline] = useState(false);
  const app: AppState = { config, flow, setFlow: (p) => setFlowState((f) => ({ ...f, ...p })), offline };

  const [section = 'start', sub, third] = route.path;
  const needsSession = !offline && (!OPEN.has(section) || (section === 'register' && REGISTER_AFTER_CLAIM.has(sub ?? '')));

  // 설정을 아직 못 받았으면(새로고침 등) 시작 화면부터
  useEffect(() => {
    if (!config && !offline && section !== 'start' && section !== 'replaced') go('/start', { replace: true });
  }, [config, offline, section]);
  // 키링 등록 상태일 때만 알림 확인 (주기는 관리자 설정)
  useEffect(() => {
    if (session && config && !offline) s.notices.start(config.app.noticePollMinutes ?? 5);
    else s.notices.stop();
    return () => s.notices.stop();
  }, [session, config, offline, s.notices]);
  // 키링 등록 상태면 푸시 권한·토큰 등록 (네이티브 앱에서만)
  useEffect(() => {
    if (session && config && !offline) void s.push.start();
    else s.push.stop();
  }, [session, config, offline, s.push]);
  // 등록이 필요한 화면인데 세션이 없으면 등록으로
  useEffect(() => {
    if (config && needsSession && !session) go('/welcome', { replace: true });
  }, [config, needsSession, session]);

  if (section === 'start') {
    return <StartScreen s={s} onConfig={setConfig} onOffline={() => { setOffline(true); go('/home', { replace: true }); }} />;
  }
  if (section === 'replaced') return <ReplacedScreen code={route.query.get('code') ?? ''} />;
  if (!config && !offline) return null;
  if (needsSession && !session) return null;

  if (section === 'welcome') return <WelcomeScreen app={app} />;
  if (section === 'register') {
    switch (sub) {
      case 'prepare': return <PrepareScreen s={s} app={app} />;
      case 'scan': return <ScanScreen s={s} app={app} />;
      case 'confirm': return <ConfirmScreen s={s} app={app} />;
      case 'profile': return <ProfileScreen s={s} app={app} emailOnly={route.query.get('emailOnly') === '1'} />;
      case 'email': return <EmailCodeScreen s={s} app={app} />;
      case 'restored': return <RestoredScreen s={s} />;
      case 'done': return <DoneScreen s={s} />;
      default: go('/welcome', { replace: true }); return null;
    }
  }
  if (section === 'inquiry') {
    return sub === 'mine' ? <InquiryMineScreen s={s} /> : <InquiryNewScreen s={s} app={app} />;
  }
  if (section === 'notices') return <NoticeScreen s={s} />;
  if (section === 'catalog') {
    return <CatalogScreen onBack={back} onPick={(functionId) => go(`/setup/${functionId}`)} />;
  }
  if (section === 'setup' && sub) {
    const existing = third ? snap.installed.find((i) => i.instanceId === third) : undefined;
    return (
      <SetupScreen
        key={third ?? sub}
        runtime={s.runtime}
        functionId={sub}
        existing={existing}
        onDone={() => go('/home', { replace: true })}
        lookupApi={session && !offline ? s.api : undefined}
      />
    );
  }

  // 홈
  const stored = s.session.get();
  const unregister = async () => {
    if (!confirm('이 폰에서 키링 등록을 해제할까요? 설정은 서버에 남아 있어 다시 등록하면 돌아옵니다.')) return;
    await s.push.unregister();
    await s.api.logout().catch(() => undefined);
    s.session.clear();
    s.storage.removeItem(LAST_LINK_KEY);
    await s.runtime.disconnect();
    go('/welcome', { replace: true });
  };

  return (
    <HomeScreen
      runtime={s.runtime}
      snap={snap}
      onAdd={() => go('/catalog')}
      onEdit={(instanceId) => {
        const inst = snap.installed.find((i) => i.instanceId === instanceId);
        if (inst) go(`/setup/${inst.functionId}/${instanceId}`);
      }}
      menu={
        <nav className="home-menu">
          <span className="keyring-name">{offline ? '서버 없이 둘러보는 중 (개발용)' : stored?.name ?? '내 키링'}</span>
          {!offline && (
            <>
              <a href="#/notices">알림{notice.unread > 0 ? ` (${notice.unread})` : ''}</a>
              <a href="#/inquiry/new">문의하기</a>
              <a href="#/inquiry/mine">내 문의</a>
              <button className="link-btn" onClick={unregister}>등록 해제</button>
            </>
          )}
          {import.meta.env.DEV && snap.link.kind === 'virtual' && (
            <button
              className="link-btn"
              onClick={() => {
                if (confirm('가상 키링을 공장 초기화할까요? (비밀값이 바뀌어 다음 등록은 새 주인으로 처리됩니다)')) {
                  s.runtime.factoryResetVirtualKeyring();
                  alert('가상 키링의 비밀값을 바꿨습니다. 등록 해제 후 다시 등록해 보세요.');
                }
              }}
            >
              가상 키링 공장 초기화
            </button>
          )}
        </nav>
      }
    />
  );
}
