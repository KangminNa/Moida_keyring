// 화면들이 함께 쓰는 것들 (App에서 만들어 props로 내려준다)

import type { KeyRuntime } from '../core/runtime';
import type { PublicConfig, ClaimResult, ServerApi } from '../core/server/api';
import type { SessionStore } from '../core/server/session';
import type { FunctionSync } from '../core/server/sync';
import type { NoticeService } from '../core/server/notices';
import type { PushService } from '../core/server/push';
import type { LinkKind } from '../core/bridge/types';
import type { KeyValueStorage } from '../core/store';
import type { PhoneNotify } from '../core/phoneNotify';

export interface Services {
  runtime: KeyRuntime;
  api: ServerApi;
  session: SessionStore;
  sync: FunctionSync;
  notices: NoticeService;
  push: PushService;
  phoneNotify: PhoneNotify;
  storage: KeyValueStorage;
  appVersion: string;
  platform: 'android' | 'ios' | 'web';
}

/** 등록 흐름 동안 화면 사이에 넘기는 값 (메모리) */
export interface RegisterFlow {
  agreements: { kind: string; version: string; agreed: boolean }[];
  linkKind?: LinkKind;
  claim?: ClaimResult;
  emailSent?: { email: string; sentTo: string; resendAfter: number; length: number; at: number };
}

export interface AppState {
  config: PublicConfig | null;
  flow: RegisterFlow;
  setFlow: (patch: Partial<RegisterFlow>) => void;
  /** 개발용: 서버 없이 둘러보기 */
  offline: boolean;
}

export const LAST_LINK_KEY = 'moida.lastLink';

export function detectPlatform(): Services['platform'] {
  const ua = navigator.userAgent;
  const w = window as unknown as { MoidaAndroid?: unknown; webkit?: { messageHandlers?: { moida?: unknown } } };
  if (w.MoidaAndroid || /; wv\)/.test(ua) || location.hostname === 'appassets.androidplatform.net') return 'android';
  if (w.webkit?.messageHandlers?.moida) return 'ios';
  return 'web';
}

/** "1.2.10" vs "1.10.0" */
export function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
