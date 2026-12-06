// 픽셀 그림: 버스, 정류장 표지판, 열차, 날씨 아이콘, 블루투스.
// 크기는 docs/SCREENS.md §4-1 기준.

import { ICON } from '../protocol';
import type { Bitmap } from './bitmap';

export const BUS_W = 22;
export const BUS_H = 13;

/** 버스 22×13, 오른쪽을 향함. frame: 바퀴 애니메이션 0/1, doorOpen: 가운데 창이 문처럼 열림 */
export function drawBus(b: Bitmap, x: number, y: number, frame = 0, doorOpen = false) {
  b.fill(x + 1, y, 20, 1);
  b.fill(x, y + 1, 22, 9);
  b.fill(x + 2, y + 3, 4, 3, 0);
  b.fill(x + 7, y + 3, 4, 3, 0);
  b.fill(x + 12, y + 3, 4, doorOpen ? 7 : 3, 0);
  b.fill(x + 17, y + 2, 3, 5, 0);
  b.fill(x + 3, y + 10, 4, 3);
  b.fill(x + 15, y + 10, 4, 3);
  // 바퀴 축: 프레임마다 위치를 바꿔 굴러가는 느낌
  b.set(x + 4 + frame, y + 11, 0);
  b.set(x + 16 + frame, y + 11, 0);
}

/** 정류장 표지판 7×19 */
export function drawStopSign(b: Bitmap, x: number, y: number) {
  b.fill(x, y, 7, 6);
  b.fill(x + 2, y + 2, 3, 2, 0);
  b.fill(x + 3, y + 6, 1, 13);
}

export const TRAIN_W = 37;
export const TRAIN_H = 10;

/** 지하철 2량 37×10, 오른쪽을 향함 */
export function drawTrain(b: Bitmap, x: number, y: number) {
  b.fill(x, y, 17, 9);
  b.fill(x + 19, y, 16, 9);
  b.fill(x + 35, y + 1, 1, 7);
  b.fill(x + 36, y + 2, 1, 5);
  b.fill(x + 17, y + 5, 2, 1);
  for (const wx of [2, 7, 12, 21, 26, 31]) b.fill(x + wx, y + 2, 3, 3, 0);
  for (const bx of [2, 11, 21, 30]) b.fill(x + bx, y + 9, 4, 1);
}

/** 속도선 (탈것 뒤에) */
export function drawMotion(b: Bitmap, rightX: number, y: number) {
  b.fill(rightX - 5, y + 3, 5, 1);
  b.fill(rightX - 4, y + 6, 4, 1);
  b.fill(rightX - 5, y + 9, 5, 1);
}

/** 블루투스 표시 5×8 */
export function drawBle(b: Bitmap, x: number, y: number) {
  b.fill(x + 2, y, 1, 8);
  for (const [dx, dy] of [[3, 1], [4, 2], [3, 3], [1, 3], [3, 4], [1, 4], [4, 5], [3, 6], [0, 2], [0, 5]]) b.set(x + dx, y + dy);
}

function cloud(b: Bitmap, x: number, y: number) {
  b.fill(x + 6, y + 2, 8, 2);
  b.fill(x + 3, y + 4, 15, 3);
  b.fill(x + 1, y + 7, 21, 5);
  b.fill(x + 2, y + 12, 19, 1);
}

/** 날씨 아이콘 24×24 */
export function drawWeatherIcon(b: Bitmap, x: number, y: number, icon: number) {
  switch (icon) {
    case ICON.CLEAR:
      b.fill(x + 8, y + 8, 8, 8);
      b.fill(x + 11, y + 1, 2, 5); b.fill(x + 11, y + 18, 2, 5);
      b.fill(x + 1, y + 11, 5, 2); b.fill(x + 18, y + 11, 5, 2);
      b.fill(x + 4, y + 4, 3, 3); b.fill(x + 17, y + 4, 3, 3);
      b.fill(x + 4, y + 17, 3, 3); b.fill(x + 17, y + 17, 3, 3);
      break;
    case ICON.CLOUDY:
      cloud(b, x, y + 5);
      break;
    case ICON.RAIN:
      cloud(b, x, y + 1);
      for (const dx of [4, 10, 16]) b.fill(x + dx, y + 16, 1, 3), b.fill(x + dx - 2, y + 20, 1, 3);
      break;
    case ICON.SNOW:
      cloud(b, x, y + 1);
      for (const [dx, dy] of [[4, 17], [11, 19], [18, 17], [7, 22], [15, 22]]) b.fill(x + dx, y + dy, 2, 2);
      break;
    case ICON.FOG:
      for (const [dx, dy, w] of [[2, 6, 20], [0, 11, 22], [3, 16, 18], [1, 21, 21]]) b.fill(x + dx, y + dy, w, 2);
      break;
    case ICON.STORM:
      cloud(b, x, y + 1);
      b.fill(x + 12, y + 15, 2, 3); b.fill(x + 10, y + 18, 4, 1); b.fill(x + 10, y + 19, 2, 3);
      break;
    default:
      break;
  }
}
