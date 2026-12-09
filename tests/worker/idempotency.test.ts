import { describe, expect, it } from 'vitest';
import { computeRetryDelaySeconds } from '../../src/worker/outbox';

describe('webhook retry schedule', () => {
  it('uses capped exponential backoff', () => {
    expect(computeRetryDelaySeconds(1)).toBe(60);
    expect(computeRetryDelaySeconds(2)).toBe(120);
    expect(computeRetryDelaySeconds(3)).toBe(240);
    expect(computeRetryDelaySeconds(20)).toBe(21_600);
  });
});
