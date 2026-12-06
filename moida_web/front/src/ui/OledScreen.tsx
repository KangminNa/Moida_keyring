import { useEffect, useRef, useState } from 'react';
import { SCREEN_H, SCREEN_W, type Bitmap } from '../core/display/bitmap';
import type { KeyringEmulator } from '../core/emulator';

const ON = '#dff1ff';
const OFF = '#0c0f12';      // 꺼진 픽셀도 살짝 보이게 (OLED 격자 느낌)
const BG = '#030405';

/** 128×64 1비트 화면을 확대해서 그린다. */
export function OledScreen({ bitmap, scale = 3, label }: { bitmap: Bitmap; scale?: number; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const gap = scale >= 3 ? 1 : 0;
    const size = scale - gap;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, SCREEN_W * scale, SCREEN_H * scale);
    for (let y = 0; y < SCREEN_H; y++) {
      for (let x = 0; x < SCREEN_W; x++) {
        ctx.fillStyle = bitmap.px[y * SCREEN_W + x] ? ON : OFF;
        ctx.fillRect(x * scale, y * scale, size, size);
      }
    }
  }, [bitmap, scale]);

  return (
    <div className="oled">
      <canvas
        ref={ref}
        width={SCREEN_W * scale}
        height={SCREEN_H * scale}
        role="img"
        aria-label={label ?? '키링 화면 미리보기'}
      />
    </div>
  );
}

/** 가상 키링을 펌웨어처럼 주기적으로 돌리며 지금 화면을 보여 준다. */
export function LiveKeyring({ emulator, scale = 3 }: { emulator: KeyringEmulator; scale?: number }) {
  const [bitmap, setBitmap] = useState(() => emulator.tick());
  useEffect(() => {
    const t = setInterval(() => setBitmap(emulator.tick()), 250);   // 깜빡임(1Hz)·바퀴 애니메이션 표현
    return () => clearInterval(t);
  }, [emulator]);
  return <OledScreen bitmap={bitmap} scale={scale} />;
}
