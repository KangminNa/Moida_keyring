// UI가 사용하는 유일한 입구: 설치 목록·위젯 상태·키링 연결.
// 위젯은 WidgetSource(core/widgets.ts)에서 받는다: 키링 등록 후에는 서버, 등록 전 둘러보기에서는 앱 안 가짜 데이터.
// 받는 방식은 하나: 전체를 받아(all) 바뀐 것만 키링에 보내고, 소스가 알려 준 시각(nextRefreshSec)에 다시.
// 방금 바꾼 기능 하나는 바로 보이도록 one()으로 만든다. 앱이 백그라운드일 때는 네이티브가 서버 응답으로 키링을 갱신한다.

import type { AdapterClient } from './adapters/types';
import { VirtualLink } from './bridge/virtual';
import { NativeBleLink, scanKeyrings, type FoundKeyring } from './bridge/nativeBle';
import type { NativeBridge } from './bridge/native';
import { WebBluetoothLink, webBluetoothAvailable } from './bridge/webBluetooth';
import { PAIRING_UNSUPPORTED } from './bridge/types';
import type { DeviceIdentity, DeviceLink, LinkKind, LinkState } from './bridge/types';
import { VirtualIdentity } from './bridge/virtualIdentity';
import { KeyringEmulator } from './emulator';
import { findDefinition } from '@moida/shared';
import { markFailed, withDefaults } from '@moida/shared';
import type { FunctionDefinition, InstalledFunction } from '@moida/shared';
import { LocalWidgetSource, type WidgetSource } from './widgets';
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
} from '@moida/shared';
import { InstalledStore, type KeyValueStorage } from './store';

const LOG_MAX = 60;
/** 위젯 다시 받기: 실패했을 때 간격, 가장 짧은 간격 (초) */
const RETRY_SEC = 60;
const MIN_REFRESH_SEC = 15;
/** 앱에서 바꾼 기능은 서버로 올라갈 때까지(FunctionSync) 서버 응답으로 덮어쓰지 않는다 */
const LOCAL_EDIT_GRACE_MS = 10_000;

export type { WidgetSource };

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
  /** 연결. 실패하면 사용자에게 보여 줄 이유를 돌려준다 (성공하면 null). address = 키링 고르기에서 고른 키링 (native) */
  connect(kind: LinkKind, address?: string): Promise<string | null>;
  /** 주변 키링 목록 (native만. 다른 연결은 OS·브라우저가 목록을 띄운다) */
  scanNearby(): Promise<FoundKeyring[]>;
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

