import { isCheckoutError } from './errors';

/**
 * What a site does about a refused editable-bundle checkout (v1.15.0). Read it off the error `startCheckout` threw with
 * `describeBundleRefusal`; every branch is a decision the buyer takes, never something the cart does for them.
 *
 * - `edit_unavailable` (409): the bundle can no longer be changed (the owner changed a price or a parent after the buyer took
 *   an item out). `wholeTotalMinor` is the whole bundle with the chosen extras. The two offers are `buy_whole` (the buyer
 *   accepts that total: the site clears the composition) and `take_out` (the buyer removes the line). Never a silent switch:
 *   the removed item would quietly come back.
 * - `price_changed` (409): the server's total for the selection differs from the one the buyer saw. `totalMinor` is the new
 *   total; show it and let the buyer confirm, then retry with the new figure (`editedPriceFor` re-prices on its own).
 * - `selection_invalid` (400): the selection is not one the bundle offers (the owner changed which items can be removed, or
 *   the extras). The cart door's closed body carries no `reason`, so `reason` / `ids` are usually absent; ask the price route
 *   (`quoteEditedBundle`) for the reason, or take the line out.
 */
export type BundleRefusal =
  | { kind: 'edit_unavailable'; wholeTotalMinor: number; offers: readonly ['buy_whole', 'take_out'] }
  | { kind: 'price_changed'; totalMinor: number }
  | { kind: 'selection_invalid'; reason?: string; ids?: string[] };

const EDIT_UNAVAILABLE_OFFERS = ['buy_whole', 'take_out'] as const;

/** The typed refusal behind a thrown checkout error, or null when it is any other error (or has no usable figure). */
export function describeBundleRefusal(error: unknown): BundleRefusal | null {
  if (!isCheckoutError(error)) return null;
  if (error.key === 'bundle_edit_unavailable') {
    return typeof error.wholeTotalMinor === 'number'
      ? { kind: 'edit_unavailable', wholeTotalMinor: error.wholeTotalMinor, offers: EDIT_UNAVAILABLE_OFFERS }
      : null;
  }
  if (error.key === 'bundle_price_changed') {
    return typeof error.totalMinor === 'number' ? { kind: 'price_changed', totalMinor: error.totalMinor } : null;
  }
  if (error.key === 'bundle_selection_invalid') {
    return {
      kind: 'selection_invalid',
      ...(error.reason !== undefined ? { reason: error.reason } : {}),
      ...(error.ids !== undefined ? { ids: error.ids } : {}),
    };
  }
  return null;
}
