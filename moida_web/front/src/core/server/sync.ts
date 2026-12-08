// 설치 기능 동기화 (docs/SERVER_ERD.md §5)
// 설치 목록은 앱에서 바꾸고 서버로 통째로 올린다 (서버는 이 목록으로 위젯을 만든다, GET /widgets). 같은 키링을 다시 등록하면 서버 목록을 내려받는다.

import { findDefinition } from '@moida/shared';
import type { InstalledFunction } from '@moida/shared';
import type { KeyRuntime } from '../runtime';
import type { ServerApi, ServerFunction } from './api';

const DEBOUNCE_MS = 1500;

export function toServer(list: InstalledFunction[]) {
  return list.map((i, idx) => ({
    id: i.instanceId,
    functionId: i.functionId,
    functionVersion: findDefinition(i.functionId)?.version ?? 1,
    settings: i.settings,
    enabled: i.enabled,
    slot: i.widgetId,
    sortOrder: idx,
  }));
}

export function fromServer(items: ServerFunction[]): InstalledFunction[] {
  return [...items]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter((i) => findDefinition(i.functionId))   // 이 앱 버전에 없는 기능은 건너뜀
    .map((i) => ({
      instanceId: i.id,
      functionId: i.functionId,
      settings: Object.fromEntries(Object.entries(i.settings).map(([k, v]) => [k, String(v ?? '')])),
      enabled: i.enabled,
      widgetId: i.slot,
      createdAt: Date.now(),
    }));
}

export class FunctionSync {
  private last = '';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsub: (() => void) | null = null;

  constructor(
    private readonly runtime: KeyRuntime,
    private readonly api: ServerApi,
    private readonly enabled: () => boolean,
  ) {}

  /** 런타임 변경을 지켜보다가 서버로 올린다 */
  start() {
    this.last = this.fingerprint();
    this.unsub = this.runtime.subscribe(() => {
      const fp = this.fingerprint();
      if (fp === this.last || !this.enabled()) return;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.push(), DEBOUNCE_MS);
    });
  }

  stop() {
    this.unsub?.();
    if (this.timer) clearTimeout(this.timer);
  }

  async push() {
    const fp = this.fingerprint();
    try {
      await this.api.putFunctions(toServer(this.runtime.getSnapshot().installed));
      this.last = fp;
    } catch (e) {
      console.warn('설치 기능 동기화 실패 (다음 변경 때 다시 시도)', e);
    }
  }

  /** 서버 사본으로 바꾸기 (복원) */
  async pull() {
    const { items } = await this.api.getFunctions();
    const list = fromServer(items);
    await this.runtime.replaceInstalled(list);
    this.last = this.fingerprint();
    return list.length;
  }

  private fingerprint() {
    return JSON.stringify(toServer(this.runtime.getSnapshot().installed));
  }
}
