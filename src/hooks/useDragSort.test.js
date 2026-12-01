import { describe, it, expect } from 'vitest';
import { moveItem } from './useDragSort';

describe('moveItem', () => {
  const l = ['a', 'b', 'c', 'd'];
  it('переносит вниз и вверх, не меняя исходный массив', () => {
    expect(moveItem(l, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(l, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(l).toEqual(['a', 'b', 'c', 'd']);
  });
  it('место за краем — к краю; неизвестный индекс — без изменений', () => {
    expect(moveItem(l, 1, 99)).toEqual(['a', 'c', 'd', 'b']);
    expect(moveItem(l, 2, -3)).toEqual(['c', 'a', 'b', 'd']);
    expect(moveItem(l, -1, 0)).toEqual(l);
  });
});
