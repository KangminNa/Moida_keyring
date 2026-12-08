// 키링으로 메시지 보내기 (실제 BLE 연결 공통): 프레임으로 나눠 RX에 쓰고, TX로 오는 ACK를 기다린다.
// 규격: docs/ARCHITECTURE.md §5.2. Web Bluetooth(webBluetooth.ts)와 네이티브(nativeBle.ts)가 함께 쓴다.

import { ACK, decodeNotify, toFrames, type DeviceInfo } from '@moida/shared';

const ACK_TIMEOUT_MS = 3000;

export class FrameChannel {
  private seq = 0;
  private pending = new Map<number, (status: number) => void>();
  private queue: Promise<unknown> = Promise.resolve();   // 메시지는 한 번에 하나씩

  /**
   * write: 프레임 하나를 RX에 쓴다 (응답 있는 쓰기, 끝나면 resolve)
   * chunk: 프레임 하나에 담을 메시지 바이트 수 (MTU - 3(ATT) - 3(프레임 머리))
   */
  constructor(
    private readonly write: (frame: Uint8Array<ArrayBuffer>) => Promise<void>,
    public chunk: number,
    private readonly onHello: (info: DeviceInfo) => void,
  ) {}

  /** TX 알림 한 건 */
  onNotify(b: Uint8Array) {
    const n = decodeNotify(b);
    if (n.type === 'ack') {
      this.pending.get(n.seq)?.(n.status);
      this.pending.delete(n.seq);
    } else if (n.type === 'hello') {
      this.onHello(n.info);
    }
  }

  /** 연결이 끊기면 기다리던 메시지를 모두 시간 초과로 끝낸다 */
  failAll() {
    this.pending.forEach((resolve) => resolve(ACK.TIMEOUT));
    this.pending.clear();
  }

  /** 메시지 하나를 보내고 ACK 상태를 돌려준다 (ACK.TIMEOUT = -1) */
  send(msg: Uint8Array): Promise<number> {
    const run = async () => {
      const seq = this.seq;
      this.seq = (this.seq + 1) & 127;   // 128~255는 네이티브 백그라운드 갱신이 쓴다 (KeyringMessenger.kt)
      const ack = new Promise<number>((resolve) => {
        this.pending.set(seq, resolve);
        setTimeout(() => {
          if (this.pending.delete(seq)) resolve(ACK.TIMEOUT);
        }, ACK_TIMEOUT_MS);
      });
      try {
        for (const f of toFrames(msg, seq, this.chunk)) await this.write(f);
      } catch {
        this.pending.delete(seq);
        return ACK.TIMEOUT;
      }
      return ack;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
