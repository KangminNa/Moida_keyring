// 키링 등록 = 로그인 (docs/APP_DESIGN.md §2 R1~R6)
// 환영·약관 → 준비 → 찾기 → 숫자 확인(서버 등록) → [새 키링] 이름·이메일 → 인증 코드 → 완료
//                                                  [쓰던 키링] 복원 안내 → 홈

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import type { LinkKind } from '../../core/bridge/types';
import { webBluetoothAvailable } from '../../core/bridge/webBluetooth';
import { errorMessage, isCode } from '../../core/server/errors';
import { LiveKeyring } from '../OledScreen';
import { back, go } from '../router';
import { LAST_LINK_KEY, type AppState, type Services } from '../services';
import { Logo } from '../Logo';

const STEPS = ['약관', '준비', '찾기', '확인', '이메일'];

function Steps({ at }: { at: number }) {
  return (
    <ol className="steps" aria-label="등록 단계">
      {STEPS.map((s, i) => (
        <li key={s} className={i === at ? 'on' : i < at ? 'done' : ''} aria-current={i === at ? 'step' : undefined}>{s}</li>
      ))}
    </ol>
  );
}

function Shell({ step, title, children, canBack = true }: { step?: number; title: string; children: ReactNode; canBack?: boolean }) {
  return (
    <main className="screen">
      <header className="topbar">
        {canBack && <button className="back" onClick={back} aria-label="뒤로">‹</button>}
        {title === 'MOIDA KEY' ? <h1 className="brand-title"><Logo />{title}</h1> : <h1>{title}</h1>}
      </header>
      {step !== undefined && <Steps at={step} />}
      {children}
    </main>
  );
}

// ---------------------------------------------------------------- R1 환영·약관

const KIND_LABEL: Record<string, string> = {
  terms: '이용약관 동의',
  privacy: '개인정보 수집·이용 동의',
  age14: '만 14세 이상입니다',
  marketing: '광고성 정보 수신 동의',
};

export function WelcomeScreen({ app }: { app: AppState }) {
  const terms = app.config?.terms;
  const kinds = terms ? [...terms.required, ...(['marketing'] as const).filter((k) => !terms.required.includes(k))] : [];
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  if (!terms) {
    return (
      <Shell title="MOIDA KEY" canBack={false}>
        <p className="is-error">서버 설정을 불러오지 못했습니다.</p>
        <button className="btn btn-primary" onClick={() => go('/start', { replace: true })}>처음으로</button>
      </Shell>
    );
  }

  const allRequired = terms.required.every((k) => checked[k]);
  const all = kinds.every((k) => checked[k]);
  const toggleAll = () => setChecked(Object.fromEntries(kinds.map((k) => [k, !all])));
  const url = (k: string) => (k === 'terms' ? terms.termsUrl : k === 'privacy' ? terms.privacyUrl : '');

  const next = () => {
    app.setFlow({ agreements: kinds.map((k) => ({ kind: k, version: terms.version, agreed: !!checked[k] })) });
    go('/register/prepare');
  };

  return (
    <Shell title="MOIDA KEY" step={0} canBack={false}>
      <p className="lead">원하는 정보를, 키링에.<br />먼저 키링을 이 폰에 등록할게요.</p>
      <div className="card terms">
        <label className="check all">
          <input type="checkbox" checked={all} onChange={toggleAll} /> 모두 동의
        </label>
        {kinds.map((k) => (
          <div key={k} className="check-row">
            <label className="check">
              <input type="checkbox" checked={!!checked[k]} onChange={(e) => setChecked({ ...checked, [k]: e.target.checked })} />
              {KIND_LABEL[k] ?? k} <span className={terms.required.includes(k) ? 'req' : 'muted'}>({terms.required.includes(k) ? '필수' : '선택'})</span>
            </label>
            {url(k) && <a href={url(k)} target="_blank" rel="noreferrer">보기</a>}
          </div>
        ))}
        <p className="muted small">약관 버전 {terms.version}</p>
      </div>
      <button className="btn btn-primary btn-block" disabled={!allRequired} onClick={next}>동의하고 시작</button>
    </Shell>
  );
}

// ---------------------------------------------------------------- R2 준비

