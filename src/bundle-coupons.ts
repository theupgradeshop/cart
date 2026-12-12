import type { CartItem } from './types';
import type { CartEditedBundlePriceEntry } from './use-cart-edited-bundle-price';

/**
 * Coupon codes and a changed bundle (editable bundles, v1.15.0). The dashboard keeps a changed bundle's lines out of the
 * coupon base: its own discount is already in the price, and a code does not apply to it (`couponsApply: false` in the price
 * answer). A code still works on the other lines of the cart. A cart whose ONLY lines are changed or composed bundles has
 * nothing a code can apply to, and the server refuses the code (`NO_PRODUCTS`).
 *
 * This is advisory UI input, never the authority: checkout validates every code again. It answers from the cart and the
 * price answers the site already holds.
 */
export interface CouponsAfterBundleEdit {
  /** Codes that can still apply to at least one line of the cart. */
  stillFit: string[];
  /** Codes with no line left to apply to: the site drops them and says why (`reason`), instead of letting checkout refuse them. */
  noLongerFit: string[];
  /**
   * Why `noLongerFit` is non-empty, else null. `only_changed_bundles`: every line is a changed bundle (or a composed one) and
   * at least one is a changed bundle a code does not apply to. `only_composed_bundles`: the cart holds only rule-priced
   * composed bundles (no changed bundle), which never took codes: not something the buyer's edit caused, so the site words
   * it as "codes do not apply to bundles" and not as "to a changed bundle".
   */
  reason: 'only_changed_bundles' | 'only_composed_bundles' | null;
  /** True when at least one line of the cart is a changed bundle a code does not apply to: show "codes don't apply to a changed bundle". */
  changedBundleExcluded: boolean;
}

/** True when the price answer says a code does not apply to this edited bundle. An answer not loaded yet is not a "no". */
export function couponsExcludedForEditedBundle(entry: CartEditedBundlePriceEntry): boolean {
  return entry.status === 'priced' && !entry.result.couponsApply;
}

/**
 * Which of the `appliedCodes` still fit once `items` (the cart AFTER the change) is what the buyer will pay for.
 * A line takes a code when it has no `composition` at all, or is an edited bundle whose price answer says `couponsApply`
 * (nothing removed: it is the ordinary bundle line plus extras). A rule-priced composed line (the earlier kind) never does.
 * An edited line whose answer is not loaded or was refused does not decide: it is counted as able to take a code, so a
 * pending answer never drops a code.
 */
export function couponsAfterBundleEdit(input: {
  appliedCodes: string[];
  items: CartItem[];
  editedPriceFor: (slug: string, variantId?: string) => CartEditedBundlePriceEntry;
}): CouponsAfterBundleEdit {
  let changedBundleExcluded = false;
  let couponableLine = false;
  for (const line of input.items) {
    if (!line.composition) {
      couponableLine = true;
      continue;
    }
    if (line.composition.editedBundle) {
      const entry = input.editedPriceFor(line.slug, line.variantId);
      if (couponsExcludedForEditedBundle(entry)) changedBundleExcluded = true;
      else couponableLine = true;
      continue;
    }
    // A rule-priced composed line: outside the coupon base, as it always was.
  }

  const codes = input.appliedCodes;
  if (codes.length === 0 || couponableLine || input.items.length === 0) {
    return { stillFit: [...codes], noLongerFit: [], reason: null, changedBundleExcluded };
  }
  return {
    stillFit: [],
    noLongerFit: [...codes],
    reason: changedBundleExcluded ? 'only_changed_bundles' : 'only_composed_bundles',
    changedBundleExcluded,
  };
}
