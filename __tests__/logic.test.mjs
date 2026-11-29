import { describe, it, expect } from 'vitest';
import {
  computeBalances,
  simplifyDebts,
  computeSplits,
  validateCustomSplits,
  fmtSplit,
  fmtDate,
  today,
  categoryFor,
  TOTAL_BP,
  splitPercentsForCategory,
  apportionByPercent,
  computeSplitsWithCategory,
  validateCategoryPercents,
  agreementFor,
  reimbursementStatus,
  reimbursementTerms,
  validateReimbursement,
  CATEGORIES, searchableFields,
  apportionByWeight, apportionByShares, validateShares, splitTypeLabel, SPLIT_METHODS,
  monthKey, monthLabel, expenseMonths, rangeForPeriod, expensesInRange, summarize,
  sharesError, MAX_SHARES, CATEGORY_RULE_SPLIT,
  PAYMENT_SERVICES, paymentServiceFor, normalizeHandle, validateHandle, displayHandle,
  payLink, handleMap, lastCalendarDay, requestPaymentIds, openRequests,
} from '../src/logic.js';

// ── computeSplits ─────────────────────────────────────────────────────────────

describe('computeSplits – equal', () => {
  it('splits evenly into three equal parts', () => {
    const result = computeSplits(9000, ['a', 'b', 'c'], 'equal');
    expect(result).toEqual([
      { member_id: 'a', amount_cents: 3000 },
      { member_id: 'b', amount_cents: 3000 },
      { member_id: 'c', amount_cents: 3000 },
    ]);
  });

  it('distributes remainder pennies to early members', () => {
    // $10.00 ÷ 3 → 334, 333, 333 (sums to 1000)
    const result = computeSplits(1000, ['a', 'b', 'c'], 'equal');
    expect(result[0].amount_cents).toBe(334);
    expect(result[1].amount_cents).toBe(333);
    expect(result[2].amount_cents).toBe(333);
    const total = result.reduce((s, x) => s + x.amount_cents, 0);
    expect(total).toBe(1000);
  });

  it('handles a single member (solo expense)', () => {
    const result = computeSplits(5000, ['a'], 'equal');
    expect(result).toEqual([{ member_id: 'a', amount_cents: 5000 }]);
  });

  it('returns empty array when no members', () => {
    expect(computeSplits(5000, [], 'equal')).toEqual([]);
  });
});

describe('computeSplits – custom', () => {
  it('uses provided custom amounts', () => {
    const result = computeSplits(10000, ['a', 'b'], 'custom', { a: 7000, b: 3000 });
    expect(result).toEqual([
      { member_id: 'a', amount_cents: 7000 },
      { member_id: 'b', amount_cents: 3000 },
    ]);
  });

  it('defaults missing custom amounts to 0', () => {
    const result = computeSplits(10000, ['a', 'b'], 'custom', { a: 10000 });
    expect(result[1].amount_cents).toBe(0);
  });
});

// ── validateCustomSplits ──────────────────────────────────────────────────────

describe('validateCustomSplits', () => {
  it('passes when amounts sum to the total', () => {
    expect(validateCustomSplits(10000, { a: 7000, b: 3000 })).toBe(true);
  });

  it('fails when amounts are under', () => {
    expect(validateCustomSplits(10000, { a: 5000, b: 3000 })).toBe(false);
  });

  it('fails when amounts are over', () => {
    expect(validateCustomSplits(10000, { a: 7000, b: 4000 })).toBe(false);
  });

  it('passes for a single member covering the full amount', () => {
    expect(validateCustomSplits(5000, { a: 5000 })).toBe(true);
  });
});

// ── computeBalances ───────────────────────────────────────────────────────────

describe('computeBalances', () => {
  it('records a simple two-person debt', () => {
    const expenses = [{ id: 'e1', paid_by: 'alice', amount_cents: 6000 }];
    const splits   = [
      { id: 's1', expense_id: 'e1', member_id: 'alice', amount_cents: 3000 },
      { id: 's2', expense_id: 'e1', member_id: 'bob',   amount_cents: 3000 },
    ];
    const bal = computeBalances(expenses, splits, []);
    expect(bal.alice).toBe(3000);
    expect(bal.bob).toBe(-3000);
  });

  it('handles a three-way equal split', () => {
    const expenses = [{ id: 'e1', paid_by: 'alice', amount_cents: 9000 }];
    const splits   = [
      { id: 's1', expense_id: 'e1', member_id: 'alice', amount_cents: 3000 },
      { id: 's2', expense_id: 'e1', member_id: 'bob',   amount_cents: 3000 },
      { id: 's3', expense_id: 'e1', member_id: 'carol', amount_cents: 3000 },
    ];
    const bal = computeBalances(expenses, splits, []);
    expect(bal.alice).toBe(6000);
    expect(bal.bob).toBe(-3000);
    expect(bal.carol).toBe(-3000);
  });

  it('reduces debt after a partial settlement', () => {
    const expenses = [{ id: 'e1', paid_by: 'alice', amount_cents: 6000 }];
    const splits   = [
      { id: 's1', expense_id: 'e1', member_id: 'alice', amount_cents: 3000 },
      { id: 's2', expense_id: 'e1', member_id: 'bob',   amount_cents: 3000 },
    ];
    const settlements = [{ id: 'p1', from_id: 'bob', to_id: 'alice', amount_cents: 2000 }];
    const bal = computeBalances(expenses, splits, settlements);
    expect(bal.alice).toBe(1000);
    expect(bal.bob).toBe(-1000);
  });

  it('zeroes out balances after a full settlement', () => {
    const expenses = [{ id: 'e1', paid_by: 'alice', amount_cents: 6000 }];
    const splits   = [
      { id: 's1', expense_id: 'e1', member_id: 'alice', amount_cents: 3000 },
      { id: 's2', expense_id: 'e1', member_id: 'bob',   amount_cents: 3000 },
    ];
    const settlements = [{ id: 'p1', from_id: 'bob', to_id: 'alice', amount_cents: 3000 }];
    const bal = computeBalances(expenses, splits, settlements);
    expect(bal.alice).toBe(0);
    expect(bal.bob).toBe(0);
  });

  it('handles multiple expenses from different payers', () => {
    const expenses = [
      { id: 'e1', paid_by: 'alice', amount_cents: 6000 },
      { id: 'e2', paid_by: 'bob',   amount_cents: 4000 },
    ];
    const splits = [
      { id: 's1', expense_id: 'e1', member_id: 'alice', amount_cents: 3000 },
      { id: 's2', expense_id: 'e1', member_id: 'bob',   amount_cents: 3000 },
      { id: 's3', expense_id: 'e2', member_id: 'alice', amount_cents: 2000 },
      { id: 's4', expense_id: 'e2', member_id: 'bob',   amount_cents: 2000 },
    ];
    const bal = computeBalances(expenses, splits, []);
    // alice paid 3k for bob, bob paid 2k for alice → net: alice owed 1k
    expect(bal.alice).toBe(1000);
    expect(bal.bob).toBe(-1000);
  });

  it('does not count the payer\'s own split against their balance', () => {
    const expenses = [{ id: 'e1', paid_by: 'alice', amount_cents: 3000 }];
    const splits   = [{ id: 's1', expense_id: 'e1', member_id: 'alice', amount_cents: 3000 }];
    const bal = computeBalances(expenses, splits, []);
    // Alice paid only for herself — no debt created
    expect(bal.alice ?? 0).toBe(0);
  });
});

// ── simplifyDebts ─────────────────────────────────────────────────────────────

