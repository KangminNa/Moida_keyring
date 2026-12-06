import type { InstalledFunction } from './functions/types';

const KEY = 'moida.installed.v1';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 설치한 기능 목록 저장. 지금은 WebView의 localStorage, 네이티브 런타임에서는 네이티브가 보관한다. */
export class InstalledStore {
  constructor(private readonly storage: KeyValueStorage) {}

  load(): InstalledFunction[] {
    try {
      const raw = this.storage.getItem(KEY);
      return raw ? (JSON.parse(raw) as InstalledFunction[]) : [];
    } catch {
      return [];
    }
  }

  save(list: InstalledFunction[]) {
    this.storage.setItem(KEY, JSON.stringify(list));
  }
}

export class MemoryStorage implements KeyValueStorage {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}