export function PrepareScreen({ s, app }: { s: Services; app: AppState }) {
  const kinds = s.runtime.availableLinks();
  const choose = (k: LinkKind) => {
    app.setFlow({ linkKind: k });
    go('/register/scan');
  };
  return (
    <Shell title="키링 준비" step={1}>
      <ol className="howto">
        <li>키링을 켜고 폰 가까이 두세요.</li>
        <li>폰의 블루투스를 켜 주세요.</li>
        <li>키링 화면에 숫자가 나오면 앱의 숫자와 같은지 확인합니다.</li>
      </ol>
      <h2>어떤 키링을 등록할까요?</h2>
      <ul className="cards">
        {kinds.includes('native') && (
          <li className="card">
            <button className="card-main" onClick={() => choose('native')}>
              <span className="card-title">내 키링</span>
              <span className="card-sub">블루투스로 연결합니다. 앱이 꺼져 있어도 연결을 유지해요.</span>
            </button>
          </li>
        )}
        {kinds.includes('web-bluetooth') && (
          <li className="card">
            <button className="card-main" onClick={() => choose('web-bluetooth')}>
              <span className="card-title">Bluetooth 키링</span>
              <span className="card-sub">실제 키링. 휴대폰 블루투스로 연결합니다.</span>
            </button>
          </li>
        )}
        {kinds.includes('virtual') && (
          <li className="card">
            <button className="card-main" onClick={() => choose('virtual')}>
              <span className="card-title">가상 키링 (개발용)</span>
              <span className="card-sub">이 브라우저 안의 키링. 하드웨어 없이 등록 흐름을 확인합니다.</span>
            </button>
          </li>
        )}
      </ul>
      {!webBluetoothAvailable() && !kinds.includes('native') && (
        <p className="muted small">
          {s.platform === 'android' || s.platform === 'ios'
            ? '앱에서 실제 키링을 연결하는 기능은 준비 중이에요. 지금은 휴대폰 Chrome 브라우저에서 등록할 수 있어요.'
            : '이 브라우저는 Bluetooth 연결을 지원하지 않아요. Chrome(PC·Android)에서 열어 주세요.'}
        </p>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------- R3 찾기

export function ScanScreen({ s, app }: { s: Services; app: AppState }) {
  const kind = app.flow.linkKind;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!kind) go('/register/prepare', { replace: true });
  }, [kind]);

  const connect = async () => {
    if (!kind) return;
    setBusy(true);
    setError(null);
    const why = await s.runtime.connect(kind);
    setBusy(false);
    const link = s.runtime.getSnapshot().link;
    if (link.state === 'connected') {
      s.storage.setItem(LAST_LINK_KEY, kind);
      go('/register/confirm');
    } else {
      // 사용자가 브라우저 목록을 닫은 경우 등은 일반 안내
      setError(why && kind === 'native' ? why : '키링에 연결하지 못했습니다. 키링이 켜져 있는지, 가까이 있는지 확인해 주세요.');
    }
  };

  return (
    <Shell title="키링 찾기" step={2}>
      {kind === 'virtual' ? (
        <ul className="cards">
          <li className="card">
            <button className="card-main" onClick={connect} disabled={busy}>
              <span className="card-title">MOIDA-KEY · 가상 키링</span>
              <span className="card-sub">이 브라우저</span>
            </button>
            <span className="chev">›</span>
          </li>
        </ul>
      ) : (
        <>
          <div className={`radar${busy ? ' on' : ''}`} aria-hidden="true">
            <span /><span /><span />
            <i>🔑</i>
          </div>
          <p className="muted center">
            {kind === 'native'
              ? <>버튼을 누르면 가장 가까운 <strong>MOIDA-KEY</strong>에 연결해요. 키링을 휴대폰 가까이 두세요.</>
              : <>버튼을 누르면 주변 키링 목록이 떠요. <strong>MOIDA-KEY</strong>를 고르세요.</>}
          </p>
          <button className="btn btn-primary btn-block" onClick={connect} disabled={busy}>{busy ? '찾는 중…' : '주변 키링 찾기'}</button>
        </>
      )}
      {error && <p className="is-error">{error}</p>}
    </Shell>
  );
}

// ---------------------------------------------------------------- R4 숫자 확인 → 서버 등록

export function ConfirmScreen({ s, app }: { s: Services; app: AppState }) {
  // undefined = 준비 중, null = 폰 OS가 숫자 확인 창을 띄움(실제 키링), 문자열 = 앱이 숫자를 보여 줌(가상 키링)
  const [code, setCode] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const link = useSyncExternalStore(s.runtime.subscribe, () => s.runtime.getSnapshot().link);

  useEffect(() => {
    let alive = true;
    s.runtime.startPairing().then(
      (c) => alive && setCode(c),
      (e) => alive && setError(errorMessage(e)),
    );
    return () => {
      alive = false;
      void s.runtime.endPairing();
    };
  }, [s.runtime]);

  const mismatch = async () => {
    await s.runtime.endPairing();
    await s.runtime.disconnect();
    go('/register/scan', { replace: true });
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = await s.runtime.identifyDevice();
      await s.runtime.endPairing();
      const claim = await s.api.claim({
        serial: id.serial,
        claimSecret: id.claimSecret,
        phone: { id: s.session.phoneId(), platform: s.platform, appVersion: s.appVersion },
        keyring: { hwModel: id.hwModel, fwVersion: id.fwVersion, display: id.display },
        agreements: app.flow.agreements,
      });
      s.session.start({ keyringId: claim.keyringId, name: claim.name, email: claim.email, emailVerified: claim.emailVerified }, claim);
      app.setFlow({ claim });
      if (claim.restored) {
        go('/register/restored', { replace: true });
      } else {
        await s.runtime.replaceInstalled([]);   // 새 키링은 빈 상태에서 시작
        go('/register/profile', { replace: true });
      }
    } catch (e) {
      if (isCode(e, 'TERMS_REQUIRED')) {
        alert(errorMessage(e));
        go('/welcome', { replace: true });
        return;
      }
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="숫자 확인" step={3}>
      {link.state !== 'connected' && <p className="is-error">키링 연결이 끊겼습니다. <button className="link-btn" onClick={() => go('/register/scan', { replace: true })}>다시 찾기</button></p>}
      {code && (
        <>
          <p className="lead center">키링 화면의 숫자가 아래와 같나요?</p>
          <p className="code-big" aria-label={`확인 숫자 ${code.split('').join(' ')}`}>{code.slice(0, 3)} {code.slice(3)}</p>
          {link.kind === 'virtual' && (
            <div className="device">
              <LiveKeyring emulator={s.runtime.mirror} />
              <p className="device-caption">가상 키링 화면</p>
            </div>
          )}
          <button className="btn btn-primary btn-block" disabled={busy} onClick={confirm}>{busy ? '등록하는 중…' : '네, 같아요'}</button>
          <button className="btn btn-ghost btn-block" disabled={busy} onClick={mismatch}>달라요</button>
          <p className="muted small">숫자가 같아야 다른 사람의 키링에 잘못 연결되지 않습니다.</p>
        </>
      )}
      {code === null && (
        <>
          <div className="pair-hint">
            <span className="pair-icon" aria-hidden="true">🔐</span>
            <p className="lead">‘등록 시작’을 누르면 휴대폰에 <strong>블루투스 연결 요청</strong> 창이 떠요.</p>
          </div>
          <ol className="howto">
            <li>창에 나온 6자리 숫자가 <strong>키링 화면의 숫자</strong>와 같은지 확인하세요.</li>
            <li>같으면 창에서 <strong>연결(페어링)</strong>을 누르세요.</li>
          </ol>
          <button className="btn btn-primary btn-block" disabled={busy} onClick={confirm}>
            {busy ? <><span className="spinner" aria-hidden="true" /> 휴대폰에서 확인해 주세요…</> : '등록 시작'}
          </button>
          <button className="btn btn-ghost btn-block" disabled={busy} onClick={mismatch}>취소</button>
          <p className="muted small">숫자가 다르면 연결하지 마세요. 다른 사람의 키링일 수 있어요. (화면 없는 개발 보드는 시리얼 로그의 PAIRING CODE)</p>
        </>
      )}
      {code === undefined && !error && (
        <p className="muted waiting"><span className="spinner" aria-hidden="true" /> 키링을 준비하는 중…</p>
      )}
      {error && <p className="is-error">{error}</p>}
    </Shell>
  );
}

// ---------------------------------------------------------------- R5a 이름·이메일

export function ProfileScreen({ s, app, emailOnly }: { s: Services; app: AppState; emailOnly: boolean }) {
  const stored = s.session.get();
  const [name, setName] = useState(stored?.name ?? '내 키링');
  const [email, setEmail] = useState(app.flow.emailSent?.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!emailOnly && name.trim() && name.trim() !== stored?.name) {
        await s.api.updateMe({ name: name.trim() });
        s.session.patch({ name: name.trim() });
      }
      const r = await s.api.sendEmailCode(email.trim());
      app.setFlow({ emailSent: { email: email.trim(), sentTo: r.sentTo, resendAfter: r.resendAfter, length: r.length, at: Date.now() } });
      go('/register/email');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={emailOnly ? '이메일 인증' : '키링 이름과 이메일'} step={4} canBack={false}>
      {emailOnly && <p className="muted">키링에 연결된 이메일 인증이 아직 끝나지 않았어요. 문의 답변과 중요한 안내를 이메일로 보내 드려요.</p>}
      <form className="form" onSubmit={submit}>
        {!emailOnly && (
          <div className="field">
            <label htmlFor="r-name">키링 이름</label>
            <input id="r-name" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} required />
          </div>
        )}
        <div className="field">
          <label htmlFor="r-email">이메일 <span className="req">*</span></label>
          <input id="r-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="name@example.com" />
          <small className="muted">로그인용이 아니라 연락용입니다. 인증 코드를 보내 드려요.</small>
        </div>
        {error && <p className="is-error">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? '보내는 중…' : '인증 코드 받기'}</button>
      </form>
    </Shell>
  );
}

