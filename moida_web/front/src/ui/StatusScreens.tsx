import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, type PublicConfig } from '../core/server/api';
import { errorMessage } from '../core/server/errors';
import { go } from './router';
import { LAST_LINK_KEY, compareVersion, type Services } from './services';
import { Logo } from './Logo';

type Phase = { kind: 'checking' } | { kind: 'down'; error: string } | { kind: 'maintenance'; message: string } | { kind: 'update'; min: string };

/**
 * R0 시작: 원격 설정 → 점검·업데이트 확인 → 세션 있으면 홈(이메일 미인증이면 이메일 화면), 없으면 등록.
 */
export function StartScreen({ s, onConfig, onOffline }: { s: Services; onConfig: (c: PublicConfig) => void; onOffline: () => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setPhase({ kind: 'checking' });
      let config: PublicConfig;
      try {
        config = await s.api.config();
      } catch (e) {
        if (!cancelled) setPhase({ kind: 'down', error: errorMessage(e) });
        return;
      }
      if (cancelled) return;
      onConfig(config);
      if (config.app.maintenance.on) return setPhase({ kind: 'maintenance', message: config.app.maintenance.message });
      if (compareVersion(s.appVersion, config.app.minAppVersion) < 0) return setPhase({ kind: 'update', min: config.app.minAppVersion });

      if (!s.session.get()) return go('/welcome', { replace: true });
      try {
        const me = await s.api.me();
        s.session.patch({ name: me.name, email: me.email, emailVerified: me.emailVerified });
        // 전에 쓰던 키링에 다시 연결 (앱이면 네이티브가 이미 붙잡고 있는 연결을 그대로 받는다)
        const last = s.storage.getItem(LAST_LINK_KEY);
        if (last === 'virtual' || (last === 'native' && s.runtime.availableLinks().includes('native'))) void s.runtime.connect(last);
        go(me.emailVerified ? '/home' : '/register/profile?emailOnly=1', { replace: true });
      } catch (e) {
        // 세션을 잃었으면 api가 이미 안내 화면으로 보냈다. 그 밖(네트워크 등)은 저장된 설정으로 계속
        if (!(e instanceof ApiError) || e.code === 'NETWORK') go('/home', { replace: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (phase.kind === 'checking') return <Center logo title="MOIDA KEY" body="확인하는 중…" />;
  if (phase.kind === 'maintenance') return <Center title="점검 중입니다" body={phase.message || '잠시 후 다시 이용해 주세요.'} action={<button className="btn btn-ghost" onClick={() => setAttempt((n) => n + 1)}>다시 확인</button>} />;
  if (phase.kind === 'update') return <Center title="업데이트가 필요합니다" body={`이 버전(${s.appVersion})은 더 이상 지원하지 않습니다. ${phase.min} 이상으로 업데이트해 주세요.`} />;
  return (
    <Center
      title="서버에 연결할 수 없습니다"
      body={`${phase.error}\n(${s.api.baseUrl})`}
      action={
        <>
          <button className="btn btn-primary" onClick={() => setAttempt((n) => n + 1)}>다시 시도</button>
          {import.meta.env.DEV && <button className="btn btn-ghost" onClick={onOffline}>서버 없이 둘러보기 (개발용)</button>}
        </>
      }
    />
  );
}

/** 다른 폰이 키링을 이어받았거나, 세션이 끝났을 때 */
export function ReplacedScreen({ code }: { code: string }) {
  const text: Record<string, [string, string]> = {
    SESSION_REPLACED: ['다른 기기에서 이 키링을 등록했어요', '키링은 폰 한 대에만 연결됩니다. 이 폰에서 다시 쓰려면 키링을 다시 등록해 주세요. 본인이 한 것이 아니라면 키링 버튼을 10초 눌러 공장 초기화하세요.'],
    KEYRING_SUSPENDED: ['이용이 정지된 키링입니다', '문의는 이메일 또는 고객센터로 해 주세요.'],
    SESSION_EXPIRED: ['오래 사용하지 않아 연결이 끝났어요', '키링을 다시 등록하면 설정이 그대로 돌아옵니다.'],
  };
  const [title, body] = text[code] ?? ['연결이 끊겼어요', '키링을 다시 등록해 주세요. 같은 키링이면 설정이 그대로 돌아옵니다.'];
  return <Center title={title} body={body} action={<button className="btn btn-primary" onClick={() => go('/welcome', { replace: true })}>키링 다시 등록</button>} />;
}

export function Center({ title, body, action, logo }: { title: string; body?: string; action?: ReactNode; logo?: boolean }) {
  return (
    <main className={`center-screen${logo ? ' splash' : ''}`}>
      <Logo size={logo ? 72 : 48} />
      <h1>{title}</h1>
      {body && <p className="muted pre">{body}</p>}
      {action && <div className="col-actions">{action}</div>}
    </main>
  );
}
