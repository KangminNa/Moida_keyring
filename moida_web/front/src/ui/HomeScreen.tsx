import { useState, type ReactNode } from 'react';
import { codeMessage } from '../core/server/errors';
import type { KeyRuntime, RuntimeSnapshot } from '../core/runtime';
import { findDefinition } from '../core/functions/catalog';
import { DEVICE_WIDGET_MAX } from '../core/protocol';
import type { LinkKind } from '../core/bridge/types';
import { LiveKeyring } from './OledScreen';
import { Logo } from './Logo';

const LINK_LABEL: Record<LinkKind, string> = {
  'web-bluetooth': '키링 연결 (Bluetooth)',
  virtual: '가상 키링',
  native: '키링 연결',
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
  /** 헤더 아래 메뉴 (키링 이름·문의하기 등) */
  menu?: ReactNode;
}

export function HomeScreen({ runtime, snap, onAdd, onEdit, menu }: Props) {
  const { link, installed, status, log } = snap;
  const [showLog, setShowLog] = useState(false);
  const connected = link.state === 'connected';

  return (
    <main className="screen">
      <header className="topbar">
        <h1 className="brand-title"><Logo />MOIDA KEY</h1>
        <span className={`pill pill-${link.state}`}>
          <span className="dot" />
          {link.state === 'connected' ? link.deviceName : link.state === 'connecting' ? '연결 중…' : '연결 안 됨'}
        </span>
      </header>
      {menu}

      <section className="device">
        <LiveKeyring emulator={runtime.mirror} />
        <p className="device-caption">
          {connected ? '키링에 표시 중인 화면' : '키링을 연결하면 이 화면이 그대로 표시됩니다'}
        </p>
        <div className="device-actions">
          {connected ? (
            <button className="btn btn-ghost" onClick={() => runtime.disconnect()}>연결 끊기</button>
          ) : (
            runtime.availableLinks().map((k) => (
              <button
                key={k}
                className={k === 'virtual' ? 'btn btn-ghost' : 'btn btn-primary'}
                disabled={link.state === 'connecting'}
                onClick={() => runtime.connect(k)}
              >
                {LINK_LABEL[k]}
              </button>
            ))
          )}
          {connected && (
            <button
              className="btn btn-ghost"
              onClick={() =>
                runtime.sendAlert({ dwell: 6, label: '카카오톡', title: '엄마', value: '저녁 7시에 집에서 먹을 거지? 반찬 해 놨어' })
              }
            >
              테스트 알림
            </button>
          )}
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>내 위젯</h2>
          <span className="muted">{installed.length} / {DEVICE_WIDGET_MAX}</span>
        </div>

        {installed.length === 0 && (
          <div className="empty">
            <p>아직 추가한 기능이 없습니다.</p>
            <p className="muted">버스, 날씨, 디데이처럼 키링에 띄울 기능을 추가해 보세요.</p>
          </div>
        )}

        <ul className="cards">
          {installed.map((inst) => {
            const def = findDefinition(inst.functionId);
            const st = status[inst.instanceId];
            const summary = def?.settings
              .map((s) => (s.type === 'select' ? s.options?.find((o) => o.value === inst.settings[s.key])?.label : inst.settings[s.key]))
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={inst.instanceId} className={`card ${inst.enabled ? '' : 'card-off'}`}>
                <button className="card-main" onClick={() => onEdit(inst.instanceId)}>
                  <span className="card-title">{def?.name ?? inst.functionId}</span>
                  {summary && <span className="card-sub">{summary}</span>}
                  <span className={`card-status ${st?.error ? 'is-error' : ''}`}>
                    {!inst.enabled ? '꺼짐' : st?.running ? '갱신 중…' : st?.error ? `오류: ${codeMessage(st.error)}` : timeAgo(st?.lastRunAt)}
                  </span>
                </button>
                <label className="switch" aria-label={`${def?.name} 켜기/끄기`}>
                  <input
                    type="checkbox"
                    checked={inst.enabled}
                    onChange={(e) => runtime.setEnabled(inst.instanceId, e.target.checked)}
                  />
                  <span />
                </label>
              </li>
            );
          })}
        </ul>

        <button className="btn btn-add" onClick={onAdd} disabled={installed.length >= DEVICE_WIDGET_MAX}>
          + 기능 추가
        </button>
      </section>

      <section>
        <button className="link-btn" onClick={() => setShowLog((v) => !v)}>
          {showLog ? '기록 숨기기' : '기록 보기'}
        </button>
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
      </section>
    </main>
  );
}
