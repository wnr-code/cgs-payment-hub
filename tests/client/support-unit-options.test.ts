import { describe, expect, it } from 'vitest';
import { supportQuickUnitCounts } from '../../src/client/support-unit-options';

describe('Support Developers quick unit options', () => {
  it('offers the requested presets within the available unit range', () => {
    expect(supportQuickUnitCounts(1, 249)).toEqual([2, 5, 10, 20, 30, 50, 100, 200]);
    expect(supportQuickUnitCounts(1, 250)).toEqual([2, 5, 10, 20, 30, 50, 100, 200, 250]);
    expect(supportQuickUnitCounts(1, 399)).toEqual([2, 5, 10, 20, 30, 50, 100, 200, 250, 300]);
    expect(supportQuickUnitCounts(1, 400)).toEqual([2, 5, 10, 20, 30, 50, 100, 200, 250, 300, 400]);
    expect(supportQuickUnitCounts(1, 500)).toEqual([2, 5, 10, 20, 30, 50, 100, 200, 250, 300, 400, 500]);
  });

  it('omits presets outside the provider range', () => {
    expect(supportQuickUnitCounts(30, 50)).toEqual([30, 50]);
    expect(supportQuickUnitCounts(401, 499)).toEqual([]);
  });
});
