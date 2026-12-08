// 화면 틀 (모든 화면 공통).
//   ┌ 뒤로 ············ 오른쪽 아이콘 ┐
//   │ (진행 막대: 등록 흐름)          │
//   │ 큰 제목                         │
//   │ 설명                            │
//   │ 내용                            │
//   └ 아래 고정 버튼 (footer) ────────┘

import type { ReactNode } from 'react';
import { Icon } from './Icon';

interface Props {
  title?: ReactNode;
  desc?: ReactNode;
  onBack?: () => void;
  /** 오른쪽 위 아이콘 버튼들 */
  actions?: ReactNode;
  /** 등록 흐름 진행 (0~1) */
  progress?: number;
  /** 화면 아래 고정 버튼 */
  footer?: ReactNode;
  /** 회색 바탕 + 흰 목록 (홈·설정·목록 화면) */
  grouped?: boolean;
  /** 제목 대신 헤더 왼쪽에 넣을 것 (홈의 로고) */
  brand?: ReactNode;
  children?: ReactNode;
}

export function Page({ title, desc, onBack, actions, progress, footer, grouped, brand, children }: Props) {
  return (
    <main className={`page${grouped ? ' page-grouped' : ''}`}>
      <header className="appbar">
        {onBack && (
          <button className="icon-btn" onClick={onBack} aria-label="뒤로">
            <Icon name="back" />
          </button>
        )}
        {brand}
        <span className="appbar-fill" />
        {actions}
      </header>
      {progress !== undefined && (
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          <span style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
      {(title || desc) && (
        <div className="page-head">
          {title && <h1>{title}</h1>}
          {desc && <p>{desc}</p>}
        </div>
      )}
      <div className="page-body">{children}</div>
      {footer && <div className="cta-bar">{footer}</div>}
    </main>
  );
}

/** 흰 바탕 목록 묶음 (구분선으로 나눈 줄들). title은 묶음 위 작은 제목 */
export function Group({ title, aside, children }: { title?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="group">
      {(title || aside) && (
        <div className="group-head">
          {title && <h2>{title}</h2>}
          {aside && <span className="group-aside">{aside}</span>}
        </div>
      )}
      <ul className="rows">{children}</ul>
    </section>
  );
}

/** 목록 한 줄: [아이콘] 제목/설명 [오른쪽]. onClick이 있으면 눌리는 줄 (오른쪽 화살표) */
export function Row({ icon, title, sub, meta, right, onClick, disabled, danger, className }: {
  icon?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  meta?: ReactNode;
  right?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  className?: string;
}) {
  const body = (
    <>
      {icon}
      <span className="row-text">
        <span className={`row-title${danger ? ' is-danger' : ''}`}>{title}</span>
        {sub && <span className="row-sub">{sub}</span>}
        {meta && <span className="row-meta">{meta}</span>}
      </span>
    </>
  );
  return (
    <li className={`row${disabled ? ' row-off' : ''}${className ? ` ${className}` : ''}`}>
      {onClick ? (
        <button className="row-main" onClick={onClick} disabled={disabled}>
          {body}
          {!right && !disabled && <Icon name="chevron" size={20} className="row-chev" />}
        </button>
      ) : (
        <div className="row-main">{body}</div>
      )}
      {right}
    </li>
  );
}
