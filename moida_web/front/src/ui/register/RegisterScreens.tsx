// 키링 등록 = 로그인 (docs/APP_DESIGN.md §2 R1~R6)
// 환영·약관 → 준비 → 찾기 → 숫자 확인(서버 등록) → [새 키링] 이름·이메일 → 인증 코드 → 완료
//                                                  [쓰던 키링] 복원 안내 → 홈

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import type { LinkKind } from '../../core/bridge/types';
import type { FoundKeyring } from '../../core/bridge/nativeBle';
import { webBluetoothAvailable } from '../../core/bridge/webBluetooth';
import { errorMessage, isCode } from '../../core/server/errors';
import { LiveKeyring } from '../OledScreen';
import { back, go } from '../router';
import { LAST_LINK_KEY, type AppState, type Services } from '../services';
import { Logo } from '../Logo';
import { FunctionIcon, Icon } from '../Icon';
import { Page } from '../Page';

const STEP_COUNT = 5;   // 약관 · 준비 · 찾기 · 확인 · 이메일

/** 등록 화면 틀: 진행 막대 + 큰 제목 + 아래 고정 버튼 */
function Shell({ step, title, desc, children, footer, canBack = true }: {
  step?: number;
  title: ReactNode;
  desc?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  canBack?: boolean;
}) {
  return (
    <Page onBack={canBack ? back : undefined} progress={step !== undefined ? (step + 1) / STEP_COUNT : undefined} title={title} desc={desc} footer={footer}>
      {children}
    </Page>
  );
}

// ---------------------------------------------------------------- R1 환영·약관

const KIND_LABEL: Record<string, string> = {
  terms: '이용약관',
  privacy: '개인정보 수집·이용',
  age14: '만 14세 이상이에요',
  marketing: '이벤트·혜택 알림 받기',
};

