// 128×64 1비트 화면 버퍼와 글자 그리기.
// 좌표·글꼴 규칙: docs/SCREENS.md §1·§2

export const SCREEN_W = 128;
export const SCREEN_H = 64;

/** 글꼴 4단계. 숫자는 줄 높이(px) */
export type FontName = 'S' | 'M' | 'L' | 'XL';
export const FONT_HEIGHT: Record<FontName, number> = { S: 10, M: 12, L: 16, XL: 32 };

/** 글자 한 줄을 1비트 마스크로 만든 결과 */
export interface Glyphs {
  width: number;
  height: number;
  mask: Uint8Array;     // width*height, 1 = 켜짐
}

/**
 * 글자 → 픽셀 변환기.
 * 브라우저에서는 캔버스로 그린 뒤 흑백으로 바꾸고(canvasText.ts), 테스트에서는 폭만 계산한다.
 * 펌웨어에서는 U8g2 + Galmuri 픽셀 폰트가 같은 역할을 한다.
 */
export interface TextRasterizer {
  raster(text: string, font: FontName): Glyphs;
}

/** 픽셀을 그리지 않고 폭만 근사하는 변환기 (테스트용) */
export const nullRasterizer: TextRasterizer = {
  raster(text, font) {
    const h = FONT_HEIGHT[font];
    let width = 0;
    for (const ch of text) width += (ch.codePointAt(0)! > 0x7f ? h : Math.ceil(h * 0.55)) + 1;
    return { width, height: h, mask: new Uint8Array(0) };
  },
};

export type Align = 'left' | 'center' | 'right';

export interface TextOptions {
  align?: Align;        // x가 왼쪽 끝 / 가운데 / 오른쪽 끝
  maxWidth?: number;    // 넘치면 말줄임(…)
  color?: 0 | 1;        // 0 = 꺼진 픽셀로 그림 (반전 상자 안)
}

export class Bitmap {
  readonly px = new Uint8Array(SCREEN_W * SCREEN_H);

  constructor(readonly raster: TextRasterizer) {}

  get(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= SCREEN_W || y >= SCREEN_H) return 0;
    return this.px[y * SCREEN_W + x];
  }

  set(x: number, y: number, v: 0 | 1 = 1) {
    if (x < 0 || y < 0 || x >= SCREEN_W || y >= SCREEN_H) return;
    this.px[y * SCREEN_W + x] = v;
  }

  fill(x: number, y: number, w: number, h: number, v: 0 | 1 = 1) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, v);
  }

  hline(x: number, y: number, w: number, v: 0 | 1 = 1) {
    this.fill(x, y, w, 1, v);
  }

  /** 테두리만 있는 사각형 */
  frame(x: number, y: number, w: number, h: number, v: 0 | 1 = 1) {
    this.fill(x, y, w, 1, v);
    this.fill(x, y + h - 1, w, 1, v);
    this.fill(x, y, 1, h, v);
    this.fill(x + w - 1, y, 1, h, v);
  }

  textWidth(text: string, font: FontName): number {
    return this.raster.raster(text, font).width;
  }

  /** maxWidth에 맞게 말줄임한 글자 */
  fit(text: string, font: FontName, maxWidth: number): string {
    if (this.textWidth(text, font) <= maxWidth) return text;
    const chars = Array.from(text);
    while (chars.length > 0) {
      chars.pop();
      const t = chars.join('').trimEnd() + '…';
      if (this.textWidth(t, font) <= maxWidth) return t;
    }
    return '';
  }

  /** y는 줄의 위쪽. 그린 글자의 폭을 돌려준다. */
  text(text: string, x: number, y: number, font: FontName, opt: TextOptions = {}): number {
    if (!text) return 0;
    const t = opt.maxWidth !== undefined ? this.fit(text, font, opt.maxWidth) : text;
    const g = this.raster.raster(t, font);
    const left = opt.align === 'center' ? Math.round(x - g.width / 2) : opt.align === 'right' ? x - g.width : x;
    const color = opt.color ?? 1;
    if (g.mask.length === g.width * g.height) {
      for (let j = 0; j < g.height; j++) {
        for (let i = 0; i < g.width; i++) {
          if (g.mask[j * g.width + i]) this.set(left + i, y + j, color);
        }
      }
    }
    return g.width;
  }

  /** 단어 단위 줄바꿈 (한글은 글자 단위로도 끊음). 최대 maxLines줄, 넘치면 마지막 줄 말줄임. */
  wrap(text: string, font: FontName, maxWidth: number, maxLines: number): string[] {
    const lines: string[] = [];
    for (const para of text.split('\n')) {
      let cur = '';
      for (const ch of Array.from(para)) {
        const next = cur + ch;
        if (this.textWidth(next, font) <= maxWidth) {
          cur = next;
          continue;
        }
        // 공백에서 끊을 수 있으면 단어를 통째로 다음 줄로
        const sp = cur.lastIndexOf(' ');
        if (sp > 0 && ch !== ' ') {
          lines.push(cur.slice(0, sp));
          cur = cur.slice(sp + 1) + ch;
        } else {
          lines.push(cur);
          cur = ch === ' ' ? '' : ch;
        }
      }
      lines.push(cur);
    }
    const out = lines.map((l) => l.trim()).filter((l) => l !== '');
    if (out.length > maxLines) {
      const kept = out.slice(0, maxLines);
      kept[maxLines - 1] = this.fit(kept[maxLines - 1] + '…', font, maxWidth);
      return kept;
    }
    return out;
  }
}