describe('simplifyDebts', () => {
  it('produces a single transaction for a two-person debt', () => {
    const txns = simplifyDebts({ alice: 3000, bob: -3000 });
    expect(txns).toEqual([{ from_id: 'bob', to_id: 'alice', amount_cents: 3000 }]);
  });

  it('returns empty when all balances are zero', () => {
    expect(simplifyDebts({ a: 0, b: 0, c: 0 })).toEqual([]);
  });

  it('returns empty for an empty balance map', () => {
    expect(simplifyDebts({})).toEqual([]);
  });

  it('minimises transaction count for three-way debts', () => {
    // alice owed $60, bob owes $10, carol owes $50
    const txns = simplifyDebts({ alice: 6000, bob: -1000, carol: -5000 });
    expect(txns.length).toBeLessThanOrEqual(2);
    const totalPaid = txns.reduce((s, t) => s + t.amount_cents, 0);
    expect(totalPaid).toBe(6000);
    // Every transaction must credit alice
    txns.forEach(t => expect(t.to_id).toBe('alice'));
  });

  it('the sum of all from-amounts equals the sum of all to-amounts (net zero)', () => {
    const bal = { a: 5000, b: -3000, c: -2000 };
    const txns = simplifyDebts(bal);
    const outflow = txns.reduce((s, t) => s + t.amount_cents, 0);
    expect(outflow).toBe(5000);
  });
});

// ── fmtSplit ──────────────────────────────────────────────────────────────────

describe('fmtSplit', () => {
  it('formats whole dollar amounts without decimals', () => {
    expect(fmtSplit(5000)).toBe('$50');
  });

  it('formats non-whole amounts with two decimal places', () => {
    expect(fmtSplit(4567)).toBe('$45.67');
  });

  it('shows minus sign for negative values', () => {
    expect(fmtSplit(-3000)).toBe('-$30');
  });

  it('handles null as $0', () => {
    expect(fmtSplit(null)).toBe('$0');
  });

  it('formats zero correctly', () => {
    expect(fmtSplit(0)).toBe('$0');
  });
});

// ── fmtDate ───────────────────────────────────────────────────────────────────

describe('fmtDate', () => {
  it('returns empty string for falsy input', () => {
    expect(fmtDate('')).toBe('');
    expect(fmtDate(null)).toBe('');
  });

  it('formats a date in the current year without the year', () => {
    const result = fmtDate(today());
    expect(result).toMatch(/\w+ \d+/);      // e.g. "Jun 8"
    expect(result).not.toMatch(/\d{4}/);    // no year
  });
});

// ── today ─────────────────────────────────────────────────────────────────────

