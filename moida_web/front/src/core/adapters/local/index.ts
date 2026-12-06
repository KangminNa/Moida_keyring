import type { AdapterParams, AdapterResponse } from '../types';
import { weather } from './weather';
import { busMock } from './busMock';
import { subwayMock } from './subwayMock';
import { lunchMock } from './lunchMock';
import { dday } from './dday';
import { httpJson } from './httpJson';

export const localAdapters: Record<string, (p: AdapterParams) => Promise<AdapterResponse>> = {
  weather,
  'bus-mock': busMock,
  'subway-mock': subwayMock,
  'lunch-mock': lunchMock,
  dday,
  'http-json': httpJson,
};
