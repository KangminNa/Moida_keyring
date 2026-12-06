// 웹 ↔ 네이티브 브릿지 (JS 쪽). 약속은 docs/BRIDGE.md.
//
//   JS → 네이티브: {id, method, params} 를 JSON 문자열로
//       Android: window.MoidaAndroid.postMessage(json)          (@JavascriptInterface)
//       iOS:     window.webkit.messageHandlers.moida.postMessage(json)
//   네이티브 → JS: window.__moidaBridge.receive(json 또는 객체)
//       응답:   {id, ok: true, result} | {id, ok: false, error}
//       이벤트: {event, data}            (push.tokenRefresh, push.opened, push.received …)
//
// 네이티브가 없으면(브라우저) available = false 이고 call은 BRIDGE_UNAVAILABLE로 실패한다.

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
type Listener = (data: unknown) => void;

interface NativeWindow {
  MoidaAndroid?: { postMessage(json: string): void };
  webkit?: { messageHandlers?: { moida?: { postMessage(json: string): void } } };
  __moidaBridge?: { receive(msg: unknown): void };
}

export class BridgeError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ?? code);
  }
}

export class NativeBridge {
  private seq = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Map<string, Set<Listener>>();
  private readonly w: NativeWindow;

  constructor(w: unknown = typeof window === 'undefined' ? {} : window) {
    this.w = w as NativeWindow;
    this.w.__moidaBridge = { receive: (msg) => this.receive(msg) };
  }

  get available(): boolean {
    return !!(this.w.MoidaAndroid || this.w.webkit?.messageHandlers?.moida);
  }

  get platform(): 'android' | 'ios' | null {
    if (this.w.MoidaAndroid) return 'android';
    if (this.w.webkit?.messageHandlers?.moida) return 'ios';
    return null;
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    if (!this.available) return Promise.reject(new BridgeError('BRIDGE_UNAVAILABLE'));
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BridgeError('BRIDGE_TIMEOUT', `${method} 응답 없음`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      const json = JSON.stringify({ id, method, params });
      try {
        if (this.w.MoidaAndroid) this.w.MoidaAndroid.postMessage(json);
        else this.w.webkit!.messageHandlers!.moida!.postMessage(json);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new BridgeError('BRIDGE_POST_FAILED', err instanceof Error ? err.message : String(err)));
      }
    });
  }

  on(event: string, fn: Listener): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }

  /** 네이티브가 부른다 */
  receive(raw: unknown) {
    let msg: { id?: number; ok?: boolean; result?: unknown; error?: { code?: string; message?: string } | string; event?: string; data?: unknown };
    try {
      msg = typeof raw === 'string' ? JSON.parse(raw) : (raw as typeof msg);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (typeof msg.event === 'string') {
      for (const fn of this.listeners.get(msg.event) ?? []) {
        try {
          fn(msg.data);
        } catch (err) {
          console.error('[bridge]', msg.event, err);
        }
      }
      return;
    }
    if (typeof msg.id !== 'number') return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else {
      const e = typeof msg.error === 'string' ? { code: msg.error } : msg.error ?? {};
      p.reject(new BridgeError(e.code ?? 'NATIVE_ERROR', e.message));
    }
  }
}
