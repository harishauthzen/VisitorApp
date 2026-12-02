import { describe, expect, it } from 'vitest';
import { getFinalUnitPrice, getPriceIncreasePercent } from './pricing-policy.js';

describe('capacity-based pricing policy', () => {
  it.each([
    [100, 0, 0],
    [100, 50, 0],
    [100, 51, 5],
    [100, 75, 5],
    [100, 76, 10],
    [100, 90, 10],
    [100, 91, 15],
    [100, 100, 0],
  ])('returns the correct tier for total=%i and booked=%i', (capacity, booked, expected) => {
    expect(getPriceIncreasePercent(capacity, booked)).toBe(expected);
  });

  it('rounds the adjusted unit price to two decimal places', () => {
    expect(getFinalUnitPrice(99.99, 5)).toBe(104.99);
  });
});
