import { createCanvasRasterizer } from '../core/display/canvasText';

/** 앱 전체가 함께 쓰는 글자 변환기 (캐시 공유) */
export const raster = createCanvasRasterizer();