describe('today', () => {
  it('returns a YYYY-MM-DD formatted string', () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('matches the current date', () => {
    const d = new Date();
    const expected = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect(today()).toBe(expected);
  });
});

// ── categoryFor ──────────────────────────────────────────────────────────────

describe('categoryFor', () => {
  it('returns the matching category', () => {
    const cat = categoryFor('food');
    expect(cat.label).toBe('Food & Dining');
    expect(cat.glyph).toBe('cloche');
  });

  it('falls back to "other" for unknown ids', () => {
    const cat = categoryFor('nonexistent');
    expect(cat.id).toBe('other');
  });

  it('covers all CATEGORIES ids without falling back', () => {
    for (const cat of CATEGORIES) {
      expect(categoryFor(cat.id).id).toBe(cat.id);
    }
  });
});

describe('splitPercentsForCategory', () => {
  const saved = [
    { category: 'health', member_id: 'a', percent_bp: 7000 },
    { category: 'health', member_id: 'b', percent_bp: 3000 },
    { category: 'food',   member_id: 'a', percent_bp: 5000 },
    { category: 'food',   member_id: 'b', percent_bp: 5000 },
  ];

  it('returns the saved rule in the order the members were passed', () => {
    expect(splitPercentsForCategory(saved, 'health', ['a', 'b'])).toEqual([
      { member_id: 'a', percent_bp: 7000 },
      { member_id: 'b', percent_bp: 3000 },
    ]);
    expect(splitPercentsForCategory(saved, 'health', ['b', 'a'])).toEqual([
      { member_id: 'b', percent_bp: 3000 },
      { member_id: 'a', percent_bp: 7000 },
    ]);
  });

  it('returns null when the category has no saved rule', () => {
    expect(splitPercentsForCategory(saved, 'travel', ['a', 'b'])).toBe(null);
    expect(splitPercentsForCategory([], 'health', ['a', 'b'])).toBe(null);
  });

  it('returns null rather than reallocating when the rule is stale', () => {
    // A member joined: the saved rule covers 2 of 3 people. Silently splitting
    // the expense 70/30 between two of them and giving the third nothing would
    // be a money bug, so fall back to an even split instead.
    expect(splitPercentsForCategory(saved, 'health', ['a', 'b', 'c'])).toBe(null);
    // A member left, and the rule still names them.
    expect(splitPercentsForCategory(saved, 'health', ['a'])).toBe(null);
    // Same count, different people.
    expect(splitPercentsForCategory(saved, 'health', ['a', 'z'])).toBe(null);
  });

  it('returns null when the saved rule does not add up to 100%', () => {
    const broken = [
      { category: 'x', member_id: 'a', percent_bp: 6000 },
      { category: 'x', member_id: 'b', percent_bp: 3000 },
    ];
    expect(splitPercentsForCategory(broken, 'x', ['a', 'b'])).toBe(null);
  });

  // A total of exactly 100% is not the same as a VALID rule. These rows come
  // from the database, where any adult can write one by hand, so the form's
  // validator is not the last line of defence.
  // A coercion that "cleans" a bad value hides it from the validator that
  // comes next: Number('not-a-number') || 0 read as a deliberate 0%.
  it('returns null for a rule holding a value that is not a number', () => {
    // '' and null included on purpose: a blank is "no answer", not "0%", and
    // Number() reads both as a confident zero.
    for (const junk of ['not-a-number', undefined, null, {}, NaN, '', '  ']) {
      const rule = [
        { category: 'x', member_id: 'a', percent_bp: junk },
        { category: 'x', member_id: 'b', percent_bp: 10000 },
      ];
      expect(splitPercentsForCategory(rule, 'x', ['a', 'b']), String(junk)).toBe(null);
    }
  });

  it('still applies a rule whose percentages came back as strings', () => {
    const rule = [
      { category: 'x', member_id: 'a', percent_bp: '7000' },
      { category: 'x', member_id: 'b', percent_bp: '3000' },
    ];
    expect(splitPercentsForCategory(rule, 'x', ['a', 'b'])).toEqual([
      { member_id: 'a', percent_bp: 7000 },
      { member_id: 'b', percent_bp: 3000 },
    ]);
  });

  it('returns null for a fractional basis point', () => {
    const rule = [
      { category: 'x', member_id: 'a', percent_bp: 3333.5 },
      { category: 'x', member_id: 'b', percent_bp: 6666.5 },
    ];
    expect(splitPercentsForCategory(rule, 'x', ['a', 'b'])).toBe(null);
  });

  it('returns null for a rule that totals 100% with a negative share', () => {
    const hostile = [
      { category: 'x', member_id: 'a', percent_bp: 15000 },
      { category: 'x', member_id: 'b', percent_bp: -5000 },
    ];
    expect(splitPercentsForCategory(hostile, 'x', ['a', 'b'])).toBe(null);
  });

  it('does not let a negative share reach the apportioner', () => {
    // The failure this prevents, spelled out: apportioning -5000bp of $100
    // hands member b MINUS fifty dollars, which lands in the balances as a
    // credit nobody granted. Falling back to an even split is the documented
    // behaviour for any rule that does not apply.
    const hostile = [
      { category: 'x', member_id: 'a', percent_bp: 15000 },
      { category: 'x', member_id: 'b', percent_bp: -5000 },
    ];
    const { splits, source } = computeSplitsWithCategory(
      10000, ['a', 'b'], 'equal', {}, hostile, 'x');
    expect(source).toBe('equal');
    expect(splits).toEqual([
      { member_id: 'a', amount_cents: 5000 },
      { member_id: 'b', amount_cents: 5000 },
    ]);
    expect(splits.every(x => x.amount_cents >= 0)).toBe(true);
  });
});

describe('apportionByPercent', () => {
  const sum = (rows) => rows.reduce((s, r) => s + r.amount_cents, 0);

  it('splits evenly when the percentages divide cleanly', () => {
    expect(apportionByPercent(10000, [
      { member_id: 'a', percent_bp: 5000 },
      { member_id: 'b', percent_bp: 5000 },
    ])).toEqual([
      { member_id: 'a', amount_cents: 5000 },
      { member_id: 'b', amount_cents: 5000 },
    ]);
  });

  it('never loses or invents a penny', () => {
    // 34567¢ three ways is the classic rounding trap: 11522.33 each.
    const thirds = [
      { member_id: 'a', percent_bp: 3333 },
      { member_id: 'b', percent_bp: 3333 },
      { member_id: 'c', percent_bp: 3334 },
    ];
    for (const total of [1, 2, 3, 7, 99, 100, 101, 34567, 1000000]) {
      expect(sum(apportionByPercent(total, thirds))).toBe(total);
    }
  });

  it('gives leftover pennies to the largest remainder, deterministically', () => {
    // 100¢ at 70/30 is exact; 101¢ leaves one penny, and .7 beats .3.
    expect(apportionByPercent(101, [
      { member_id: 'a', percent_bp: 7000 },
      { member_id: 'b', percent_bp: 3000 },
    ])).toEqual([
      { member_id: 'a', amount_cents: 71 },
      { member_id: 'b', amount_cents: 30 },
    ]);
    // Tied remainders break toward the earlier member, both times.
    const tied = [
      { member_id: 'a', percent_bp: 5000 },
      { member_id: 'b', percent_bp: 5000 },
    ];
    expect(apportionByPercent(101, tied)).toEqual(apportionByPercent(101, tied));
    expect(apportionByPercent(101, tied)[0].amount_cents).toBe(51);
  });

  it('handles a zero total and an empty rule', () => {
    expect(apportionByPercent(0, [{ member_id: 'a', percent_bp: TOTAL_BP }]))
      .toEqual([{ member_id: 'a', amount_cents: 0 }]);
    expect(apportionByPercent(500, [])).toEqual([]);
  });

  it('gives everything to a 100% member', () => {
    expect(apportionByPercent(1234, [
      { member_id: 'a', percent_bp: TOTAL_BP },
      { member_id: 'b', percent_bp: 0 },
    ])).toEqual([
      { member_id: 'a', amount_cents: 1234 },
      { member_id: 'b', amount_cents: 0 },
    ]);
  });
});

describe('computeSplitsWithCategory', () => {
  const saved = [
    { category: 'health', member_id: 'a', percent_bp: 7000 },
    { category: 'health', member_id: 'b', percent_bp: 3000 },
  ];

  it('applies the category rule to an equal-type expense', () => {
    const { splits, source } = computeSplitsWithCategory(10000, ['a', 'b'], 'equal', {}, saved, 'health');
    expect(source).toBe('category');
    expect(splits).toEqual([
      { member_id: 'a', amount_cents: 7000 },
      { member_id: 'b', amount_cents: 3000 },
    ]);
  });

  it('falls back to an even split when no rule matches', () => {
    const { splits, source } = computeSplitsWithCategory(10000, ['a', 'b'], 'equal', {}, saved, 'travel');
    expect(source).toBe('equal');
    expect(splits.map(s => s.amount_cents)).toEqual([5000, 5000]);
  });

  it('lets an explicit custom split win over the category rule', () => {
    const { splits, source } = computeSplitsWithCategory(
      10000, ['a', 'b'], 'custom', { a: 9000, b: 1000 }, saved, 'health');
    expect(source).toBe('custom');
    expect(splits).toEqual([
      { member_id: 'a', amount_cents: 9000 },
      { member_id: 'b', amount_cents: 1000 },
    ]);
  });

  it('still totals the full expense under a category rule', () => {
    const { splits } = computeSplitsWithCategory(9999, ['a', 'b'], 'equal', {}, saved, 'health');
    expect(splits.reduce((s, x) => s + x.amount_cents, 0)).toBe(9999);
  });
});

describe('validateCategoryPercents', () => {
  it('accepts exactly 100% and rejects anything else', () => {
    expect(validateCategoryPercents([{ percent_bp: 5000 }, { percent_bp: 5000 }])).toBe(true);
    expect(validateCategoryPercents([{ percent_bp: 3333 }, { percent_bp: 3333 }, { percent_bp: 3334 }])).toBe(true);
    expect(validateCategoryPercents([{ percent_bp: 5000 }, { percent_bp: 4999 }])).toBe(false);
    expect(validateCategoryPercents([{ percent_bp: 5000 }, { percent_bp: 5001 }])).toBe(false);
    expect(validateCategoryPercents([])).toBe(false);
  });
});

describe('reimbursementStatus', () => {
  it('takes nothing from an agreement between two other people', () => {
    // Deleting a request leaves its agreement, so one added again under the
    // same id could name somebody who never agreed to anything. Their card
    // must not say they confirmed, or show what the other two agreed.
    const agreement = {
      status: 'locked', requester_id: 'a', payer_id: 'b', requester_agreed: 1, payer_agreed: 1,
      amount_cents: 5000, note: 'Trip',
    };
    const between = (requester_id, payer_id) => ({ status: 'pending', requester_id, payer_id, amount_cents: 900, note: 'Other' });
    expect(agreementFor(between('a', 'b'), agreement)).toBe(agreement);
    for (const request of [between('a', 'c'), between('c', 'b'), between('b', 'a')]) {
      const own = agreementFor(request, agreement);
      expect(own).toBeUndefined();
      expect(reimbursementStatus(request, own)).toBe('pending');
      expect(reimbursementTerms(request, own)).toEqual({ amount_cents: 900, note: 'Other', recorded: false, changed: false });
    }
    expect(agreementFor(between('a', 'b'), undefined)).toBeUndefined();
  });

  const req = (status) => ({ id: 'r1', status });

  it('derives the lock from the agreement row', () => {
    expect(reimbursementStatus(req('pending'), { status: 'locked' })).toBe('locked');
    expect(reimbursementStatus(req('pending'), { status: 'pending' })).toBe('pending');
    expect(reimbursementStatus(req('pending'), undefined)).toBe('pending');
  });

  it('lets terminal states on the request win over the lock', () => {
    expect(reimbursementStatus(req('cancelled'), { status: 'locked' })).toBe('cancelled');
    expect(reimbursementStatus(req('settled'), { status: 'locked' })).toBe('settled');
  });
});

describe('reimbursementTerms', () => {
  const row = { id: 'r1', amount_cents: 5000, note: 'Dentist' };

  it('reads the request row until someone confirms', () => {
    expect(reimbursementTerms(row, undefined)).toEqual({ amount_cents: 5000, note: 'Dentist', recorded: false, changed: false });
    expect(reimbursementTerms(row, { requester_agreed: 0, payer_agreed: 0, amount_cents: null, note: null }))
      .toEqual({ amount_cents: 5000, note: 'Dentist', recorded: false, changed: false });
  });

  it('reads the terms recorded with a confirmation, not the row', () => {
    const agr = { requester_agreed: 1, payer_agreed: 0, status: 'pending', amount_cents: 5000, note: 'Dentist' };
    expect(reimbursementTerms(row, agr)).toEqual({ amount_cents: 5000, note: 'Dentist', recorded: true, changed: false });
    expect(reimbursementTerms({ ...row, amount_cents: 8000 }, agr))
      .toEqual({ amount_cents: 5000, note: 'Dentist', recorded: true, changed: true });
    expect(reimbursementTerms({ ...row, note: 'Orthodontist' }, agr).changed).toBe(true);
  });

  it('keeps the recorded note exactly as the hub holds it, and does not call an empty one changed', () => {
    const agr = { requester_agreed: 1, payer_agreed: 1, status: 'locked', amount_cents: 5000, note: null };
    expect(reimbursementTerms({ ...row, note: '' }, agr)).toEqual({ amount_cents: 5000, note: null, recorded: true, changed: false });
    expect(reimbursementTerms({ ...row, note: '' }, { ...agr, note: '' }).note).toBe('');
  });

  it('flags a confirmation that carries no recorded terms', () => {
    const agr = { requester_agreed: 1, payer_agreed: 0, status: 'pending', amount_cents: null, note: null };
    expect(reimbursementTerms(row, agr)).toEqual({ amount_cents: 5000, note: 'Dentist', recorded: false, changed: true });
  });
});

describe('validateReimbursement', () => {
  const base = { requester_id: 'a', payer_id: 'b', amount_cents: 1000 };

  it('accepts a well-formed request', () => {
    expect(validateReimbursement(base)).toEqual({ ok: true });
  });
  it('rejects a missing or self payer', () => {
    expect(validateReimbursement({ ...base, payer_id: '' }).ok).toBe(false);
    expect(validateReimbursement({ ...base, payer_id: 'a' }).ok).toBe(false);
  });
  it('rejects non-positive, fractional, and absurd amounts', () => {
    for (const amount_cents of [0, -100, 12.5, NaN, '1000', null]) {
      expect(validateReimbursement({ ...base, amount_cents }).ok).toBe(false);
    }
    expect(validateReimbursement({ ...base, amount_cents: 100_000_001 }).ok).toBe(false);
  });
});

describe("searchableFields", () => {
  it("reaches the category and note, not just the description", () => {
    const fields = searchableFields({ description: "Weekly shop", category: "groceries", note: "Tesco" });
    expect(fields).toContain("groceries");
    expect(fields).toContain("Tesco");
  });
});

// ── shares & per-expense percent ─────────────────────────────────────────────

describe('apportionByShares', () => {
  const sum = (rows) => rows.reduce((s, r) => s + r.amount_cents, 0);

  it('gives a 2:1:1 split exactly a half and two quarters', () => {
    expect(apportionByShares(10000, [
      { member_id: 'a', shares: 2 },
      { member_id: 'b', shares: 1 },
      { member_id: 'c', shares: 1 },
    ])).toEqual([
      { member_id: 'a', amount_cents: 5000 },
      { member_id: 'b', amount_cents: 2500 },
      { member_id: 'c', amount_cents: 2500 },
    ]);
  });

  it('never loses or invents a penny, at any total', () => {
    const shares = [
      { member_id: 'a', shares: 2 },
      { member_id: 'b', shares: 1 },
      { member_id: 'c', shares: 1 },
    ];
    for (let total = 1; total <= 400; total++) {
      expect(sum(apportionByShares(total, shares)), `total ${total}`).toBe(total);
    }
  });

  it('breaks a tied remainder toward the earlier member, like every other mode', () => {
    expect(apportionByShares(101, [
      { member_id: 'a', shares: 1 },
      { member_id: 'b', shares: 1 },
    ])).toEqual([
      { member_id: 'a', amount_cents: 51 },
      { member_id: 'b', amount_cents: 50 },
    ]);
  });

  it('gives a member with zero shares nothing', () => {
    const out = apportionByShares(900, [
      { member_id: 'a', shares: 2 },
      { member_id: 'b', shares: 0 },
      { member_id: 'c', shares: 1 },
    ]);
    expect(out.find(r => r.member_id === 'b').amount_cents).toBe(0);
    expect(sum(out)).toBe(900);
  });

  it('pays nobody rather than dividing by zero when every share is zero', () => {
    const out = apportionByShares(900, [
      { member_id: 'a', shares: 0 },
      { member_id: 'b', shares: 0 },
    ]);
    expect(out.every(r => r.amount_cents === 0)).toBe(true);
  });

  it('truncates a fractional share rather than rounding underneath the rounding', () => {
    expect(apportionByShares(300, [
      { member_id: 'a', shares: 1.9 },
      { member_id: 'b', shares: 1 },
    ])).toEqual([
      { member_id: 'a', amount_cents: 150 },
      { member_id: 'b', amount_cents: 150 },
    ]);
  });
});

describe('apportionByWeight divisor', () => {
  // This is the whole reason the divisor is a parameter: a saved 3333/3333/3333
  // rule totals 9,999bp, and dividing by its own sum would renormalize it into
  // a rule nobody agreed to instead of letting the leftover pass fix the gap.
  it('keeps a short percent rule short rather than renormalising it', () => {
    const thirds = [
      { member_id: 'a', weight: 3333 },
      { member_id: 'b', weight: 3333 },
      { member_id: 'c', weight: 3333 },
    ];
    // At $10,000 the two divisors visibly disagree: against TOTAL_BP the rule
    // only claims 99.99% and the largest-remainder pass runs out of members
    // before it runs out of pennies, so 97¢ goes unallocated — which is what a
    // rule that does not add up to 100% MEANS. Dividing by the rule's own sum
    // would hide that by quietly scaling it up to 100%.
    const byTotal = apportionByWeight(1000000, thirds, TOTAL_BP);
    const bySum   = apportionByWeight(1000000, thirds, 9999);
    expect(byTotal.reduce((s, r) => s + r.amount_cents, 0)).toBe(999903);
    expect(bySum.reduce((s, r) => s + r.amount_cents, 0)).toBe(1000000);
    // Unreachable from the UI: validateCategoryPercents refuses to save a rule
    // that is not exactly 100%, so only a hand-written /api/db row gets here.
    expect(validateCategoryPercents(thirds.map(t => ({ percent_bp: t.weight })))).toBe(false);
  });
});

describe('computeSplits – shares and percent', () => {
  it('defaults a member with no share entry to one share', () => {
    expect(computeSplits(9000, ['a', 'b', 'c'], 'shares', {}, { a: 2 })).toEqual([
      { member_id: 'a', amount_cents: 4500 },
      { member_id: 'b', amount_cents: 2250 },
      { member_id: 'c', amount_cents: 2250 },
    ]);
  });

  it('reads percent weights as basis points', () => {
    expect(computeSplits(10000, ['a', 'b'], 'percent', {}, { a: 7000, b: 3000 })).toEqual([
      { member_id: 'a', amount_cents: 7000 },
      { member_id: 'b', amount_cents: 3000 },
    ]);
  });

  it('gives a percent split with no weights nothing, rather than an even split', () => {
    // Silently evening out an unfilled percent form would record a split the
    // member never chose and never saw in the preview.
    expect(computeSplits(10000, ['a', 'b'], 'percent')).toEqual([
      { member_id: 'a', amount_cents: 0 },
      { member_id: 'b', amount_cents: 0 },
    ]);
  });

  it('leaves equal and custom exactly as they were', () => {
    expect(computeSplits(1000, ['a', 'b', 'c'], 'equal')[0].amount_cents).toBe(334);
    expect(computeSplits(1000, ['a'], 'custom', { a: 1000 })).toEqual([
      { member_id: 'a', amount_cents: 1000 },
    ]);
  });
});

describe('computeSplitsWithCategory – method reporting', () => {
  it('names the per-expense method instead of collapsing it to custom', () => {
    expect(computeSplitsWithCategory(9000, ['a', 'b'], 'shares', {}, [], 'food', { a: 2 }).source)
      .toBe('shares');
    expect(computeSplitsWithCategory(9000, ['a', 'b'], 'percent', {}, [], 'food', { a: 10000 }).source)
      .toBe('percent');
  });

  it('still lets the saved category rule win, but only for an equal split', () => {
    const rules = [
      { category: 'health', member_id: 'a', percent_bp: 6000 },
      { category: 'health', member_id: 'b', percent_bp: 4000 },
    ];
    expect(computeSplitsWithCategory(10000, ['a', 'b'], 'equal', {}, rules, 'health').source)
      .toBe('category');
    // A member who picked shares on this one expense means it, so the saved
    // rule must not quietly overrule the choice they just made.
    const shares = computeSplitsWithCategory(10000, ['a', 'b'], 'shares', {}, rules, 'health', { a: 1, b: 1 });
    expect(shares.source).toBe('shares');
    expect(shares.splits[0].amount_cents).toBe(5000);
  });
});

describe('validateShares', () => {
  it('accepts whole shares with at least one positive', () => {
    expect(validateShares({ a: 2, b: 0 }, ['a', 'b'])).toBe(true);
    expect(validateShares({}, ['a', 'b'])).toBe(true);   // both default to 1
  });
  it('rejects an all-zero, negative, fractional or absurd set', () => {
    expect(validateShares({ a: 0, b: 0 }, ['a', 'b'])).toBe(false);
    expect(validateShares({ a: -1, b: 1 }, ['a', 'b'])).toBe(false);
    expect(validateShares({ a: 1.5, b: 1 }, ['a', 'b'])).toBe(false);
    expect(validateShares({ a: 100000, b: 1 }, ['a', 'b'])).toBe(false);
  });
});

describe('splitTypeLabel', () => {
  it('labels every method the form offers', () => {
    for (const m of SPLIT_METHODS) expect(splitTypeLabel(m.id)).toBe(m.label);
  });
  it('reads an unknown or missing stored value as Equal', () => {
    expect(splitTypeLabel(undefined)).toBe('Equal');
    expect(splitTypeLabel('something_else')).toBe('Equal');
  });
});

// ── spending summary ─────────────────────────────────────────────────────────

const SUM_EXPENSES = [
  { id: 'e1', paid_by: 'a', amount_cents: 6000, category: 'food',      date: '2026-09-04' },
  { id: 'e2', paid_by: 'b', amount_cents: 4000, category: 'food',      date: '2026-09-20' },
  { id: 'e3', paid_by: 'a', amount_cents: 9000, category: 'utilities', date: '2026-08-11' },
  { id: 'e4', paid_by: 'a', amount_cents: 1000, category: 'food',      date: '2025-12-31' },
];
const SUM_SPLITS = [
  { expense_id: 'e1', member_id: 'a', amount_cents: 3000 },
  { expense_id: 'e1', member_id: 'b', amount_cents: 3000 },
  { expense_id: 'e2', member_id: 'a', amount_cents: 2000 },
  { expense_id: 'e2', member_id: 'b', amount_cents: 2000 },
  { expense_id: 'e3', member_id: 'a', amount_cents: 4500 },
  { expense_id: 'e3', member_id: 'b', amount_cents: 4500 },
  { expense_id: 'e4', member_id: 'a', amount_cents: 1000 },
];

describe('monthKey / monthLabel / expenseMonths', () => {
  it('takes the month straight off the stored string', () => {
    expect(monthKey('2026-09-04')).toBe('2026-09');
    expect(monthKey('')).toBe(null);
    expect(monthKey(undefined)).toBe(null);
  });
  it('names a month without going through Date, which would shift it west of UTC', () => {
    expect(monthLabel('2026-09')).toBe('September 2026');
    expect(monthLabel('2026-01')).toBe('January 2026');
    expect(monthLabel('2026-12')).toBe('December 2026');
  });
  it('lists the months present, newest first, without repeats', () => {
    expect(expenseMonths(SUM_EXPENSES)).toEqual(['2026-09', '2026-08', '2025-12']);
  });
});

describe('rangeForPeriod', () => {
  it('opens both ends for all time and for anything it does not recognise', () => {
    expect(rangeForPeriod('all')).toEqual({ from: null, to: null });
    expect(rangeForPeriod('month:nonsense')).toEqual({ from: null, to: null });
    expect(rangeForPeriod(undefined)).toEqual({ from: null, to: null });
  });
  it('bounds a month above every day it can contain', () => {
    const { from, to } = rangeForPeriod('month:2026-02');
    expect(from).toBe('2026-02-01');
    expect('2026-02-29' <= to).toBe(true);
    expect('2026-03-01' <= to).toBe(false);
  });
  it('bounds a year the same way', () => {
    const { from, to } = rangeForPeriod('year:2026');
    expect(expensesInRange(SUM_EXPENSES, { from, to }).map(e => e.id)).toEqual(['e1', 'e2', 'e3']);
  });
});

describe('summarize', () => {
  it('totals a month by category', () => {
    const s = summarize(SUM_EXPENSES, SUM_SPLITS, rangeForPeriod('month:2026-09'));
    expect(s.total_cents).toBe(10000);
    expect(s.count).toBe(2);
    expect(s.byCategory).toEqual([{ category: 'food', total_cents: 10000, count: 2 }]);
  });

  it('ranks categories by spend', () => {
    const s = summarize(SUM_EXPENSES, SUM_SPLITS, rangeForPeriod('year:2026'));
    expect(s.byCategory.map(c => c.category)).toEqual(['food', 'utilities']);
  });

  it('reports what each person paid and what they owed as separate numbers', () => {
    const s = summarize(SUM_EXPENSES, SUM_SPLITS, rangeForPeriod('year:2026'));
    const a = s.byMember.find(r => r.member_id === 'a');
    const b = s.byMember.find(r => r.member_id === 'b');
    expect(a).toMatchObject({ paid_cents: 15000, share_cents: 9500, net_cents: 5500 });
    expect(b).toMatchObject({ paid_cents: 4000, share_cents: 9500, net_cents: -5500 });
  });

  it('counts only the splits of expenses inside the range', () => {
    // e4's split sits outside 2026 and must not inflate a's share.
    const s = summarize(SUM_EXPENSES, SUM_SPLITS, rangeForPeriod('year:2026'));
    expect(s.byMember.find(r => r.member_id === 'a').share_cents).toBe(9500);
  });

  it('nets to zero across everybody, because every cent was split', () => {
    const s = summarize(SUM_EXPENSES, SUM_SPLITS, {});
    expect(s.byMember.reduce((t, r) => t + r.net_cents, 0)).toBe(0);
  });

  it('is empty rather than undefined for a period with nothing in it', () => {
    const s = summarize(SUM_EXPENSES, SUM_SPLITS, rangeForPeriod('month:2019-01'));
    expect(s).toMatchObject({ total_cents: 0, count: 0, byCategory: [], byMember: [] });
  });
});

// ── pay-via links ────────────────────────────────────────────────────────────

describe('normalizeHandle / displayHandle', () => {
  it('drops the sigil people type out of habit', () => {
    expect(normalizeHandle('@sam')).toBe('sam');
    expect(normalizeHandle('  $sam ')).toBe('sam');
    expect(normalizeHandle(null)).toBe('');
  });
  it('puts the sigil back for display, per service', () => {
    expect(displayHandle('venmo', 'sam')).toBe('@sam');
    expect(displayHandle('cashapp', 'sam')).toBe('$sam');
    expect(displayHandle('paypal', 'sam')).toBe('sam');
  });
});

describe('validateHandle', () => {
  it('accepts an ordinary username, an email and a phone', () => {
    expect(validateHandle('venmo', '@sam-mayer').ok).toBe(true);
    expect(validateHandle('zelle', 'sam@example.com').ok).toBe(true);
    expect(validateHandle('zelle', '+15551234567').ok).toBe(true);
  });
  it('refuses anything that could change where the link points', () => {
    for (const bad of ['sam/../evil', 'evil.com/sam', 'a b', 'javascript:alert(1)', '']) {
      expect(validateHandle('venmo', bad).ok, bad).toBe(false);
    }
  });
  it('refuses a service nobody offers', () => {
    expect(validateHandle('not-a-service', 'sam').ok).toBe(false);
  });

  // The rules follow the service, because only three of the five ever become a
  // URL. Zelle and 'other' were held to URL-path rules and rejected the exact
  // values their own hints ask for.
  it('accepts the free-text shapes Zelle and Other advertise', () => {
    for (const ok of ['+1 (555) 123-4567', 'sam@example.com', 'Cash or check', '$20 in cash']) {
      expect(validateHandle('zelle', ok).ok, ok).toBe(true);
      expect(validateHandle('other', ok).ok, ok).toBe(true);
    }
  });

  it('keeps holding the link-building services to URL-path rules', () => {
    // The same strings, against a service that DOES build a URL.
    for (const bad of ['+1 (555) 123-4567', 'Cash or check']) {
      expect(validateHandle('venmo', bad).ok, bad).toBe(false);
      expect(validateHandle('cashapp', bad).ok, bad).toBe(false);
    }
  });

  it('still bounds a free-text handle', () => {
    expect(validateHandle('other', 'x'.repeat(65)).ok).toBe(false);
    expect(validateHandle('other', 'x'.repeat(64)).ok).toBe(true);
    expect(validateHandle('other', 'pay\u0000me').ok).toBe(false);
    expect(validateHandle('other', '....').ok).toBe(false);   // names nobody
    expect(validateHandle('other', '   ').ok).toBe(false);
  });

  it('leaves the leading character of a free-text answer alone', () => {
    // '$20 in cash' is an answer, not a Cashtag with a stray dollar on it.
    expect(validateHandle('other', '$20 in cash').handle).toBe('$20 in cash');
    expect(validateHandle('cashapp', '$sam').handle).toBe('sam');
    expect(displayHandle('other', '$20 in cash')).toBe('$20 in cash');
  });

  it('gives a free-text handle no link rather than calling it invalid', () => {
    const phone = '+1 (555) 123-4567';
    expect(validateHandle('zelle', phone).ok).toBe(true);
    expect(payLink('zelle', phone, 14000)).toBe(null);
  });
});

describe('payLink', () => {
  it('builds a prefilled https link for the services that take one', () => {
    expect(payLink('venmo', '@sam', 14000, 'Rent'))
      .toBe('https://venmo.com/sam?txn=pay&amount=140.00&note=Rent');
    expect(payLink('paypal', 'sam', 14000)).toBe('https://paypal.me/sam/140.00');
    expect(payLink('cashapp', '$sam', 14000)).toBe('https://cash.app/$sam/140.00');
  });

  it('omits the amount rather than sending a zero or a negative', () => {
    expect(payLink('venmo', 'sam', 0)).toBe('https://venmo.com/sam?txn=pay');
    expect(payLink('paypal', 'sam', -500)).toBe('https://paypal.me/sam');
  });

  it('returns nothing for services with no web hand-off', () => {
    expect(payLink('zelle', 'sam@example.com', 100)).toBe(null);
    expect(payLink('other', 'sam', 100)).toBe(null);
  });

  it('refuses a handle that could change the scheme or escape the path segment', () => {
    for (const bad of ['/evil', '..%2Fevil', 'javascript:alert(1)', 'a b', '//evil.com', '..', '-']) {
      expect(payLink('venmo', bad, 100), bad).toBe(null);
      expect(validateHandle('venmo', bad).ok, bad).toBe(false);
    }
  });

  it('keeps the host fixed even for a handle that looks like a domain', () => {
    // 'evil.com' is a legal username string, so it is not rejected — it simply
    // lands on venmo.com/evil.com. The host is a literal in payLink and no
    // stored value reaches it, which is the property that matters.
    const url = new URL(payLink('venmo', 'evil.com', 100));
    expect(url.origin).toBe('https://venmo.com');
    expect(url.pathname).toBe('/evil.com');
  });

  it('keeps the whole handle inside one path segment', () => {
    const url = new URL(payLink('venmo', 'sam.o_1-2', 100));
    expect(url.origin).toBe('https://venmo.com');
    expect(url.pathname).toBe('/sam.o_1-2');
  });

  it('trims a long note rather than building an unbounded URL', () => {
    const url = payLink('venmo', 'sam', 100, 'x'.repeat(500));
    expect(new URL(url).searchParams.get('note').length).toBe(200);
  });
});

describe('handleMap / paymentServiceFor', () => {
  it('keys saved handles by member', () => {
    const map = handleMap([{ member_id: 'a', service: 'venmo', handle: 'sam' }]);
    expect(map.get('a')).toEqual({ service: 'venmo', handle: 'sam' });
    expect(map.get('zzz')).toBe(undefined);
    expect(handleMap(undefined).size).toBe(0);
  });
  it('leaves out a removed username, which only its owner can still read', () => {
    const map = handleMap([
      { member_id: 'a', service: 'venmo', handle: 'sam', visibility: 'owner' },
      { member_id: 'b', service: 'venmo', handle: 'pat', visibility: 'everyone' },
    ]);
    expect(map.has('a')).toBe(false);
    expect(map.get('b')).toEqual({ service: 'venmo', handle: 'pat' });
  });
  it('falls back to the catch-all service rather than returning undefined', () => {
    expect(paymentServiceFor('nope').id).toBe('other');
    expect(PAYMENT_SERVICES.some(s => s.id === 'venmo')).toBe(true);
  });
});

// ── review regressions ───────────────────────────────────────────────────────

describe('validateCategoryPercents rejects a negative share', () => {
  it('refuses -10/110 even though it sums to exactly 100%', () => {
    // The sum check alone let this through, and apportioning it wrote a
    // NEGATIVE amount_cents, which computeBalances reads as the payer owing
    // money to the member whose share it was.
    expect(validateCategoryPercents([{ percent_bp: -5000 }, { percent_bp: 15000 }])).toBe(false);
  });

  it('refuses a non-numeric share rather than coercing it to zero', () => {
    expect(validateCategoryPercents([{ percent_bp: 'x' }, { percent_bp: 10000 }])).toBe(false);
    expect(validateCategoryPercents([{ percent_bp: NaN }, { percent_bp: 10000 }])).toBe(false);
  });

  it('still accepts an ordinary rule', () => {
    expect(validateCategoryPercents([{ percent_bp: 6000 }, { percent_bp: 4000 }])).toBe(true);
    expect(validateCategoryPercents([{ percent_bp: 0 }, { percent_bp: 10000 }])).toBe(true);
  });

  it('is what stands between a saved rule and a negative split', () => {
    const bad = [{ member_id: 'a', percent_bp: -5000 }, { member_id: 'b', percent_bp: 15000 }];
    expect(validateCategoryPercents(bad)).toBe(false);
    // …because the apportionment itself will faithfully produce one.
    expect(apportionByPercent(10000, bad)[0].amount_cents).toBeLessThan(0);
  });
});

describe('an expense records the rule that actually split it', () => {
  const rules = [
    { category: 'health', member_id: 'a', percent_bp: 7000 },
    { category: 'health', member_id: 'b', percent_bp: 3000 },
  ];

  it('reports source "category" when the saved rule wins over an equal split', () => {
    const out = computeSplitsWithCategory(10000, ['a', 'b'], 'equal', {}, rules, 'health');
    expect(out.source).toBe(CATEGORY_RULE_SPLIT);
    expect(out.splits).toEqual([
      { member_id: 'a', amount_cents: 7000 },
      { member_id: 'b', amount_cents: 3000 },
    ]);
  });

  it('labels that stored value as the rule it was, not as Equal', () => {
    // Storing the form's setting instead of the source made a 70/30 expense
    // print "Equal" in the detail row and in the exported ledger.
    expect(splitTypeLabel(CATEGORY_RULE_SPLIT)).toBe('Category rule');
    expect(splitTypeLabel(CATEGORY_RULE_SPLIT)).not.toBe('Equal');
  });

  it('still reports "equal" when no rule covers the category', () => {
    expect(computeSplitsWithCategory(10000, ['a', 'b'], 'equal', {}, rules, 'food').source).toBe('equal');
  });
});

describe('sharesError names the rule that was broken', () => {
  it('distinguishes an empty set from an over-large one', () => {
    expect(sharesError({ a: 0, b: 0 }, ['a', 'b'])).toMatch(/at least one/i);
    expect(sharesError({ a: MAX_SHARES + 1, b: 1 }, ['a', 'b'])).toContain(String(MAX_SHARES));
    expect(sharesError({ a: 1.5, b: 1 }, ['a', 'b'])).toMatch(/whole numbers/i);
    expect(sharesError({ a: -1, b: 1 }, ['a', 'b'])).toMatch(/whole numbers/i);
  });

  it('says nothing when the shares are usable', () => {
    expect(sharesError({ a: 2, b: 1 }, ['a', 'b'])).toBe(null);
    expect(sharesError({}, ['a', 'b'])).toBe(null);
  });

  it('agrees with validateShares in both directions', () => {
    for (const w of [{ a: 0, b: 0 }, { a: 1001, b: 1 }, { a: 1.5 }, { a: 2, b: 1 }, {}]) {
      expect(validateShares(w, ['a', 'b'])).toBe(sharesError(w, ['a', 'b']) === null);
    }
  });
});

describe('a percent set that is not 100% has no per-member answer', () => {
  it('apportions a number that looks authoritative and is not', () => {
    // 1% / 0% of $100. The largest-remainder pass gives out at most one penny
    // per member, so 99 dollars simply vanish. The form must not preview this;
    // this test pins WHY, so the gate in updateWeightTotals is not "cleaned up".
    const out = computeSplits(10000, ['a', 'b'], 'percent', {}, { a: 100 });
    expect(out.reduce((s, r) => s + r.amount_cents, 0)).not.toBe(10000);
    expect(validateCategoryPercents([{ percent_bp: 100 }, { percent_bp: 0 }])).toBe(false);
  });
});

// ── Exact transfer lists and boundaries (mutation-testing gaps) ──────────────

describe('simplifyDebts – exact transfers', () => {
  it('pays the largest creditor first when one debtor owes many', () => {
    expect(simplifyDebts({ a: 100, b: 300, x: -400 })).toEqual([
      { from_id: 'x', to_id: 'b', amount_cents: 300 },
      { from_id: 'x', to_id: 'a', amount_cents: 100 },
    ]);
  });

  it('takes the largest debtor first when many owe one', () => {
    expect(simplifyDebts({ y: -100, z: -300, c: 400 })).toEqual([
      { from_id: 'z', to_id: 'c', amount_cents: 300 },
      { from_id: 'y', to_id: 'c', amount_cents: 100 },
    ]);
  });

  it('matches many debtors to many creditors greedily, largest against largest', () => {
    expect(simplifyDebts({ x: -100, b: 200, y: -600, a: 500 })).toEqual([
      { from_id: 'y', to_id: 'a', amount_cents: 500 },
      { from_id: 'y', to_id: 'b', amount_cents: 100 },
      { from_id: 'x', to_id: 'b', amount_cents: 100 },
    ]);
  });

  it('leaves zero balances out and only moves money between the others', () => {
    expect(simplifyDebts({ z: 0, a: 250, b: -250, w: 0 })).toEqual([
      { from_id: 'b', to_id: 'a', amount_cents: 250 },
    ]);
  });

  it('stops cleanly when rounding leaves the debtors owing a cent more than the creditors are owed', () => {
    // 100.4 rounds to 100, -100.6 to -101: the creditors run out first.
    expect(simplifyDebts({ a: 100.4, b: -100.6 })).toEqual([{ from_id: 'b', to_id: 'a', amount_cents: 100 }]);
  });

  it('stops cleanly when rounding leaves the creditors owed a cent more than the debtors owe', () => {
    expect(simplifyDebts({ a: 100.6, b: -100.4 })).toEqual([{ from_id: 'b', to_id: 'a', amount_cents: 100 }]);
  });

  it('settles nothing for balances that round to zero', () => {
    expect(simplifyDebts({ a: 0.4, b: -0.4 })).toEqual([]);
  });
});

describe('computeBalances – an expense with no splits', () => {
  it('records the payer at zero and nobody else', () => {
    expect(computeBalances([{ id: 'e1', paid_by: 'a', amount_cents: 500 }], [], [])).toEqual({ a: 0 });
  });
});

describe('splitPercentsForCategory – a rule naming someone outside the split', () => {
  it('refuses a rule with an extra member even when the others still total 100%', () => {
    const rows = [
      { category: 'food', member_id: 'ana', percent_bp: 6000 },
      { category: 'food', member_id: 'sam', percent_bp: 4000 },
      { category: 'food', member_id: 'kim', percent_bp: 0 },
    ];
    expect(splitPercentsForCategory(rows, 'food', ['ana', 'sam'])).toBeNull();
  });
});

describe('apportion helpers – missing input', () => {
  it('returns no splits for null or empty weights', () => {
    expect(apportionByWeight(100, null, 3)).toEqual([]);
    expect(apportionByWeight(100, [], 3)).toEqual([]);
    expect(apportionByPercent(100, null)).toEqual([]);
    expect(apportionByShares(100, null)).toEqual([]);
  });
});

describe('validateReimbursement – the upper bound', () => {
  it('accepts exactly $1,000,000 and refuses a cent more', () => {
    const base = { payer_id: 'b', requester_id: 'a' };
    expect(validateReimbursement({ ...base, amount_cents: 100_000_000 })).toEqual({ ok: true });
    expect(validateReimbursement({ ...base, amount_cents: 100_000_001 }).ok).toBe(false);
  });
});

describe('fmtSplit / fmtDate – exact text', () => {
  it('shows two decimals for a part-dollar amount and $0 for a missing one', () => {
    expect(fmtSplit(150)).toBe('$1.50');
    expect(fmtSplit(-150)).toBe('-$1.50');
    expect(fmtSplit(undefined)).toBe('$0');
  });
  it('adds the year to a date from another year', () => {
    expect(fmtDate('2001-06-08')).toBe('Jun 8, 2001');
  });
});

describe('categories', () => {
  it('lists every category id in form order', () => {
    expect(CATEGORIES.map(c => c.id)).toEqual(
      ['food', 'transport', 'utilities', 'household', 'entertainment', 'shopping', 'travel', 'health', 'other']);
    for (const c of CATEGORIES) expect(categoryFor(c.id)).toBe(c);
  });
});

describe('monthKey / monthLabel / expenseMonths – malformed dates', () => {
  it('needs a four-digit year and two-digit month at the start', () => {
    expect(monthKey('x2026-09-01')).toBeNull();
    expect(monthKey('2026-9-01')).toBeNull();
  });
  it('labels a missing key as empty', () => {
    expect(monthLabel(undefined)).toBe('');
  });
  it('skips undated expenses', () => {
    expect(expenseMonths([{ date: '2026-09-01' }, { date: null }, { date: 'bad' }])).toEqual(['2026-09']);
  });
});

describe('rangeForPeriod – exact bounds and malformed periods', () => {
  it('gives exact month and year bounds', () => {
    expect(rangeForPeriod('month:2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-32' });
    expect(rangeForPeriod('year:2026')).toEqual({ from: '2026-01-01', to: '2026-12-32' });
  });
  it('opens both ends when the value does not fit the kind', () => {
    const open = { from: null, to: null };
    expect(rangeForPeriod('year:2026-09')).toEqual(open);
    expect(rangeForPeriod('month:2026')).toEqual(open);
    expect(rangeForPeriod('week:2026')).toEqual(open);
    expect(rangeForPeriod('month:x2026-09')).toEqual(open);
    expect(rangeForPeriod('month:2026-091')).toEqual(open);
    expect(rangeForPeriod('year:x2026')).toEqual(open);
    expect(rangeForPeriod('year:20261')).toEqual(open);
  });
});

describe('expensesInRange', () => {
  const rows = [
    { id: 'before', date: '2026-08-31' },
    { id: 'first', date: '2026-09-01' },
    { id: 'last', date: '2026-09-30' },
    { id: 'after', date: '2026-10-01' },
    { id: 'undated', date: null },
  ];
  const ids = (range) => expensesInRange(rows, range).map(e => e.id);

  it('includes both bounds', () => {
    expect(ids({ from: '2026-09-01', to: '2026-09-30' })).toEqual(['first', 'last']);
  });
  it('treats a null bound as open', () => {
    expect(ids({ from: '2026-09-30' })).toEqual(['last', 'after']);
    expect(ids({ to: '2026-09-01' })).toEqual(['before', 'first']);
  });
  it('keeps an undated expense only when the range is all time', () => {
    expect(ids({})).toEqual(['before', 'first', 'last', 'after', 'undated']);
    expect(ids()).toEqual(['before', 'first', 'last', 'after', 'undated']);
  });
  it('is empty for no expenses', () => {
    expect(expensesInRange(null)).toEqual([]);
  });
});

describe('summarize – ordering', () => {
  it('ranks categories by spend and members by what they paid, whatever order they were entered', () => {
    const expenses = [
      { id: 'e1', paid_by: 'b', amount_cents: 1000, category: 'transport', date: '2026-09-01' },
      { id: 'e2', paid_by: 'a', amount_cents: 5000, category: 'food', date: '2026-09-02' },
      { id: 'e3', paid_by: 'c', amount_cents: 3000, category: 'travel', date: '2026-09-03' },
    ];
    const s = summarize(expenses, [], {});
    expect(s.byCategory.map(c => c.category)).toEqual(['food', 'travel', 'transport']);
    expect(s.byMember).toEqual([
      { member_id: 'a', paid_cents: 5000, share_cents: 0, net_cents: 5000 },
      { member_id: 'c', paid_cents: 3000, share_cents: 0, net_cents: 3000 },
      { member_id: 'b', paid_cents: 1000, share_cents: 0, net_cents: 1000 },
    ]);
  });
});

describe('normalizeHandle / validateHandle – sigils', () => {
  it('strips every leading sigil and only leading ones', () => {
    expect(normalizeHandle('@@sam')).toBe('sam');
    expect(normalizeHandle('sam@x.com')).toBe('sam@x.com');
  });
  it('asks for a username when only a sigil was typed', () => {
    expect(validateHandle('venmo', '@')).toEqual({ ok: false, error: 'Enter your username.' });
  });
});

describe('lastCalendarDay', () => {
  it("turns a range's day 32 into the month's real last day", () => {
    expect(lastCalendarDay('2026-02-32')).toBe('2026-02-28');
    expect(lastCalendarDay('2028-02-32')).toBe('2028-02-29');
    expect(lastCalendarDay('2026-04-32')).toBe('2026-04-30');
    expect(lastCalendarDay('2026-12-32')).toBe('2026-12-31');
  });
  it('leaves a real date, and no date, alone', () => {
    expect(lastCalendarDay('2026-02-14')).toBe('2026-02-14');
    expect(lastCalendarDay(null)).toBe(null);
  });
});

// A request stands on its own and is kept out of the shared balance, so the
// payment an earlier version recorded for one is left out too: counted, it
// showed the member who had just paid as owed the money back.
describe('reimbursement requests and the shared balance', () => {
  const at = '2026-11-03T10:00:00.000Z';
  const request = (status, over = {}) => ({ id: 'r1', requester_id: 'alice', payer_id: 'bob', amount_cents: 5000, status, updated_at: at, ...over });
  const payment = (over = {}) => ({ id: 'p1', from_id: 'bob', to_id: 'alice', amount_cents: 5000, settled_at: at, ...over });

  it("finds the payment written in the same batch that closed a request", () => {
    expect([...requestPaymentIds([payment()], [request('settled')])]).toEqual(['p1']);
    const paid = requestPaymentIds([payment()], [request('settled')]);
    expect(computeBalances([], [], [payment()].filter(x => !paid.has(x.id)))).toEqual({});
  });

  it('leaves every other payment in the balance', () => {
    const settled = [request('settled')];
    expect(requestPaymentIds([payment({ settled_at: '2026-11-03T10:00:00.001Z' })], settled).size).toBe(0);
    expect(requestPaymentIds([payment({ amount_cents: 4999 })], settled).size).toBe(0);
    expect(requestPaymentIds([payment({ from_id: 'alice', to_id: 'bob' })], settled).size).toBe(0);
    // Only a request that was closed as paid had a payment written with it.
    expect(requestPaymentIds([payment()], [request('locked'), request('cancelled', { id: 'r2' })]).size).toBe(0);
    expect(requestPaymentIds([payment()], undefined).size).toBe(0);
  });

  it('lists confirmed requests not yet paid, and nothing else', () => {
    expect(openRequests([request('locked'), request('pending', { id: 'r2' }), request('settled', { id: 'r3' })]).map(r => r.id))
      .toEqual(['r1']);
    expect(openRequests(undefined)).toEqual([]);
  });
});