export { withDefaults };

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
  private listeners = new Set<() => void>();
  private snapshot!: RuntimeSnapshot;
  private readonly store: InstalledStore;
  private readonly virtualIdentity: VirtualIdentity;
  private readonly local: WidgetSource;
  private source: WidgetSource;
  private started = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private editedAt = new Map<string, number>();

  /** bridge: 네이티브 앱이면 실제 키링 연결(BLE)에 쓴다 (없거나 브라우저면 Web Bluetooth·가상 키링만) */
  constructor(
    adapters: AdapterClient,
    storage: KeyValueStorage,
    private readonly bridge?: NativeBridge,
  ) {
    this.store = new InstalledStore(storage);
    this.virtualIdentity = new VirtualIdentity(storage);
    this.installed = this.store.load();
    this.local = this.source = new LocalWidgetSource(() => this.installed, adapters);
    this.mirror.handle(encodeTimeSync(Math.floor(Date.now() / 1000), -new Date().getTimezoneOffset()));
    this.rebuild();
  }

  /** 위젯을 모두 받고 다음 갱신을 건다. */
  start() {
    this.started = true;
    void this.refreshAll();
  }

  stop() {
    this.started = false;
    clearTimeout(this.timer);
  }

  /** 로그인(키링 등록)하면 서버를, 로그아웃하면 null(앱 안 가짜 데이터)을 넣는다 */
  setWidgetSource(source: WidgetSource | null) {
    const next = source ?? this.local;
    if ((next === this.local) === (this.source === this.local)) return;
    this.source = next;
    if (!this.started) return;
    this.stop();
    this.start();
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
    if (this.bridge?.platform === 'android') return ['native', 'virtual'];   // WebView에는 Web Bluetooth가 없다
    return webBluetoothAvailable() ? ['web-bluetooth', 'virtual'] : ['virtual'];
  }

  async scanNearby(): Promise<FoundKeyring[]> {
    if (!this.bridge?.available) throw new Error('이 환경에서는 앱 키링 연결을 쓸 수 없습니다.');
    return scanKeyrings(this.bridge);
  }

  async connect(kind: LinkKind, address?: string): Promise<string | null> {
    await this.disconnect();
    if (kind === 'web-bluetooth') this.link = new WebBluetoothLink();
    else if (kind === 'virtual') this.link = new VirtualLink(this.mirror, this.virtualIdentity);
    else if (kind === 'native' && this.bridge?.available) this.link = new NativeBleLink(this.bridge, address);
    else throw new Error('이 환경에서는 앱 키링 연결을 쓸 수 없습니다.');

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
      return null;
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      this.addLog(`연결 실패: ${why}`, 'error');
      this.rebuild();
      return why;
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
      else void this.refreshOne(inst.instanceId);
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

  // ---- 위젯 받기 ----

  /** 전체를 받아 화면 상태를 바꾸고, 바뀐 것만 키링에 보낸다. 다음은 nextRefreshSec 뒤에 한 번 */
  private async refreshAll() {
    const source = this.source;
    clearTimeout(this.timer);
    let next = RETRY_SEC;
    try {
      const r = await source.all();
      if (this.source !== source) return;
      next = r.nextRefreshSec;
      const now = Date.now();
      for (const item of r.items) {
        const inst = this.installed.find((i) => i.instanceId === item.instanceId);
        // 아직 서버에 올라가지 않은 변경(방금 추가·수정·끄기)은 그대로 둔다
        if (!inst?.enabled || inst.widgetId !== item.slot) continue;
        if (now - (this.editedAt.get(inst.instanceId) ?? 0) < LOCAL_EDIT_GRACE_MS) continue;
        const prev = this.status[inst.instanceId]?.widget;
        this.setStatus(inst.instanceId, { running: false, lastRunAt: now, error: item.error, ...(item.widget ? { widget: item.widget } : {}) });
        if (item.error) this.addLog(`${findDefinition(inst.functionId)?.name ?? inst.functionId}: ${item.error}`, 'error');
        if (item.widget && JSON.stringify(item.widget) !== JSON.stringify(prev)) await this.sendWidget(inst.instanceId, item.widget);
      }
    } catch (e) {
      this.addLog(`위젯 받기 실패: ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
    if (this.source !== source || !this.started) return;
    const ms = Math.max(MIN_REFRESH_SEC, next) * 1000;
    this.timer = setTimeout(() => void this.refreshAll(), ms);
    for (const inst of this.installed) if (inst.enabled) this.setStatus(inst.instanceId, { nextRunAt: Date.now() + ms });
    this.rebuild();
  }

  /** 방금 바꾼 기능 하나를 바로 만들어 보여 주고 보낸다 */
  private async refreshOne(instanceId: string) {
    const inst = this.installed.find((i) => i.instanceId === instanceId);
    const def = inst && findDefinition(inst.functionId);
    if (!inst || !def || !inst.enabled) return;

    this.setStatus(instanceId, { running: true });
    this.rebuild();
    let widget = null;
    let error: string | undefined;
    try {
      const r = await this.source.one(inst.functionId, inst.settings);
      widget = r.widget ? { ...r.widget, id: inst.widgetId } : null;
      error = r.widget ? undefined : (r.error ?? '위젯을 만들지 못했어요');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }

    // 만드는 동안 꺼지거나 삭제됐으면 결과를 버린다
    if (!this.installed.find((i) => i.instanceId === instanceId)?.enabled) return;

    if (widget) {
      this.setStatus(instanceId, { running: false, lastRunAt: Date.now(), error: undefined, widget });
      await this.sendWidget(instanceId, widget);
    } else {
      this.setStatus(instanceId, { running: false, lastRunAt: Date.now(), error });
      this.addLog(`${def.name}: ${error}`, 'error');
      const prev = this.status[instanceId]?.widget;
      if (prev && !((prev.flags ?? 0) & FLAG.ERROR)) {
        const failed = markFailed(prev);
        this.setStatus(instanceId, { widget: failed });
        await this.sendWidget(instanceId, failed);
      }
    }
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

  /** edited: 앱에서 방금 바꾼 기능 (서버로 올라가기 전에 서버 응답으로 덮어쓰지 않게) */
  private persist(edited?: string) {
    if (edited) this.editedAt.set(edited, Date.now());
    this.store.save(this.installed);
  }

  private freeWidgetId(): number {
    const used = new Set(this.installed.map((i) => i.widgetId));
    for (let id = 0; id < DEVICE_WIDGET_MAX; id++) if (!used.has(id)) return id;
    throw new Error(`키링에는 기능을 최대 ${DEVICE_WIDGET_MAX}개까지 넣을 수 있습니다.`);
  }

  async install(functionId: string, settings: Record<string, string>) {
    const def = findDefinition(functionId);
    if (!def || def.comingSoon || def.opens) throw new Error('설치할 수 없는 기능입니다.');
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
    this.persist(inst.instanceId);
    this.addLog(`${def.name} 추가`);
    this.rebuild();
    await this.refreshOne(inst.instanceId);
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
    this.persist(instanceId);
    this.rebuild();
    await this.refreshOne(instanceId);
  }

  async setEnabled(instanceId: string, enabled: boolean) {
    const inst = this.installed.find((i) => i.instanceId === instanceId);
    if (!inst || inst.enabled === enabled) return;
    inst.enabled = enabled;
    this.persist(instanceId);
    if (enabled) {
      this.rebuild();
      await this.refreshOne(instanceId);
    } else {
      this.setStatus(instanceId, { nextRunAt: undefined, running: false });
      await this.deliver(encodeWidgetDel(inst.widgetId));
      this.rebuild();
    }
  }

  async remove(instanceId: string) {
    const inst = this.installed.find((i) => i.instanceId === instanceId);
    if (!inst) return;
    this.installed = this.installed.filter((i) => i.instanceId !== instanceId);
    delete this.status[instanceId];
    this.persist();
    await this.deliver(encodeWidgetDel(inst.widgetId));
    this.addLog(`${findDefinition(inst.functionId)?.name ?? inst.functionId} 삭제`);
    this.rebuild();
  }

  async refresh(instanceId: string) {
    await this.refreshOne(instanceId);
  }

  async sendAlert(alert: Alert) {
    const status = await this.deliver(encodeAlert(alert));
    this.addLog(status === null || status === ACK.OK ? `알림 표시: ${alert.title ?? ''}` : `알림 실패: ${ACK_TEXT[status]}`, status === null || status === ACK.OK ? 'info' : 'error');
    this.rebuild();
  }

  async preview(functionId: string, settings: Record<string, string>): Promise<PreviewResult> {
    try {
      const r = await this.source.one(functionId, settings);
      return r.widget ? { widget: r.widget } : { error: r.error ?? '위젯을 만들지 못했어요' };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }
}
