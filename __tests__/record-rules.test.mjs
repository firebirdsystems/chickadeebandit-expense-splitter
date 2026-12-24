/**
 * The rules for rows the page did not write itself: a member with API access
 * can store a payment or a share that only looks right. Each rule is checked
 * one condition at a time, everything else being correct.
 */
import { describe, it, expect } from 'vitest';
import {
  apportionByWeight, computeBalances, expenseProblem, expensesInRange, isReversalOf, lastCalendarDay, makeRowReader, monthLabel,
  openRequests, requestPaymentIds, reversalPairs, splitPercentsForCategory,
} from '../src/logic.js';

const payment = { id: 'p1', from_id: 'ana', to_id: 'ben', amount_cents: 5000 };
const reversal = { id: 'r1', from_id: 'ben', to_id: 'ana', amount_cents: 5000, reverses_id: 'p1' };

describe('what counts as the reverse of a payment', () => {
  it('is the same amount, the other way, naming the payment', () => {
    expect(isReversalOf(reversal, payment)).toBe(true);
  });

  it.each([
    ['names another payment', { reverses_id: 'p2' }],
    ['is paid by somebody else', { from_id: 'cal' }],
    ['is paid to somebody else', { to_id: 'cal' }],
    ['goes the same way as the payment', { from_id: 'ana', to_id: 'ben' }],
    ['is for another amount', { amount_cents: 4999 }],
  ])('is not one that %s', (_what, change) => {
    expect(isReversalOf({ ...reversal, ...change }, payment)).toBe(false);
  });

  it('is never between two amounts that do not count, alike as they are', () => {
    expect(isReversalOf({ ...reversal, amount_cents: '0x1388' }, { ...payment, amount_cents: '0x1388' })).toBe(false);
  });

  it('is false, not an error, without both rows', () => {
    expect(isReversalOf(null, payment)).toBe(false);
    expect(isReversalOf(reversal, null)).toBe(false);
  });

  it('a list with an empty entry, or no list, still pairs what it can', () => {
    const { reversed, reversals } = reversalPairs([null, payment, undefined, reversal]);
    expect([[...reversed], [...reversals]]).toEqual([['p1'], ['r1']]);
    expect(reversalPairs(null)).toEqual({ reversed: new Set(), reversals: new Set() });
  });
});

describe('an expense whose shares are not right', () => {
  const lunch = { id: 'e', amount_cents: 1000 };

  it('is flagged for one unreadable share among good ones, even when the good ones add up', () => {
    expect(expenseProblem(lunch, [{ amount_cents: 1000 }, { amount_cents: 'abc' }])).toMatch(/shares don't add up/);
    expect(expenseProblem(lunch, [{ amount_cents: 400 }, { amount_cents: 600 }])).toBeNull();
  });

  it('is flagged when it has no shares at all, and when there is no expense', () => {
    expect(expenseProblem(lunch, undefined)).toMatch(/shares don't add up/);
    expect(expenseProblem({ amount_cents: 0 }, undefined)).toBeNull();
    expect(expenseProblem(undefined, [])).toMatch(/isn't a whole number of cents/);
  });
});

describe('lists that have not been read yet', () => {
  it('count as empty', () => {
    expect(computeBalances([], null, null)).toEqual({});
    expect(computeBalances([{ id: 'e', paid_by: 'ana', amount_cents: 100 }], undefined, undefined)).toEqual({ ana: 0 });   // nobody is down for a share yet
    expect(requestPaymentIds(null, null).size).toBe(0);
    expect(requestPaymentIds(null, [{ status: 'settled' }]).size).toBe(0);
    expect(openRequests(undefined)).toEqual([]);
    expect(splitPercentsForCategory(undefined, 'food', ['ana'])).toBeNull();
  });
});

describe('dividing cents by weight', () => {
  const divide = (amount, weights) => apportionByWeight(amount, weights.map((weight, i) => ({ member_id: `m${i}`, weight })), weights.reduce((s, w) => s + w, 0)).map(s => s.amount_cents);

  it('gives the cents left over to the largest remainders, first come first on a tie', () => {
    expect(divide(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(divide(200, [1, 1, 1])).toEqual([67, 67, 66]);
    // 10 × 1/6, 2/6, 3/6 = 1.67, 3.33, 5: the first has the largest remainder.
    expect(divide(10, [1, 2, 3])).toEqual([2, 3, 5]);
    expect(divide(10, [3, 2, 1])).toEqual([5, 3, 2]);
  });
});

describe('dates in a summary', () => {
  it('turns only a whole bound of day 32 into the last day of its month', () => {
    expect(lastCalendarDay('2026-02-32')).toBe('2026-02-28');
    expect(lastCalendarDay('2028-02-32')).toBe('2028-02-29');
    expect(lastCalendarDay('2026-12-32')).toBe('2026-12-31');
    for (const as of ['2026-02-3', '2026-02-320', 'x2026-02-32', '2026-02-14', null, undefined]) expect(lastCalendarDay(as)).toBe(as);
  });

  it('names every month', () => {
    const names = Array.from({ length: 12 }, (_, i) => monthLabel(`2026-${String(i + 1).padStart(2, '0')}`));
    const expected = Array.from({ length: 12 }, (_, i) => `${new Date(Date.UTC(2026, i, 1)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })} 2026`);
    expect(names).toEqual(expected);
  });

  it('an open range holds every live expense', () => {
    const rows = [{ id: 'a', date: '2020-01-01' }, { id: 'b', date: '2030-01-01' }, { id: 'c', date: '2026-01-01', voided_at: 'x' }];
    expect(expensesInRange(rows, {}).map(e => e.id)).toEqual(['a', 'b']);
  });
});

describe('reading a table in pages', () => {
  it('passes on a failure that has no status', async () => {
    const odd = Promise.reject(undefined); odd.catch(() => {});
    await expect(makeRowReader(() => odd, async () => [])()).rejects.toBeUndefined();
    const refused = () => Promise.reject(Object.assign(new Error(), { status: 413 }));
    await expect(makeRowReader(refused, () => Promise.reject(undefined))()).rejects.toBeUndefined();
  });

  it('starts at the beginning, and stops on a page that fails for another reason', async () => {
    const refused = () => Promise.reject(Object.assign(new Error(), { status: 413 }));
    const asked = [];
    await expect(makeRowReader(refused, async (after, limit) => { asked.push([after, limit]); throw Object.assign(new Error('down'), { status: 500 }); })()).rejects.toThrow('down');
    expect(asked).toEqual([['', 1000]]);
  });
});
