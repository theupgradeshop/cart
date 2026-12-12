import { describe, it, expect } from 'vitest';
import { couponsAfterBundleEdit, couponsExcludedForEditedBundle } from '../src/bundle-coupons';
import type { CartItem } from '../src/types';
import type { CartEditedBundlePriceEntry } from '../src/use-cart-edited-bundle-price';

const result = (couponsApply: boolean) => ({
  kind: couponsApply ? ('whole' as const) : ('edited' as const),
  totalMinor: 100, wholeTotalMinor: 200, couponsApply, removedProductIds: [], lines: [],
});
const priced = (couponsApply: boolean): CartEditedBundlePriceEntry => ({ status: 'priced', result: result(couponsApply) });
const editedLine: CartItem = { slug: 'duo', quantity: 1, composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 1 }], editedBundle: true } };
const ruleLine: CartItem = { slug: 'set', quantity: 1, composition: { bundleSlug: 'set', includedItems: [{ slug: 'a', quantity: 1 }] } };
const plain: CartItem = { slug: 'tee', quantity: 1 };

describe('couponsExcludedForEditedBundle', () => {
  it('is true only for a loaded answer that says couponsApply false', () => {
    expect(couponsExcludedForEditedBundle(priced(false))).toBe(true);
    expect(couponsExcludedForEditedBundle(priced(true))).toBe(false);
    expect(couponsExcludedForEditedBundle({ status: 'not-loaded' })).toBe(false);
    expect(couponsExcludedForEditedBundle({ status: 'not-edited' })).toBe(false);
    expect(couponsExcludedForEditedBundle({ status: 'refused', refusal: { code: 'bundle_edit_unavailable', wholeTotalMinor: 5 } })).toBe(false);
  });
});

describe('couponsAfterBundleEdit', () => {
  it('a changed bundle beside a plain line: codes still fit (they work on the plain line), the exclusion is flagged', () => {
    const r = couponsAfterBundleEdit({ appliedCodes: ['SAVE30'], items: [editedLine, plain], editedPriceFor: () => priced(false) });
    expect(r).toEqual({ stillFit: ['SAVE30'], noLongerFit: [], reason: null, changedBundleExcluded: true });
  });

  it('a cart of changed bundles only: every code no longer fits', () => {
    const r = couponsAfterBundleEdit({ appliedCodes: ['A', 'B'], items: [editedLine], editedPriceFor: () => priced(false) });
    expect(r).toEqual({ stillFit: [], noLongerFit: ['A', 'B'], reason: 'only_changed_bundles', changedBundleExcluded: true });
  });

  it('an edited bundle with nothing removed takes codes (couponsApply true)', () => {
    const r = couponsAfterBundleEdit({ appliedCodes: ['A'], items: [editedLine], editedPriceFor: () => priced(true) });
    expect(r).toEqual({ stillFit: ['A'], noLongerFit: [], reason: null, changedBundleExcluded: false });
  });

  it('a price answer not loaded never drops a code', () => {
    const r = couponsAfterBundleEdit({ appliedCodes: ['A'], items: [editedLine], editedPriceFor: () => ({ status: 'not-loaded' }) });
    expect(r.noLongerFit).toEqual([]);
    expect(r.changedBundleExcluded).toBe(false);
  });

  it('a rule-priced composed line is outside the coupon base, as it always was', () => {
    const r = couponsAfterBundleEdit({ appliedCodes: ['A'], items: [ruleLine], editedPriceFor: () => ({ status: 'not-edited' }) });
    expect(r.noLongerFit).toEqual(['A']);
    // No edit caused this: the reason does not blame a changed bundle.
    expect(r.reason).toBe('only_composed_bundles');
    expect(r.changedBundleExcluded).toBe(false);
  });

  it('no applied codes, or an empty cart, drops nothing', () => {
    expect(couponsAfterBundleEdit({ appliedCodes: [], items: [editedLine], editedPriceFor: () => priced(false) }).noLongerFit).toEqual([]);
    expect(couponsAfterBundleEdit({ appliedCodes: ['A'], items: [], editedPriceFor: () => priced(false) })).toEqual({
      stillFit: ['A'], noLongerFit: [], reason: null, changedBundleExcluded: false,
    });
  });
});
