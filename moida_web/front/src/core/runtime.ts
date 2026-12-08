// UI가 사용하는 유일한 입구.
// - WebRuntime: 지금 쓰는 구현. 기능 실행·스케줄링을 JS가 직접 한다 (앱이 화면에 떠 있을 때만 동작).
// - NativeRuntime(예정): 같은 인터페이스로 설치·설정만 네이티브에 넘기고, 실행과 BLE는 네이티브가 한다 (D1).
// UI는 어느 쪽인지 몰라도 된다.

import type { AdapterClient } from './adapters/types';
import { VirtualLink } from './bridge/virtual';
import { WebBluetoothLink, webBluetoothAvailable } from './bridge/webBluetooth';
import { PAIRING_UNSUPPORTED } from './bridge/types';
import type { DeviceIdentity, DeviceLink, LinkKind, LinkState } from './bridge/types';
import { VirtualIdentity } from './bridge/virtualIdentity';
import { KeyringEmulator } from './emulator';
import { findDefinition } from './functions/catalog';
import { buildWidget, resolveParams } from './functions/template';
import type { FunctionDefinition, InstalledFunction } from './functions/types';
import {
  ACK,
  ACK_TEXT,
  DELETE_ALL,
  DEVICE_WIDGET_MAX,
  encodeAlert,
  encodeTimeSync,
  encodeWidgetDel,
  encodeWidgetPut,
  FLAG,
  type Alert,
  type DeviceInfo,
  type Widget,
} from './protocol';
import { InstalledStore, type KeyValueStorage } from './store';

const MIN_TTL = 10;
const LOG_MAX = 60;

export interface InstanceStatus {
  running: boolean;
  lastRunAt?: number;     // ms
  nextRunAt?: number;     // ms
  error?: string;
  widget?: Widget;
}

export interface LogEntry {
  at: number;
  text: string;
  level: 'info' | 'error';
}

export interface RuntimeSnapshot {
  link: { kind: LinkKind | null; state: LinkState; deviceName: string | null; info: DeviceInfo | null };
  installed: InstalledFunction[];
  status: Record<string, InstanceStatus>;
  log: LogEntry[];
}

export interface PreviewResult {
  widget?: Widget;
  error?: string;
}

export interface KeyRuntime {
  readonly mirror: KeyringEmulator;
  getSnapshot(): RuntimeSnapshot;
  subscribe(cb: () => void): () => void;
  availableLinks(): LinkKind[];
  connect(kind: LinkKind): Promise<void>;
  disconnect(): Promise<void>;
  install(functionId: string, settings: Record<string, string>): Promise<InstalledFunction>;
  update(instanceId: string, settings: Record<string, string>): Promise<void>;
  setEnabled(instanceId: string, enabled: boolean): Promise<void>;
  remove(instanceId: string): Promise<void>;
  refresh(instanceId: string): Promise<void>;
  sendAlert(alert: Alert): Promise<void>;
  /** 설치하지 않고 결과만 만들어 본다 (설정 화면 미리보기) */
  preview(functionId: string, settings: Record<string, string>): Promise<PreviewResult>;

  // ---- 키링 등록 (연결된 키링과) ----
  /** 키링 화면에 확인 숫자를 띄우고 그 숫자를 돌려준다 (null = 폰 OS가 숫자 확인 창을 띄움). 이 연결이 등록을 지원하지 않으면 오류 */
  startPairing(): Promise<string | null>;
  /** 숫자 확인 후: 키링 정보 + claim secret */
  identifyDevice(): Promise<DeviceIdentity>;
  endPairing(): Promise<void>;
  /** 서버에서 받은 설치 목록으로 통째로 바꾼다 (같은 키링 재등록 시 복원) */
  replaceInstalled(items: InstalledFunction[]): Promise<void>;
  /** 개발용: 가상 키링 공장 초기화 (비밀값 교체) */
  factoryResetVirtualKeyring(): DeviceIdentity;
}

export { PAIRING_UNSUPPORTED } from './bridge/types';

export function withDefaults(def: FunctionDefinition, settings: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of def.settings) out[s.key] = settings[s.key] ?? s.default ?? '';
  return out;
}

