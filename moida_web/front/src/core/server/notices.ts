// 앱 알림 받기 — 앱이 열려 있는 동안 주기적으로 서버에 묻는다 (주기는 관리자 설정 app.remote.noticePollMinutes).
// "키링에도 표시"인 새 알림은 키링 화면에 한 번 띄운다. 푸시는 네이티브 연동 후.

import type { KeyRuntime } from '../runtime';
import type { KeyValueStorage } from '../store';
import type { AppNotice, ServerApi } from './api';

const SHOWN_KEY = 'moida.notice.shownOnKeyring';

export interface NoticeState {
  items: AppNotice[];
  unread: number;
  loaded: boolean;
}

export class NoticeService {
  private state: NoticeState = { items: [], unread: 0, loaded: false };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly api: ServerApi,
    private readonly runtime: KeyRuntime,
    private readonly storage: KeyValueStorage,
  ) {}

  getState = () => this.state;

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  /** 로그인(키링 등록) 상태에서만 호출 */
  start(pollMinutes: number) {
    this.stop();
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), Math.max(1, pollMinutes) * 60_000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refresh() {
    try {
      const { items } = await this.api.notices();
      this.set({ items, unread: items.filter((n) => !n.read).length, loaded: true });
      await this.showOnKeyring(items);
    } catch {
      // 네트워크 등: 다음 주기에 다시
    }
  }

  async markRead(ids: number[]) {
    const unread = ids.filter((id) => this.state.items.some((n) => n.id === id && !n.read));
    if (!unread.length) return;
    const items = this.state.items.map((n) => (unread.includes(n.id) ? { ...n, read: true } : n));
    this.set({ items, unread: items.filter((n) => !n.read).length, loaded: true });
    await this.api.readNotices(unread).catch(() => undefined);
  }

  /** 키링에 아직 안 띄운 "키링에도 표시" 알림을 한 번씩 */
  private async showOnKeyring(items: AppNotice[]) {
    const shown = new Set<number>(JSON.parse(this.storage.getItem(SHOWN_KEY) ?? '[]') as number[]);
    const fresh = items.filter((n) => n.showOnKeyring && n.keyringText && !n.read && !shown.has(n.id));
    for (const n of fresh) {
      await this.runtime.sendAlert({ dwell: 8, label: n.level === 'important' ? 'MOIDA 중요' : 'MOIDA 알림', title: n.keyringText!, value: '' });
      shown.add(n.id);
    }
    if (fresh.length) this.storage.setItem(SHOWN_KEY, JSON.stringify([...shown].slice(-200)));
  }

  private set(s: NoticeState) {
    this.state = s;
    this.listeners.forEach((l) => l());
  }
}
