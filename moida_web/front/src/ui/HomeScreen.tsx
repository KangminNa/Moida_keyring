import { useState } from 'react';
import { codeMessage } from '../core/server/errors';
import type { KeyRuntime, RuntimeSnapshot } from '../core/runtime';
import { findDefinition } from '@moida/shared';
import { DEVICE_WIDGET_MAX } from '@moida/shared';
import type { LinkKind } from '../core/bridge/types';
import { LiveKeyring } from './OledScreen';
import { Logo } from './Logo';
import { FunctionIcon, Icon } from './Icon';
import { Group, Page, Row } from './Page';

const LINK_LABEL: Record<LinkKind, string> = {
  'web-bluetooth': '키링 연결',
  native: '키링 연결',
  virtual: '가상 키링',
};

function timeAgo(ms?: number) {
  if (!ms) return '';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return '방금 갱신';
  if (s < 3600) return `${Math.floor(s / 60)}분 전 갱신`;
  return `${Math.floor(s / 3600)}시간 전 갱신`;
}

interface Props {
  runtime: KeyRuntime;
  snap: RuntimeSnapshot;
  onAdd: () => void;
  onEdit: (instanceId: string) => void;
  /** 안 읽은 알림 수 (없으면 알림 아이콘을 숨긴다: 서버 없이 둘러볼 때) */
  unread?: number;
  onNotices?: () => void;
  onSettings?: () => void;
  /** 키링 이름 (등록했으면) */
  name?: string;
  /** 개발용 도구 (가상 키링 초기화 등) */
  devTools?: React.ReactNode;
}

export function HomeScreen({ runtime, snap, onAdd, onEdit, unread, onNotices, onSettings, name, devTools }: Props) {
  const { link, installed, status, log } = snap;
  const [showLog, setShowLog] = useState(false);
  const connected = link.state === 'connected';
  const full = installed.length >= DEVICE_WIDGET_MAX;

  return (
    <Page
      grouped
      brand={<span className="brand"><Logo size={30} />MOIDA KEY</span>}
      actions={<>
        {onNotices && (
          <button className="icon-btn" onClick={onNotices} aria-label={unread ? `알림 ${unread}개 안 읽음` : '알림'}>
            <Icon name="bell" />
            {!!unread && <span className="badge-dot">{unread > 9 ? '9+' : unread}</span>}
          </button>
        )}
        {onSettings && (
          <button className="icon-btn" onClick={onSettings} aria-label="설정">
            <Icon name="gear" />
          </button>
        )}
      </>}
    >
      <section className="keyring" aria-label="키링 화면">
        <LiveKeyring emulator={runtime.mirror} />
        <div className="keyring-foot">
          <span className="state" role="status">
            <span className={`led led-${link.state}`} />
            {connected ? <><strong>{name ?? link.deviceName}</strong> 연결됨</> : link.state === 'connecting' ? '연결하는 중' : '연결 안 됨'}
          </span>
          <span className="keyring-actions">
            {connected ? (
              <button className="btn btn-on-device" onClick={() => runtime.disconnect()}>연결 끊기</button>
            ) : (
              runtime.availableLinks().map((k) => (
                <button key={k} className={`btn ${k === 'virtual' ? 'btn-on-device' : 'btn-primary'}`} disabled={link.state === 'connecting'} onClick={() => runtime.connect(k)}>
                  {LINK_LABEL[k]}
                </button>
              ))
            )}
          </span>
        </div>
      </section>

      <Group title="키링에 띄울 정보" aside={`${installed.length} / ${DEVICE_WIDGET_MAX}`}>
        {installed.map((inst) => {
          const def = findDefinition(inst.functionId);
          const st = status[inst.instanceId];
          const summary = def?.settings
            .filter((s) => !s.hidden)
            .map((s) => (s.type === 'select' ? s.options?.find((o) => o.value === inst.settings[s.key])?.label : inst.settings[s.key]))
            .filter(Boolean)
            .join(', ');
          const meta = !inst.enabled ? '꺼짐' : st?.running ? '갱신 중' : st?.error ? codeMessage(st.error) : timeAgo(st?.lastRunAt);
          return (
            <Row
              key={inst.instanceId}
              className={inst.enabled ? '' : 'row-off'}
              icon={<FunctionIcon functionId={inst.functionId} />}
              title={def?.name ?? inst.functionId}
              sub={summary || undefined}
              meta={meta ? <span className={st?.error && inst.enabled ? 'is-error' : ''}>{meta}</span> : undefined}
              onClick={() => onEdit(inst.instanceId)}
              right={
                <label className="switch" aria-label={`${def?.name} 켜기`}>
                  <input type="checkbox" checked={inst.enabled} onChange={(e) => runtime.setEnabled(inst.instanceId, e.target.checked)} />
                  <span />
                </label>
              }
            />
          );
        })}
        <Row
          className="row-add"
          icon={<span className="fn-icon"><Icon name="plus" size={22} /></span>}
          title={installed.length ? '정보 추가' : '첫 정보를 추가해 보세요'}
          sub={installed.length ? undefined : '버스 도착, 날씨, 디데이처럼 키링에 띄울 정보를 골라요.'}
          onClick={onAdd}
          disabled={full}
        />
      </Group>

      <details className="dev-tools">
        <summary>개발자 도구</summary>
        <div className="inline-actions">
          {connected && (
            <button className="text-btn" onClick={() => runtime.sendAlert({ dwell: 6, label: '카카오톡', title: '엄마', value: '저녁 7시에 집에서 먹을 거지? 반찬 해 놨어' })}>
              테스트 알림 보내기
            </button>
          )}
          <button className="text-btn" onClick={() => setShowLog((v) => !v)}>{showLog ? '기록 숨기기' : '기록 보기'}</button>
          {devTools}
        </div>
        {showLog && (
          <ul className="log">
            {log.length === 0 && <li className="muted">기록 없음</li>}
            {log.map((e, i) => (
              <li key={i} className={e.level === 'error' ? 'is-error' : ''}>
                <time>{new Date(e.at).toLocaleTimeString()}</time> {e.text}
              </li>
            ))}
          </ul>
        )}
      </details>
    </Page>
  );
}