export function WelcomeScreen({ app }: { app: AppState }) {
  const terms = app.config?.terms;
  const kinds = terms ? [...terms.required, ...(['marketing'] as const).filter((k) => !terms.required.includes(k))] : [];
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  if (!terms) {
    return (
      <Shell title="서버 설정을 불러오지 못했어요" canBack={false} footer={<button className="btn btn-primary btn-block" onClick={() => go('/start', { replace: true })}>처음으로</button>} />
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
    <Shell
      step={0}
      canBack={false}
      title={<><Logo size={44} /><span className="title-break">키링을 이 폰에<br />등록할게요</span></>}
      desc="버스 도착, 날씨, 디데이처럼 원하는 정보를 키링 화면에 띄워 드려요. 시작하려면 약관에 동의해 주세요."
      footer={<button className="btn btn-primary btn-block" disabled={!allRequired} onClick={next}>동의하고 시작하기</button>}
    >
      <div className="agree">
        <label className="agree-all">
          <Tick checked={all} onChange={toggleAll} />
          약관 전체 동의
        </label>
        <ul className="agree-list">
          {kinds.map((k) => {
            const required = terms.required.includes(k);
            return (
              <li key={k} className="agree-item">
                <label>
                  <Tick plain checked={!!checked[k]} onChange={(v) => setChecked({ ...checked, [k]: v })} />
                  <span className={`agree-kind${required ? ' req' : ''}`}>{required ? '필수' : '선택'}</span>
                  {KIND_LABEL[k] ?? k}
                </label>
                {url(k) && <a className="agree-view" href={url(k)} target="_blank" rel="noreferrer">보기</a>}
              </li>
            );
          })}
        </ul>
      </div>
      <p className="note">약관 버전 {terms.version}</p>
    </Shell>
  );
}

/** 둥근 체크. plain이면 테두리 없이 체크 표시만 (약관 각 항목) */
function Tick({ checked, onChange, plain }: { checked: boolean; onChange: (v: boolean) => void; plain?: boolean }) {
  return (
    <span className={`tick${plain ? ' tick-plain' : ''}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><Icon name="check" size={plain ? 22 : 16} /></span>
    </span>
  );
}

// ---------------------------------------------------------------- R2 준비

export function PrepareScreen({ s, app }: { s: Services; app: AppState }) {
  const kinds = s.runtime.availableLinks();
  const choose = (k: LinkKind) => {
    app.setFlow({ linkKind: k });
    go('/register/scan');
  };
  const options: { kind: LinkKind; icon: string; title: string; sub: string }[] = [
    { kind: 'native', icon: 'key', title: '내 키링', sub: '블루투스로 연결해요. 앱을 닫아도 연결이 유지돼요.' },
    { kind: 'web-bluetooth', icon: 'key', title: '내 키링 (블루투스)', sub: '브라우저에서 블루투스로 연결해요.' },
    { kind: 'virtual', icon: 'code', title: '가상 키링', sub: '개발용. 하드웨어 없이 등록 흐름을 확인해요.' },
  ];
  return (
    <Shell step={1} title="키링을 준비해 주세요">
      <ol className="steps-guide">
        <li>키링을 켜고 휴대폰 가까이 두세요.</li>
        <li>휴대폰의 블루투스를 켜 주세요.</li>
        <li>연결할 때 키링 화면의 숫자와 휴대폰의 숫자가 같은지 확인해요.</li>
      </ol>
      <ul className="choice" aria-label="연결할 키링">
        {options.filter((o) => kinds.includes(o.kind)).map((o) => (
          <li key={o.kind}>
            <button onClick={() => choose(o.kind)}>
              <span className="fn-icon"><Icon name={o.icon} size={22} /></span>
              <span className="row-text">
                <span className="row-title">{o.title}</span>
                <span className="row-sub">{o.sub}</span>
              </span>
              <Icon name="chevron" size={20} className="row-chev" />
            </button>
          </li>
        ))}
      </ul>
      {!webBluetoothAvailable() && !kinds.includes('native') && (
        <p className="notice-box">
          {s.platform === 'android' || s.platform === 'ios'
            ? '앱에서 실제 키링을 연결하는 기능은 준비 중이에요. 지금은 휴대폰 Chrome 브라우저에서 등록할 수 있어요.'
            : '이 브라우저는 블루투스 연결을 지원하지 않아요. Chrome(PC·Android)에서 열어 주세요.'}
        </p>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------- R3 찾기

/** 신호 세기 → 거리 느낌 */
function distanceText(k: FoundKeyring): string {
  if (k.rssi === 0) return '지금 연결돼 있어요';
  if (k.rssi >= -60) return '아주 가까워요';
  if (k.rssi >= -75) return '가까워요';
  return '조금 멀어요';
}

export function ScanScreen({ s, app }: { s: Services; app: AppState }) {
  const kind = app.flow.linkKind;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // native: 찾은 키링 목록 (null = 아직 찾지 않음)
  const [found, setFound] = useState<FoundKeyring[] | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  useEffect(() => {
    if (!kind) go('/register/prepare', { replace: true });
  }, [kind]);

  const connect = async (address?: string) => {
    if (!kind) return;
    setBusy(true);
    setPicking(address ?? null);
    setError(null);
    const why = await s.runtime.connect(kind, address);
    setBusy(false);
    setPicking(null);
    const link = s.runtime.getSnapshot().link;
    if (link.state === 'connected') {
      s.storage.setItem(LAST_LINK_KEY, kind);
      go('/register/confirm');
    } else {
      // 사용자가 브라우저 목록을 닫은 경우 등은 일반 안내
      setError(why && kind === 'native' ? why : '키링에 연결하지 못했어요. 키링이 켜져 있는지, 가까이 있는지 확인해 주세요.');
    }
  };

  const scan = async () => {
    setBusy(true);
    setError(null);
    try {
      const list = await s.runtime.scanNearby();
      setFound(list);
      if (!list.length) setError('주변에서 키링을 찾지 못했어요. 키링이 켜져 있는지, 휴대폰 가까이 있는지 확인해 주세요.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (kind === 'virtual') {
    return (
      <Shell step={2} title="가상 키링에 연결할게요" desc="이 브라우저 안에 있는 키링이에요.">
        <ul className="choice">
          <li>
            <button onClick={() => connect()} disabled={busy}>
              <span className="fn-icon"><Icon name="code" size={22} /></span>
              <span className="row-text">
                <span className="row-title">MOIDA-KEY</span>
                <span className="row-sub">가상 키링</span>
              </span>
              {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="chevron" size={20} className="row-chev" />}
            </button>
          </li>
        </ul>
        {error && <p className="notice-box is-error">{error}</p>}
      </Shell>
    );
  }

  // 앱(native): 주변 키링을 찾아 목록에서 고른다
  if (kind === 'native' && found?.length) {
    return (
      <Shell
        step={2}
        title="어떤 키링을 등록할까요?"
        desc="키링 화면에 나온 번호(MK1-…)의 끝자리와 같은 키링을 골라 주세요. 키링 버튼을 짧게 누르면 번호가 나와요."
        footer={<button className="btn btn-ghost btn-block" onClick={scan} disabled={busy}>{busy && !picking ? <><span className="spinner" aria-hidden="true" /> 찾는 중</> : '다시 찾기'}</button>}
      >
        <ul className="choice">
          {found.map((k) => (
            <li key={k.address}>
              <button onClick={() => connect(k.address)} disabled={busy}>
                <span className="fn-icon"><Icon name="key" size={22} /></span>
                <span className="row-text">
                  <span className="row-title">{k.serial ? `MOIDA-KEY ${k.serial}` : k.name}</span>
                  <span className="row-sub">{distanceText(k)}{k.last ? ' · 전에 연결한 키링' : ''}</span>
                </span>
                {picking === k.address ? <span className="spinner" aria-hidden="true" /> : <Icon name="chevron" size={20} className="row-chev" />}
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="notice-box is-error">{error}</p>}
      </Shell>
    );
  }

  return (
    <Shell
      step={2}
      title="키링을 찾을게요"
      desc={kind === 'native' ? '키링을 휴대폰 가까이 두고 버튼을 눌러 주세요. 주변 키링 목록이 나와요.' : '버튼을 누르면 주변 키링 목록이 떠요. MOIDA-KEY를 고르세요.'}
      footer={
        <button className="btn btn-primary btn-block" onClick={() => (kind === 'native' ? scan() : connect())} disabled={busy}>
          {busy ? <><span className="spinner" aria-hidden="true" /> 찾는 중</> : '주변 키링 찾기'}
        </button>
      }
    >
      <div className={`radar${busy ? ' on' : ''}`} aria-hidden="true">
        <span /><span /><span />
        <i><Icon name="key" size={30} /></i>
      </div>
      {error && <p className="notice-box is-error">{error}</p>}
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

  const lost = link.state !== 'connected' && (
    <p className="notice-box is-error">
      키링 연결이 끊겼어요. <button className="text-btn" onClick={() => go('/register/scan', { replace: true })}>다시 찾기</button>
    </p>
  );

  if (code) {
    return (
      <Shell
        step={3}
        title="키링 화면의 숫자와 같나요?"
        desc="숫자가 같아야 다른 사람의 키링에 잘못 연결되지 않아요."
        footer={<>
          <button className="btn btn-primary btn-block" disabled={busy} onClick={confirm}>{busy ? <><span className="spinner" aria-hidden="true" /> 등록하는 중</> : '네, 같아요'}</button>
          <button className="btn btn-ghost btn-block" disabled={busy} onClick={mismatch}>달라요</button>
        </>}
      >
        {lost}
        <p className="code-big" aria-label={`확인 숫자 ${code.split('').join(' ')}`}>{code.slice(0, 3)} {code.slice(3)}</p>
        {link.kind === 'virtual' && (
          <div className="preview">
            <LiveKeyring emulator={s.runtime.mirror} />
            <div className="preview-foot">가상 키링 화면</div>
          </div>
        )}
        {error && <p className="notice-box is-error">{error}</p>}
      </Shell>
    );
  }

  if (code === null) {
    return (
      <Shell
        step={3}
        title="휴대폰에 뜨는 창에서 연결을 눌러 주세요"
        footer={<>
          <button className="btn btn-primary btn-block" disabled={busy} onClick={confirm}>
            {busy ? <><span className="spinner" aria-hidden="true" /> 휴대폰에서 확인해 주세요</> : '등록 시작'}
          </button>
          <button className="btn btn-ghost btn-block" disabled={busy} onClick={mismatch}>취소</button>
        </>}
      >
        {lost}
        <span className="pair-icon" aria-hidden="true"><Icon name="key" size={28} /></span>
        <ol className="steps-guide">
          <li>‘등록 시작’을 누르면 휴대폰에 블루투스 연결 요청 창이 떠요.</li>
          <li>창의 6자리 숫자가 키링 화면의 숫자와 같은지 확인하세요.</li>
          <li>같으면 창에서 연결(페어링)을 누르세요.</li>
        </ol>
        <p className="note">숫자가 다르면 연결하지 마세요. 다른 사람의 키링일 수 있어요. 화면 없는 개발 보드는 시리얼 로그의 PAIRING CODE를 보세요.</p>
        {error && <p className="notice-box is-error">{error}</p>}
      </Shell>
    );
  }

  return (
    <Shell step={3} title="키링을 준비하는 중이에요">
      {lost}
      {!error && <p className="waiting"><span className="spinner" aria-hidden="true" /> 잠시만 기다려 주세요</p>}
      {error && <p className="notice-box is-error">{error}</p>}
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
    <Shell
      step={4}
      canBack={false}
      title={emailOnly ? '이메일을 인증해 주세요' : '키링 이름과\n이메일을 알려 주세요'}
      desc={emailOnly ? '문의 답변과 중요한 안내를 이메일로 보내 드려요.' : '이메일은 로그인용이 아니라 연락용이에요. 인증 코드를 보내 드려요.'}
      footer={<button className="btn btn-primary btn-block" form="profile-form" disabled={busy}>{busy ? <><span className="spinner" aria-hidden="true" /> 보내는 중</> : '인증 코드 받기'}</button>}
    >
      <form id="profile-form" className="form" onSubmit={submit}>
        {!emailOnly && (
          <div className="field">
            <label htmlFor="r-name">키링 이름</label>
            <input id="r-name" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} required />
          </div>
        )}
        <div className="field">
          <label htmlFor="r-email">이메일</label>
          <input id="r-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="name@example.com" />
        </div>
        {error && <p className="notice-box is-error">{error}</p>}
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
    <Shell
      step={4}
      title="인증 코드를 입력해 주세요"
      desc={<><strong>{sent.sentTo}</strong>로 보낸 {sent.length}자리 숫자를 입력해 주세요.</>}
      footer={<button className="btn btn-primary btn-block" form="code-form" disabled={busy || code.length !== sent.length}>{busy ? <><span className="spinner" aria-hidden="true" /> 확인 중</> : '확인'}</button>}
    >
      <form id="code-form" className="form" onSubmit={verify}>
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
        {error && <p className="notice-box is-error">{error}</p>}
      </form>
      <div className="inline-actions">
        <button className="text-btn" onClick={resend} disabled={waitLeft > 0}>
          {waitLeft > 0 ? `다시 보내기 (${waitLeft}초)` : '코드 다시 보내기'}
        </button>
        <button className="text-btn muted-btn" onClick={() => go('/register/profile?emailOnly=1', { replace: true })}>이메일 주소 바꾸기</button>
      </div>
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
    <Shell
      canBack={false}
      title="다시 오셨네요"
      desc={`${stored?.name ?? '키링'}을(를) 이 폰에 연결했어요.`}
      footer={<button className="btn btn-primary btn-block" onClick={next} disabled={count === null && !error}>계속하기</button>}
    >
      {count === null && !error && <p className="waiting"><span className="spinner" aria-hidden="true" /> 이전 설정을 불러오는 중</p>}
      {count !== null && <p className="notice-box">이전 설정 <strong>{count}개</strong>를 그대로 불러왔어요.</p>}
      {error && <p className="notice-box is-error">설정을 불러오지 못했어요: {error}</p>}
      {stored?.email && <p className="note">등록된 이메일: {stored.email}</p>}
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
    <Shell
      canBack={false}
      title={`${name} 등록을 마쳤어요`}
      desc="키링에 무엇을 띄울까요? 나중에 홈에서 언제든 추가할 수 있어요."
      footer={<button className="btn btn-primary btn-block" onClick={() => go('/home', { replace: true })}>{added.length ? '홈으로' : '나중에 할게요'}</button>}
    >
      <ul className="choice">
        <li>
          <button onClick={addWeather} disabled={added.includes('weather')}>
            <FunctionIcon functionId="weather" />
            <span className="row-text">
              <span className="row-title">날씨</span>
              <span className="row-sub">{added.includes('weather') ? '추가했어요' : '서울 날씨를 바로 추가해요'}</span>
            </span>
            {added.includes('weather') ? <Icon name="check" size={20} className="row-chev" /> : <Icon name="plus" size={20} className="row-chev" />}
          </button>
        </li>
        <li>
          <button onClick={() => go('/setup/bus-arrival')}>
            <FunctionIcon functionId="bus-arrival" />
            <span className="row-text">
              <span className="row-title">버스 도착 정보</span>
              <span className="row-sub">정류장과 버스 번호를 골라요</span>
            </span>
            <Icon name="chevron" size={20} className="row-chev" />
          </button>
        </li>
      </ul>
      {error && <p className="notice-box is-error">{error}</p>}
    </Shell>
  );
}