// ---------------------------------------------------------------- R5c 인증 코드

export function EmailCodeScreen({ s, app }: { s: Services; app: AppState }) {
  const sent = app.flow.emailSent;
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!sent) go('/register/profile?emailOnly=1', { replace: true });
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [sent]);
  if (!sent) return null;

  const waitLeft = Math.max(0, Math.ceil((sent.at + sent.resendAfter * 1000 - now) / 1000));

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await s.api.verifyEmail(code.trim());
      s.session.patch({ email: r.email, emailVerified: true });
      go(app.flow.claim && !app.flow.claim.restored ? '/register/done' : '/home', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    try {
      const r = await s.api.sendEmailCode(sent.email);
      app.setFlow({ emailSent: { ...sent, sentTo: r.sentTo, resendAfter: r.resendAfter, length: r.length, at: Date.now() } });
      setCode('');
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Shell title="인증 코드 입력" step={4}>
      <p className="muted"><strong>{sent.sentTo}</strong>로 보낸 {sent.length}자리 숫자를 입력해 주세요.</p>
      <form className="form" onSubmit={verify}>
        <input
          className="code-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={sent.length}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          aria-label="인증 코드"
          autoFocus
        />
        {error && <p className="is-error">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy || code.length !== sent.length}>{busy ? '확인 중…' : '확인'}</button>
      </form>
      <button className="btn btn-ghost btn-block" onClick={resend} disabled={waitLeft > 0}>
        {waitLeft > 0 ? `다시 보내기 (${waitLeft}초)` : '코드 다시 보내기'}
      </button>
      <button className="link-btn" onClick={() => go('/register/profile?emailOnly=1', { replace: true })}>이메일 주소 바꾸기</button>
    </Shell>
  );
}

