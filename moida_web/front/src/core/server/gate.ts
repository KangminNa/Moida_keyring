// ⚠ 임시: 앱 테스트 게이트 — 출시 전에 지운다 (서버: server/src/app-api/gate.ts).
// 관리자 계정으로 로그인한 폰만 앱을 쓸 수 있다. 게이트 토큰은 localStorage에 두고 모든 요청에 헤더로 보낸다.

import { GATE_HEADER } from '@moida/shared';

export { GATE_HEADER };
const KEY = 'moida.gate';

// 저장소가 없는 환경(테스트 등)에서는 게이트 없이 동작한다
const store = (): Storage | null => (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' ? localStorage : null);

export const gateToken = {
  get: () => store()?.getItem(KEY) ?? null,
  set: (t: string) => store()?.setItem(KEY, t),
  clear: () => store()?.removeItem(KEY),
};

/** 서버가 게이트 토큰을 거절했을 때(만료·관리자 비활성화): 토큰을 지우고 처음부터 (로그인 화면) */
export function onGateRejected() {
  gateToken.clear();
  location.replace(location.pathname);
}

export async function gateStatus(baseUrl: string): Promise<{ required: boolean; ok: boolean }> {
  const t = gateToken.get();
  const res = await fetch(`${baseUrl}/gate/status`, { headers: t ? { [GATE_HEADER]: t } : {} });
  if (res.status === 404) return { required: false, ok: true };   // 게이트가 없는 서버
  if (!res.ok) throw new Error(`HTTP_${res.status}`);
  return res.json();
}

export async function gateLogin(baseUrl: string, email: string, password: string): Promise<void> {
  const res = await fetch(`${baseUrl}/gate/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string; message?: string };
  if (!res.ok || !data.token) throw new Error(data.message ?? data.error ?? `로그인하지 못했습니다 (HTTP ${res.status})`);
  gateToken.set(data.token);
}
