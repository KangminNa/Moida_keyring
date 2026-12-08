// 위젯을 어디서 얻나 (docs/ARCHITECTURE.md D2). 런타임은 이 인터페이스만 안다.
// - 서버 (키링 등록 후): GET /widgets, POST /widgets/preview
// - 앱 안 (등록 전 둘러보기): 같은 공용 코드(@moida/shared renderAll·previewOne)를 가짜 데이터 어댑터로 돌린다

import { previewOne, renderAll, type AdapterClient, type InstalledFunction, type LastWidgets, type PreviewedWidget, type RenderedWidgets, type Widget, type WidgetJob } from '@moida/shared';
import type { ServerApi } from './server/api';

export interface WidgetSource {
  all(): Promise<RenderedWidgets>;
  one(functionId: string, settings: Record<string, string>): Promise<PreviewedWidget>;
}

export const toJob = (i: InstalledFunction): WidgetJob => ({
  instanceId: i.instanceId,
  functionId: i.functionId,
  slot: i.widgetId,
  settings: i.settings,
  enabled: i.enabled,
});

export class LocalWidgetSource implements WidgetSource {
  private readonly last = new Map<string, Widget>();
  private readonly memory: LastWidgets = {
    get: async (id) => this.last.get(id) ?? null,
    set: async (id, w) => void this.last.set(id, w),
  };

  constructor(
    private readonly installed: () => InstalledFunction[],
    private readonly adapters: AdapterClient,
  ) {}

  all() {
    return renderAll(this.installed().map(toJob), (a, p) => this.adapters.call(a, p), this.memory);
  }

  one(functionId: string, settings: Record<string, string>) {
    return previewOne(functionId, settings, (a, p) => this.adapters.call(a, p));
  }
}

export const serverWidgetSource = (api: ServerApi): WidgetSource => ({
  all: () => api.widgets(),
  one: (functionId, settings) => api.previewWidget(functionId, settings),
});
