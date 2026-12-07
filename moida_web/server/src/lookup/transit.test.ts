import { describe, expect, it } from 'vitest';
import { linesFromArrivals, stopFromItems } from './transit';

describe('transit lookup', () => {
  it('builds a bus stop with its next stop and sorted, unique routes', () => {
    const s = stopFromItems('05162', [
      { stNm: '테크노마트앞.강변역', rtNm: '2224', adirection: '강변역', nxtStn: '잠실대교북단' },
      { stNm: '테크노마트앞.강변역', rtNm: '1650', adirection: '안양역', nxtStn: '잠실대교북단' },
      { stNm: '테크노마트앞.강변역', rtNm: '광진01', adirection: '워커힐아파트', nxtStn: '구의3동주민센터' },
      { stNm: '테크노마트앞.강변역', rtNm: '1650', adirection: '안양역', nxtStn: '잠실대교북단' },
    ]);
    expect(s).toEqual({
      arsId: '05162',
      name: '테크노마트앞.강변역',
      nextStop: '잠실대교북단',
      routes: [
        { route: '1650', direction: '안양역' },
        { route: '2224', direction: '강변역' },
        { route: '광진01', direction: '워커힐아파트' },
      ],
    });
    expect(stopFromItems('00000', [])).toBeNull();
  });

  it('groups subway directions by line and keeps directions seen before', () => {
    const lines = linesFromArrivals(
      [
        { subwayId: '1002', updnLine: '외선', trainLineNm: '성수행 - 상왕십리방면' },
        { subwayId: '1002', updnLine: '외선', trainLineNm: '성수행 - 상왕십리방면' },
        { subwayId: '1075', updnLine: '하행', trainLineNm: '죽전행 - 서울숲방면' },
        { subwayId: '9999', updnLine: '상행', trainLineNm: '어딘가행 - 모름방면' },
      ],
      { '2': [{ dir: '한양대', label: '내선 · 성수행' }] },
    );
    expect(lines).toEqual([
      { line: '2', label: '2호선', directions: [{ dir: '한양대', label: '내선 · 성수행' }, { dir: '상왕십리', label: '외선 · 성수행' }] },
      { line: '수인분당', label: '수인분당선', directions: [{ dir: '서울숲', label: '하행 · 죽전행' }] },
    ]);
  });
});