// ---------------------------------------------------------------- R5b 복원 안내

export function RestoredScreen({ s }: { s: Services }) {
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stored = s.session.get();

  useEffect(() => {
    s.sync.pull().then(setCount, (e) => setError(errorMessage(e)));
  }, [s.sync]);

  const next = () => go(stored?.emailVerified ? '/home' : '/register/profile?emailOnly=1', { replace: true });

  return (
    <Shell title="다시 오셨네요" canBack={false}>
      <p className="lead">{stored?.name ?? '키링'}을(를) 이 폰에 연결했어요.</p>
      {count === null && !error && <p className="muted">이전 설정을 불러오는 중…</p>}
      {count !== null && <p>이전 설정 <strong>{count}개</strong>를 불러왔어요.</p>}
      {error && <p className="is-error">설정을 불러오지 못했습니다: {error}</p>}
      {stored?.email && <p className="muted small">등록된 이메일: {stored.email}</p>}
      <button className="btn btn-primary btn-block" onClick={next} disabled={count === null && !error}>계속</button>
    </Shell>
  );
}

// ---------------------------------------------------------------- R6 완료

export function DoneScreen({ s }: { s: Services }) {
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const name = s.session.get()?.name ?? '키링';

  const addWeather = async () => {
    try {
      await s.runtime.install('weather', {});
      setAdded((a) => [...a, 'weather']);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Shell title="등록 완료" canBack={false}>
      <p className="lead">{name} 등록을 마쳤어요.<br />키링에 무엇을 띄울까요?</p>
      <ul className="cards">
        <li className="card">
          <button className="card-main" onClick={addWeather} disabled={added.includes('weather')}>
            <span className="card-title">날씨</span>
            <span className="card-sub">{added.includes('weather') ? '추가했어요' : '서울 날씨를 바로 추가'}</span>
          </button>
        </li>
        <li className="card">
          <button className="card-main" onClick={() => go('/setup/bus-arrival')}>
            <span className="card-title">버스 도착 정보</span>
            <span className="card-sub">정류장과 버스 번호를 입력해요</span>
          </button>
          <span className="chev">›</span>
        </li>
      </ul>
      {error && <p className="is-error">{error}</p>}
      <button className="btn btn-primary btn-block" onClick={() => go('/home', { replace: true })}>{added.length ? '홈으로' : '나중에 할게요'}</button>
    </Shell>
  );
}
