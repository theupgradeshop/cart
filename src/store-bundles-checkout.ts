import type { CartItem } from './types';
import type { CartBundlePriceEntry } from './use-cart-bundle-price';
import type { CartEditedBundlePriceEntry, EditedBundleRefusal } from './use-cart-edited-bundle-price';
import type { StoreBundleCheckoutEntry } from './checkout/types';

export type StoreBundlesFragmentRefusal =
  /** A composed line's server price is not loaded (pending, or its last attempt failed): never send a body without the figure. */
  | 'price_not_loaded'
  /** A composed line with a quantity other than 1: a composition is one bundle, copies are not defined. */
  | 'composed_quantity_unsupported'
  /** An edited bundle line whose price route answered with a refusal (see `refusal`): the site shows it, never sends the line. */
  | 'edited_bundle_refused';

export type StoreBundlesCheckoutFragment =
  | {
      ok: true;
      /** The cart lines that are NOT composed: these are the checkout request's `items`. The same array when there is no composed line. */
      items: CartItem[];
      /** One entry per composed line, or undefined when the cart has none (nothing is sent). */
      storeBundles: StoreBundleCheckoutEntry[] | undefined;
    }
  | { ok: false; reason: 'price_not_loaded' | 'composed_quantity_unsupported' }
  | {
      ok: false;
      reason: 'edited_bundle_refused';
      /** The cart line the price route refused. */
      slug: string;
      variantId?: string;
      refusal: EditedBundleRefusal;
    };

/**
 * Splits a cart into the checkout body's `items` and `storeBundles` (v1.11.0). A line carrying a `composition` (an
 * edited store bundle) leaves `items` and becomes `{ items: [{ productSlug, quantity }], expectedTotalMinor }`, where
 * the figure is the server price `useCartBundlePrice`'s `priceFor` returned for that line. The dashboard re-prices the
 * selection itself and refuses the order if its total differs, so this figure is a guard against a changed rule, never
 * a price. A cart with no composed line comes back unchanged.
 *
 * Editable bundles (v1.15.0): a line whose composition has `editedBundle: true` is priced by `useCartEditedBundlePrice`, so
 * pass its `priceFor` as `editedPriceFor`. Its entry is `{ items: <the kept items>, expectedTotalMinor, bundleSlug, extras }`
 * (`extras` only when the buyer added some). A cart with no edited line sends the very same entries as v1.14.0, byte for
 * byte; an edited line with no `editedPriceFor` reads as `price_not_loaded`.
 */
export function toStoreBundlesCheckoutFragment(
  cartItems: CartItem[],
  priceFor: (slug: string, variantId?: string) => CartBundlePriceEntry,
  editedPriceFor?: (slug: string, variantId?: string) => CartEditedBundlePriceEntry
): StoreBundlesCheckoutFragment {
  const composed = cartItems.filter((i) => i.composition);
  if (composed.length === 0) return { ok: true, items: cartItems, storeBundles: undefined };

  const storeBundles: StoreBundleCheckoutEntry[] = [];
  for (const line of composed) {
    if (line.quantity !== 1) return { ok: false, reason: 'composed_quantity_unsupported' };
    const composition = line.composition!;

    if (composition.editedBundle) {
      const entry = editedPriceFor ? editedPriceFor(line.slug, line.variantId) : ({ status: 'not-loaded' } as const);
      if (entry.status === 'refused') {
        return {
          ok: false,
          reason: 'edited_bundle_refused',
          slug: line.slug,
          ...(line.variantId ? { variantId: line.variantId } : {}),
          refusal: entry.refusal,
        };
      }
      if (entry.status !== 'priced') return { ok: false, reason: 'price_not_loaded' };
      // A slug named twice is one extra: the server refuses a selection that lists it twice.
      const extras = Array.from(new Set(composition.extraSlugs ?? []));
      storeBundles.push({
        items: composition.includedItems.map((i) => ({ productSlug: i.slug, quantity: i.quantity })),
        expectedTotalMinor: entry.result.totalMinor,
        bundleSlug: composition.bundleSlug,
        ...(extras.length > 0 ? { extras } : {}),
      });
      continue;
    }

    const priced = priceFor(line.slug, line.variantId);
    if (priced.status !== 'priced') return { ok: false, reason: 'price_not_loaded' };
    storeBundles.push({
      items: composition.includedItems.map((i) => ({ productSlug: i.slug, quantity: i.quantity })),
      expectedTotalMinor: priced.result.totalMinor,
    });
  }
  return { ok: true, items: cartItems.filter((i) => !i.composition), storeBundles };
}
