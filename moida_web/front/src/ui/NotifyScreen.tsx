// 설정 > 폰 알림: 고른 앱의 새 알림을 키링에 잠깐 띄운다 (안드로이드). 저장은 네이티브(notify.configure)

import { useEffect, useMemo, useState } from 'react';
import type { NotifyStatus, PhoneApp } from '../core/phoneNotify';
import { errorMessage } from '../core/server/errors';
import { back } from './router';
import { Icon } from './Icon';
import { Group, Page, Row } from './Page';
import type { Services } from './services';

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch" aria-label={label}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

export function NotifyScreen({ s }: { s: Services }) {
  const n = s.phoneNotify;
  const [st, setSt] = useState<NotifyStatus | null>(null);
  const [apps, setApps] = useState<PhoneApp[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!n.available) return;
    const load = () => n.status().then(setSt, (e) => setError(errorMessage(e)));
    load();
    n.apps().then(setApps, () => setApps([]));
    // 알림 접근 설정 화면에서 돌아오면 다시 확인
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', load);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', load);
    };
  }, [n]);

  const save = async (patch: Partial<Omit<NotifyStatus, 'access'>>) => {
    if (st) setSt({ ...st, ...patch });   // 바로 반영하고 실패하면 되돌린다
    try {
      setSt(await n.configure(patch));
    } catch (e) {
      setError(errorMessage(e));
      setSt(await n.status().catch(() => st));
    }
  };

  // 고른 앱을 위로, 그다음 이름순 (목록은 처음 불러올 때 순서로 고정해 누를 때마다 자리가 바뀌지 않게)
  const [pinned, setPinned] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (st && !pinned) setPinned(new Set(st.apps));
  }, [st, pinned]);
  const shown = useMemo(() => {
    const list = (apps ?? []).filter((a) => !q.trim() || a.label.toLowerCase().includes(q.trim().toLowerCase()));
    return [...list].sort((a, b) => Number(pinned?.has(b.package) ?? 0) - Number(pinned?.has(a.package) ?? 0));
  }, [apps, q, pinned]);

  if (!n.available) {
    return (
      <Page onBack={back} title="폰 알림">
        <p className="notice-box">폰 알림을 키링에 띄우는 기능은 안드로이드 앱에서 쓸 수 있어요.</p>
      </Page>
    );
  }

  const toggleApp = (pkg: string, on: boolean) => {
    if (!st) return;
    const next = new Set(st.apps);
    if (on) next.add(pkg);
    else next.delete(pkg);
    void save({ apps: [...next] });
  };

  return (
    <Page grouped onBack={back} title="폰 알림" desc="고른 앱에 새 알림이 오면 키링에 6초 동안 띄워요. 키링이 연결돼 있을 때만 보내요.">
      {error && <p className="notice-box is-error">{error}</p>}
      {st && !st.access && (
        <div className="notice-box">
          <p>휴대폰 설정에서 MOIDA KEY의 <b>알림 접근</b>을 허용해야 알림을 읽을 수 있어요.</p>
          <button className="btn btn-primary btn-block" onClick={() => void n.openAccess().catch((e) => setError(errorMessage(e)))}>알림 접근 허용하기</button>
          <p className="note">허용 버튼이 흐리게 보이면: 설정 &gt; 애플리케이션 &gt; MOIDA KEY &gt; 오른쪽 위 메뉴 &gt; <b>제한된 설정 허용</b>을 먼저 눌러 주세요.</p>
        </div>
      )}
      {st && (
        <Group>
          <Row
            icon={<span className="fn-icon"><Icon name="bell" size={22} /></span>}
            title="키링에 알림 띄우기"
            sub={st.access ? undefined : '알림 접근을 허용하면 켤 수 있어요'}
            right={<Switch label="키링에 알림 띄우기" checked={st.enabled && st.access} disabled={!st.access} onChange={(v) => void save({ enabled: v })} />}
          />
          <Row
            icon={<span className="fn-icon"><Icon name="message" size={22} /></span>}
            title="보낸 사람만 보기"
            sub="내용은 키링에 띄우지 않아요"
            right={<Switch label="보낸 사람만 보기" checked={st.senderOnly} onChange={(v) => void save({ senderOnly: v })} />}
          />
        </Group>
      )}
      {st && (
        <Group title="알림을 띄울 앱" aside={`${st.apps.length}개 선택`}>
          <li className="row row-search">
            <label className="search-box">
              <Icon name="search" size={20} />
              <input className="search" type="search" placeholder="앱 이름" value={q} onChange={(e) => setQ(e.target.value)} aria-label="앱 검색" />
            </label>
          </li>
          {apps === null && <li className="row"><span className="row-main"><span className="spinner" aria-hidden="true" /> 앱 목록을 불러오는 중</span></li>}
          {shown.map((a) => (
            <Row
              key={a.package}
              icon={a.icon ? <img className="app-icon" src={a.icon} alt="" /> : <span className="fn-icon"><Icon name="info" size={22} /></span>}
              title={a.label}
              right={<Switch label={`${a.label} 알림`} checked={st.apps.includes(a.package)} onChange={(v) => toggleApp(a.package, v)} />}
            />
          ))}
          {apps !== null && shown.length === 0 && <li className="row"><span className="row-main row-sub">찾는 앱이 없어요</span></li>}
        </Group>
      )}
    </Page>
  );
}
