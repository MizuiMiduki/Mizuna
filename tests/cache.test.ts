import { describe, it, expect } from 'vitest';
import { setBoundedMapEntry } from '../src/utils/cache';

describe('setBoundedMapEntry', () => {
  it('上限を超えたときに最も古いエントリを削除すること', () => {
    const map = new Map<string, number>();
    setBoundedMapEntry(map, 'a', 1, 2);
    setBoundedMapEntry(map, 'b', 2, 2);
    setBoundedMapEntry(map, 'c', 3, 2);

    expect(Array.from(map.entries())).toEqual([
      ['b', 2],
      ['c', 3],
    ]);
  });

  it('既存キーを更新したときは最新順（末尾）へ移動すること', () => {
    const map = new Map<string, number>();
    setBoundedMapEntry(map, 'a', 1, 2);
    setBoundedMapEntry(map, 'b', 2, 2);
    setBoundedMapEntry(map, 'a', 10, 2);
    setBoundedMapEntry(map, 'c', 3, 2);

    expect(Array.from(map.entries())).toEqual([
      ['a', 10],
      ['c', 3],
    ]);
  });
});
