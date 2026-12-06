// 브라우저용 글자 변환기: 캔버스에 글자를 그린 뒤 알파값으로 흑백 픽셀을 만든다.
// 실제 기기는 픽셀 폰트(Galmuri 등)를 쓰므로 글자 모양은 근사치, 크기와 배치는 같다.

import { FONT_HEIGHT, type FontName, type Glyphs, type TextRasterizer } from './bitmap';

const FAMILY = '"Galmuri11", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

/** 줄 높이 안에 들어가도록 고른 글꼴 크기와 기준선 */
const SPEC: Record<FontName, { css: string; baseline: number }> = {
  S: { css: `500 10px ${FAMILY}`, baseline: 9 },
  M: { css: `500 12px ${FAMILY}`, baseline: 10 },
  L: { css: `700 16px ${FAMILY}`, baseline: 14 },
  XL: { css: '700 38px ui-monospace, "SF Mono", Menlo, Consolas, monospace', baseline: 30 },
};

const THRESHOLD = 110;   // 0~255 알파값. 낮을수록 굵게

export function createCanvasRasterizer(): TextRasterizer {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const cache = new Map<string, Glyphs>();

  return {
    raster(text: string, font: FontName): Glyphs {
      const key = `${font}\u0000${text}`;
      const hit = cache.get(key);
      if (hit) return hit;

      const { css, baseline } = SPEC[font];
      const height = FONT_HEIGHT[font];
      ctx.font = css;
      const width = Math.max(1, Math.ceil(ctx.measureText(text).width));
      canvas.width = width;
      canvas.height = height;
      ctx.font = css;   // 크기를 바꾸면 컨텍스트 상태가 초기화된다
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#000';
      ctx.clearRect(0, 0, width, height);
      ctx.fillText(text, 0, baseline);

      const data = ctx.getImageData(0, 0, width, height).data;
      const mask = new Uint8Array(width * height);
      for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] >= THRESHOLD ? 1 : 0;

      const g = { width, height, mask };
      if (cache.size > 2000) cache.clear();
      cache.set(key, g);
      return g;
    },
  };
}
