// 관리자 서버(/admin/*) 호출. 앱 API와 다른 포트(기본 127.0.0.1:8788)에서 따로 뜬다.
// 로그인 토큰은 sessionStorage(탭을 닫으면 로그아웃).

export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8788';
const TOKEN_KEY = 'moida.admin.token';

export type Role = 'owner' | 'operator' | 'viewer';

export interface Admin {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export const session = {
  get token() {
    return sessionStorage.getItem(TOKEN_KEY);
  },
  set(token: string) {
    sessionStorage.setItem(TOKEN_KEY, token);
  },
  clear() {
    sessionStorage.removeItem(TOKEN_KEY);
  },
};

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = session.token;
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${API_URL}/admin${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, `서버에 연결할 수 없습니다 (${API_URL})`);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') {
    session.clear();
    onUnauthorized?.();
  }
  if (!res.ok) {
    const d = data as { error?: string; message?: string };
    if (res.status === 429 && d.error === 'TOO_MANY_REQUESTS') throw new ApiError(429, '요청이 너무 많습니다. 잠시 후 다시 시도하세요.');
    throw new ApiError(res.status, d.message ?? d.error ?? `HTTP ${res.status}`);   // BLOCKED는 message에 사유
  }
  return data as T;
}

export const can = {
  operate: (a: Admin | null) => a?.role === 'owner' || a?.role === 'operator',
  own: (a: Admin | null) => a?.role === 'owner',
};
