import type { CheckoutErrorKey } from './types';

const KNOWN: ReadonlySet<string> = new Set<CheckoutErrorKey>([
  'generic',
  'invalid_request',
  'order_not_found',
  'module_disabled',
  'gateway_not_configured',
  'unsupported_provider',
  'prerequisite_missing',
  'cohort_unavailable',
  'cohort_dates_unavailable',
  'cohort_identity_registered',
  'coupon_limit_reached',
  'coupon_invalid',
  'coupon_not_combinable',
  'too_many_coupons',
  'product_unavailable',
  'subscription_unavailable',
  'invalid_return_url',
  'payment_unavailable',
  'upsell_unavailable',
  'installments_unavailable',
  'shipping_address_required',
  'bundle_price_changed',
  'bundle_item_unsupported',
  'bundle_edit_unavailable',
  'bundle_selection_invalid',
]);

/** Every key a site must have a sentence for. */
export const CHECKOUT_ERROR_KEYS: readonly CheckoutErrorKey[] = [...(KNOWN as Set<CheckoutErrorKey>), 'rate_limited', 'network'];

/**
 * A failed checkout. `key` is stable and is the only thing the site should branch on.
 * The server's own message text is deliberately not carried: it can name internals,
 * and the visitor's words belong to the site.
 */
const BRAND = Symbol.for('upgradeshop.checkout.error');

/**
 * True for a CheckoutError from ANY entry of this package. The client and server entries each
 * bundle their own copy of the class, so `instanceof` can disagree across them; this does not.
 */
export function isCheckoutError(e: unknown): e is CheckoutError {
  return typeof e === 'object' && e !== null && (e as Record<symbol, unknown>)[BRAND] === true;
}

export interface CheckoutCouponRefusal {
  couponCode?: string;
  conflictsWith?: string[];
  coupons?: Array<{ code: string; discount: number }>;
}

/** Facts of an editable-bundle refusal (v1.15.0). Numbers and codes only, never the server's sentence. */
export interface CheckoutBundleRefusal {
  wholeTotalMinor?: number;
  reason?: string;
  ids?: string[];
}

export class CheckoutError extends Error {
  readonly [BRAND] = true;
  readonly key: CheckoutErrorKey;
  readonly status: number;
  /** `product_unavailable` only: the slugs of the failing products, so the cart can mark the line. */
  readonly items?: string[];

  /** Coupon refusals (`coupon_not_combinable`, `too_many_coupons`, `coupon_invalid`, `coupon_limit_reached`): the code the server refused. */
  readonly couponCode?: string;
  /** Coupon refusals: the applied codes the refused one clashes with. */
  readonly conflictsWith?: string[];
  /** Coupon refusals: the codes the server kept applied (typed before the refused one), with their shares. Never the server's sentence. */
  readonly coupons?: Array<{ code: string; discount: number }>;
  /** `bundle_price_changed` only: the selection's current server total, in minor units, so the site can re-show the price. */
  readonly totalMinor?: number;
  /** `bundle_edit_unavailable` only: what the whole bundle with the chosen extras costs, in minor units. */
  readonly wholeTotalMinor?: number;
  /** `bundle_selection_invalid` only, and only when the dashboard sends it: the server's reason code. */
  readonly reason?: string;
  /** `bundle_selection_invalid` only, and only when the dashboard sends it: the products the reason names. */
  readonly ids?: string[];

  constructor(
    key: CheckoutErrorKey,
    status: number,
    items?: string[],
    coupon?: CheckoutCouponRefusal,
    totalMinor?: number,
    bundle?: CheckoutBundleRefusal
  ) {
    super(key);
    if (items) this.items = items;
    if (coupon?.couponCode !== undefined) this.couponCode = coupon.couponCode;
    if (coupon?.conflictsWith !== undefined) this.conflictsWith = coupon.conflictsWith;
    if (coupon?.coupons !== undefined) this.coupons = coupon.coupons;
    if (totalMinor !== undefined) this.totalMinor = totalMinor;
    if (bundle?.wholeTotalMinor !== undefined) this.wholeTotalMinor = bundle.wholeTotalMinor;
    if (bundle?.reason !== undefined) this.reason = bundle.reason;
    if (bundle?.ids !== undefined) this.ids = bundle.ids;
    this.name = 'CheckoutError';
    this.key = key;
    this.status = status;
  }
}

/** Maps an error body `{ code }` and the HTTP status to a stable key. Unknown codes are `generic`. */
export function checkoutErrorKey(status: number, code: unknown): CheckoutErrorKey {
  if (status === 429) return 'rate_limited';
  if (typeof code === 'string' && KNOWN.has(code)) return code as CheckoutErrorKey;
  return 'generic';
}