export function validateSettings(def: FunctionDefinition, settings: Record<string, string>): string | null {
  for (const s of def.settings) {
    if (s.required && !(settings[s.key] ?? '').trim()) return `${s.label}을(를) 입력하세요.`;
  }
  return null;
}

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export class WebRuntime implements KeyRuntime {
  readonly mirror = new KeyringEmulator();
  private link: DeviceLink | null = null;
  private unlistenLink: (() => void) | null = null;
  private installed: InstalledFunction[];
  private status: Record<string, InstanceStatus> = {};
  private log: LogEntry[] = [];
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private listeners = new Set<() => void>();
  private snapshot!: RuntimeSnapshot;
  private readonly store: InstalledStore;
  private readonly virtualIdentity: VirtualIdentity;

  constructor(private readonly adapters: AdapterClient, storage: KeyValueStorage) {
    this.store = new InstalledStore(storage);
    this.virtualIdentity = new VirtualIdentity(storage);
    this.installed = this.store.load();
    this.mirror.handle(encodeTimeSync(Math.floor(Date.now() / 1000), -new Date().getTimezoneOffset()));
    this.rebuild();
  }

  /** 저장된 기능을 모두 한 번 실행하고 스케줄을 건다. */
  start() {
    for (const inst of this.installed) if (inst.enabled) void this.run(inst.instanceId);
  }

  stop() {
    this.timers.forEach((t) => clearTimeout(t));
    this.timers.clear();
  }

  // ---- 상태 구독 (React useSyncExternalStore) ----

  getSnapshot = () => this.snapshot;

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  private rebuild() {
    this.snapshot = {
      link: {
        kind: this.link?.kind ?? null,
        state: this.link?.state ?? 'disconnected',
        deviceName: this.link?.deviceName ?? null,
        info: this.link?.info ?? null,
      },
      installed: [...this.installed],
      status: { ...this.status },
      log: [...this.log],
    };
    this.listeners.forEach((l) => l());
  }

  private addLog(text: string, level: LogEntry['level'] = 'info') {
    this.log = [{ at: Date.now(), text, level }, ...this.log].slice(0, LOG_MAX);
  }

  private setStatus(id: string, patch: Partial<InstanceStatus>) {
    this.status[id] = { ...(this.status[id] ?? { running: false }), ...patch };
  }

  // ---- 연결 ----

  availableLinks(): LinkKind[] {
    return webBluetoothAvailable() ? ['web-bluetooth', 'virtual'] : ['virtual'];
  }

  async connect(kind: LinkKind) {
    await this.disconnect();
    if (kind === 'web-bluetooth') this.link = new WebBluetoothLink();
    else if (kind === 'virtual') this.link = new VirtualLink(this.mirror, this.virtualIdentity);
    else throw new Error('native link is not available in this build');

    let prev: LinkState = 'disconnected';
    this.unlistenLink = this.link.onChange(() => {
      const state = this.link?.state ?? 'disconnected';
      if (state !== prev) {
        if (state === 'connected') {
          this.addLog(`${this.link?.deviceName} 연결됨`);
          void this.syncDevice();
        } else if (state === 'disconnected' && prev === 'connected') {
          this.addLog('연결 끊김');
        }
        prev = state;
      }
      this.rebuild();
    });
    this.rebuild();
    try {
      await this.link.connect();
    } catch (err) {
      this.addLog(`연결 실패: ${err instanceof Error ? err.message : err}`, 'error');
      this.rebuild();
    }
  }

  async disconnect() {
    if (!this.link) return;
    await this.link.disconnect();
    this.unlistenLink?.();
    this.unlistenLink = null;
    this.link = null;
    this.rebuild();
  }

  /**
   * 메시지를 키링에 보내고, 미리보기용 가상 키링에도 같은 메시지를 넣는다.
   * 가상 키링에 연결된 경우에는 그 연결이 곧 미리보기이므로 한 번만 넣는다.
   */
  private async deliver(msg: Uint8Array): Promise<number | null> {
    const connected = this.link?.state === 'connected';
    if (!(connected && this.link?.kind === 'virtual')) this.mirror.handle(msg);
    if (!connected) return null;
    return this.link!.send(msg);
  }

  /** 연결 직후: 시계 → 기존 위젯 전체 삭제 → 현재 위젯 다시 보내기 */
  private async syncDevice() {
    await this.deliver(encodeTimeSync(Math.floor(Date.now() / 1000), -new Date().getTimezoneOffset()));
    await this.deliver(encodeWidgetDel(DELETE_ALL));
    for (const inst of this.installed) {
      if (!inst.enabled) continue;
      const w = this.status[inst.instanceId]?.widget;
      if (w) await this.sendWidget(inst.instanceId, w);
      else void this.run(inst.instanceId);
    }
    this.rebuild();
  }

  private async sendWidget(instanceId: string, w: Widget) {
    const status = await this.deliver(encodeWidgetPut(w));
    if (status !== null && status !== ACK.OK) {
      this.setStatus(instanceId, { error: `키링 응답: ${ACK_TEXT[status] ?? status}` });
      this.addLog(`위젯 ${w.id} 전송 실패: ${ACK_TEXT[status] ?? status}`, 'error');
    }
  }

  // ---- 실행 ----

  private schedule(instanceId: string, ttlSec: number) {
    clearTimeout(this.timers.get(instanceId));
    const ms = Math.max(MIN_TTL, ttlSec) * 1000;
    this.timers.set(instanceId, setTimeout(() => void this.run(instanceId), ms));
    this.setStatus(instanceId, { nextRunAt: Date.now() + ms });
  }

  /** 정의서를 실행해 위젯을 만든다. 보내지는 않는다. */
  private async execute(def: FunctionDefinition, widgetId: number, rawSettings: Record<string, string>) {
    const settings = withDefaults(def, rawSettings);
    if (!def.fetch) {
      const widget = buildWidget(def, widgetId, { settings, data: {} }, Math.floor(Date.now() / 1000));
      return { widget, ttl: null as number | null };
    }
    const res = await this.adapters.call(def.fetch.adapter, resolveParams(def.fetch.params, settings));
    if (!res.ok) return { error: res.error ?? 'ERROR', ttl: res.ttl };
    const widget = buildWidget(def, widgetId, { settings, data: res.data ?? {} }, res.fetched_at, res.ttl);
    return { widget, ttl: res.ttl };
  }

  async run(instanceId: string) {
    const inst = this.installed.find((i) => i.instanceId === instanceId);
    const def = inst && findDefinition(inst.functionId);
    if (!inst || !def || !inst.enabled) return;

    this.setStatus(instanceId, { running: true });
    this.rebuild();
    const r = await this.execute(def, inst.widgetId, inst.settings);

    // 실행하는 동안 꺼지거나 삭제됐으면 결과를 버린다
    const still = this.installed.find((i) => i.instanceId === instanceId);
    if (!still?.enabled) return;

    if (r.widget) {
      this.setStatus(instanceId, { running: false, lastRunAt: Date.now(), error: undefined, widget: r.widget });
      await this.sendWidget(instanceId, r.widget);
    } else {
      this.setStatus(instanceId, { running: false, lastRunAt: Date.now(), error: r.error });
      this.addLog(`${def.name}: ${r.error}`, 'error');
      // 이전 값은 지우지 않고 "갱신 실패" 표시만 켠다 (docs/SCREENS.md §5)
      const prev = this.status[instanceId]?.widget;
      if (prev && !((prev.flags ?? 0) & FLAG.ERROR)) {
        const failed = { ...prev, flags: (prev.flags ?? 0) | FLAG.ERROR };
        this.setStatus(instanceId, { widget: failed });
        await this.sendWidget(instanceId, failed);
      }
    }
    if (def.trigger.type === 'interval' && r.ttl !== null) this.schedule(instanceId, r.ttl);
    this.rebuild();
  }

  // ---- 키링 등록 ----

  private requireLink(): DeviceLink {
    if (!this.link || this.link.state !== 'connected') throw new Error('키링이 연결되어 있지 않습니다.');
    return this.link;
  }

  async startPairing(): Promise<string | null> {
    const link = this.requireLink();
    if (!link.startPairing) throw new Error(PAIRING_UNSUPPORTED);
    return link.startPairing();
  }

  async identifyDevice(): Promise<DeviceIdentity> {
    const link = this.requireLink();
    if (!link.identify) throw new Error(PAIRING_UNSUPPORTED);
    return link.identify();
  }

  async endPairing(): Promise<void> {
    await this.link?.endPairing?.();
  }

  async replaceInstalled(items: InstalledFunction[]): Promise<void> {
    this.stop();
    this.installed = items.slice(0, DEVICE_WIDGET_MAX);
    this.status = {};
    this.persist();
    await this.deliver(encodeWidgetDel(DELETE_ALL));
    this.addLog(`설치 기능 ${this.installed.length}개를 불러왔습니다`);
    this.rebuild();
    this.start();
  }

  factoryResetVirtualKeyring(): DeviceIdentity {
    return this.virtualIdentity.factoryReset();
  }

  // ---- 설치·관리 ----

  private persist() {
    this.store.save(this.installed);
  }

  private freeWidgetId(): number {
    const used = new Set(this.installed.map((i) => i.widgetId));
    for (let id = 0; id < DEVICE_WIDGET_MAX; id++) if (!used.has(id)) return id;
    throw new Error(`키링에는 기능을 최대 ${DEVICE_WIDGET_MAX}개까지 넣을 수 있습니다.`);
  }

  async install(functionId: string, settings: Record<string, string>) {
    const def = findDefinition(functionId);
    if (!def || def.comingSoon) throw new Error('설치할 수 없는 기능입니다.');
    const err = validateSettings(def, withDefaults(def, settings));
    if (err) throw new Error(err);
    const inst: InstalledFunction = {
      instanceId: newId(),
      functionId,
      settings: withDefaults(def, settings),
      enabled: true,
      widgetId: this.freeWidgetId(),
      createdAt: Date.now(),
    };
    this.installed.push(inst);
    this.persist();
    this.addLog(`${def.name} 추가`);
    this.rebuild();
    await this.run(inst.instanceId);
    return inst;
  }

  async update(instanceId: string, settings: Record<string, string>) {
    const inst = this.installed.find((i) => i.instanceId === instanceId);
    const def = inst && findDefinition(inst.functionId);
    if (!inst || !def) return;
    const merged = withDefaults(def, settings);
    const err = validateSettings(def, merged);
    if (err) throw new Error(err);
    inst.settings = merged;
    this.persist();
    this.rebuild();
    await this.run(instanceId);
  }

  async setEnabled(instanceId: string, enabled: boolean) {
    const inst = this.installed.find((i) => i.instanceId === instanceId);
    if (!inst || inst.enabled === enabled) return;
    inst.enabled = enabled;
    this.persist();
    if (enabled) {
      this.rebuild();
      await this.run(instanceId);
    } else {
      clearTimeout(this.timers.get(instanceId));
      this.timers.delete(instanceId);
      this.setStatus(instanceId, { nextRunAt: undefined, running: false });
      await this.deliver(encodeWidgetDel(inst.widgetId));
      this.rebuild();
    }
  }

  async remove(instanceId: string) {
    const inst = this.installed.find((i) => i.instanceId === instanceId);
    if (!inst) return;
    clearTimeout(this.timers.get(instanceId));
    this.timers.delete(instanceId);
    this.installed = this.installed.filter((i) => i.instanceId !== instanceId);
    delete this.status[instanceId];
    this.persist();
    await this.deliver(encodeWidgetDel(inst.widgetId));
    this.addLog(`${findDefinition(inst.functionId)?.name ?? inst.functionId} 삭제`);
    this.rebuild();
  }

  async refresh(instanceId: string) {
    await this.run(instanceId);
  }

  async sendAlert(alert: Alert) {
    const status = await this.deliver(encodeAlert(alert));
    this.addLog(status === null || status === ACK.OK ? `알림 표시: ${alert.title ?? ''}` : `알림 실패: ${ACK_TEXT[status]}`, status === null || status === ACK.OK ? 'info' : 'error');
    this.rebuild();
  }

  async preview(functionId: string, settings: Record<string, string>): Promise<PreviewResult> {
    const def = findDefinition(functionId);
    if (!def) return { error: '알 수 없는 기능' };
    const r = await this.execute(def, 0, settings);
    return r.widget ? { widget: r.widget } : { error: r.error };
  }
}
