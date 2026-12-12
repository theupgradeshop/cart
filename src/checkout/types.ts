/**
 * Types of the headless checkout (`@upgradeshop/cart/checkout`).
 *
 * The wire shapes follow the template-checkout contract (customer-websites-6f52, units U1/U2):
 * a v2 mode ("contract": 2) of the two cart doors, and the public order GET. The package
 * carries no visitor words: every error is a stable key the site renders in its own words.
 */

export interface CheckoutTotals {
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  currency: string;
}

/** `display: "redirect"` (optional, only that value): the dashboard asks for a full-page redirect instead of the pay pop-up. */
export type CheckoutNext = { kind: 'none' } | { kind: 'pay'; url: string; display?: 'redirect' };

/** 200 body of both doors in v2 (closed shape). */
export interface CheckoutV2Response {
  orderId: string;
  orderNumber: string;
  totals: CheckoutTotals;
  ownershipToken: string;
  next: CheckoutNext;
  /** Funnel door only: the funnel's next step, for the site's thank-you page. Never a payment return. */
  funnelNextUrl?: string | null;
}

/** Stable keys the site maps to its own words. The package never renders them. */
export type CheckoutErrorKey =
  | 'generic'
  | 'invalid_request'
  | 'order_not_found'
  | 'module_disabled'
  | 'gateway_not_configured'
  | 'unsupported_provider'
  | 'prerequisite_missing'
  | 'cohort_unavailable'
  | 'cohort_dates_unavailable'
  | 'cohort_identity_registered'
  | 'coupon_limit_reached'
  | 'coupon_invalid'
  /** DC13: the new code cannot be combined with the codes already applied (the error also carries `couponCode`, `conflictsWith`, `coupons`). */
  | 'coupon_not_combinable'
  /** DC13: more codes than one order may carry (5). */
  | 'too_many_coupons'
  | 'product_unavailable'
  | 'subscription_unavailable'
  | 'invalid_return_url'
  | 'payment_unavailable'
  | 'upsell_unavailable'
  | 'installments_unavailable'
  /** A physical order without a usable shipping address (dashboard follow-up, not yet emitted). */
  | 'shipping_address_required'
  /** HTTP 409: the composed bundle's price changed between preview and pay (the error carries `totalMinor`, the current total). */
  | 'bundle_price_changed'
  /** A product in the composed bundle selection cannot be sold in a bundle. */
  | 'bundle_item_unsupported'
  /** HTTP 409 (v1.15.0): a `storeBundles` entry with `bundleSlug` removes something from a bundle that can no longer be changed (the error carries `wholeTotalMinor`). Offer the whole bundle or taking it out; never switch silently. */
  | 'bundle_edit_unavailable'
  /** HTTP 400 (v1.15.0): the buyer's change is not one the bundle offers (the error carries `reason` and `ids` only when the dashboard sends them; the cart door's closed body sends neither). */
  | 'bundle_selection_invalid'
  /** HTTP 429 from the door. */
  | 'rate_limited'
  /** The request never got an answer (offline, DNS, CORS). */
  | 'network';

/** One coupon of an applied set, as the dashboard answered it: `discount` is the coupon's own share after the cap. */
export interface AppliedCoupon {
  code: string;
  discount: number;
  /** The owner's "can be combined" setting; a response without the flag reads as false. */
  allowCombining: boolean;
}

export interface CheckoutCustomer {
  email: string;
  firstName: string;
  lastName?: string;
  phone?: string;
  company?: string;
}

/** One visit's marketing touch (UTM attribution, spec decision 1). Every key is optional text; the package validates nothing beyond "plain object". */
export interface Touch {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  gclid?: string;
  fbclid?: string;
  landing_path?: string;
  referrer_host?: string;
  at?: string;
}

/** First and last touch of the buyer, as the site captured them. Either side is null when none was captured. */
export interface Attribution {
  first: Touch | null;
  last: Touch | null;
}

/** One affiliate link the visitor came through: the code from `?ref=<code>` and the ISO time of the arrival. */
export interface AffiliateLink {
  code: string;
  at: string;
}

/** First and last affiliate link of the buyer, as the site captured them. A side with no link is left out. */
export interface AffiliateLinks {
  first?: AffiliateLink;
  last?: AffiliateLink;
}

export interface CartDoorItem {
  productSlug: string;
  quantity: number;
  variantId?: string;
  occurrenceId?: string;
  addonProductIds?: string[];
}

/**
 * One edited-bundle selection of a store bundle rule, sent beside `items` (v1.11.0). The dashboard prices it with the
 * same function as `POST /api/public/store/bundle-rules/price` and refuses the order (`bundle_price_changed`) when its
 * own total differs from `expectedTotalMinor`, the figure the buyer was shown. Never a price the server trusts.
 */
export interface StoreBundleCheckoutEntry {
  items: Array<{ productSlug: string; quantity: number }>;
  /** The total the cart showed for this selection, in minor units (`useCartBundlePrice`'s `totalMinor`). */
  expectedTotalMinor: number;
  /**
   * Editable bundles (v1.15.0): the bundle product's slug. With it, `items` holds the items the buyer KEEPS (each at the quantity
   * the bundle holds) and the server prices the change with the same function as the edited-bundle price route. Absent: the
   * selection is a rule selection, exactly as before.
   */
  bundleSlug?: string;
  /** With `bundleSlug` only: product slugs of the bundle's priced extras the buyer added. Left out when there are none. */
  extras?: string[];
}

/** Fields both doors take. Every site value is a parameter: nothing here has a default. */
interface StartCheckoutShared {
  /** The site's domain, as the dashboard knows it (cart door only on the wire). */
  domain: string;
  /** Dashboard base URL (the site's NEXT_PUBLIC_PLATFORM_URL). Required: this is the money path, nothing is assumed. */
  apiBaseUrl: string;
  /** With several codes this is the FIRST applied code (a pre-DC13 dashboard applies only it). */
  couponCode?: string;
  /** DC13: every applied code, in applied order. Sent ONLY for 2 or more codes (one code keeps today's body); `couponCode` stays the first. */
  couponCodes?: string[];
  shippingAddress?: Record<string, unknown>;
  /**
   * Absolute https URL on the site's own origin. It must name the same page as `thankYouPath`:
   * a paid order lands on `successUrl?orderId=`, a free one on `thankYouPath?orderId=`.
   */
  successUrl: string;
  /** Absolute https URL on the site's own origin: the checkout with the cart intact. */
  cancelUrl: string;
  /** The site's thank-you route (same page as `successUrl`). Used when the order is free (`next.kind === "none"`). */
  thankYouPath: string;
  /** Test seam / custom navigation. Defaults to `window.location.assign`. */
  navigate?: (url: string) => void;
}

export interface StartCartCheckoutInput extends StartCheckoutShared {
  door: 'cart';
  customer: CheckoutCustomer;
  items: CartDoorItem[];
  /**
   * Edited store-bundle selections (v1.11.0), already removed from `items` by `toStoreBundlesCheckoutFragment`. Absent or
   * empty sends nothing, so every cart without one keeps today's body bytes. Needs a dashboard that carries the
   * store-bundle checkout: an older one ignores the field and would charge nothing for those lines.
   */
  storeBundles?: StoreBundleCheckoutEntry[];
  language?: string;
  marketingConsent?: boolean;
  /** Sent only when greater than 1. */
  selectedInstallments?: number;
  /** First/last marketing touch. Cart door only; sent as `attribution` when a plain object, absent otherwise (body bytes unchanged). */
  attribution?: Attribution;
  /**
   * First/last affiliate link (v1.14.0). Cart and funnel doors (the same sanitiser); sent as `affiliate` when at least one link survives the same
   * sanitiser the dashboard runs (`code` `^[A-Za-z0-9_-]{2,40}$` in capitals, `at` strict ISO with a zone, not over 5 minutes
   * ahead), absent otherwise (body bytes unchanged).
   */
  affiliate?: AffiliateLinks;
}

export interface StartFunnelCheckoutInput extends StartCheckoutShared {
  door: 'funnel';
  stepId: string;
  email: string;
  name?: string;
  phone?: string;
  utms?: Record<string, string>;
  /** First/last affiliate link (v1.14.0), same field and sanitiser as the cart door; absent when nothing usable (body bytes unchanged). */
  affiliate?: AffiliateLinks;
  sessionId?: string;
  visitorId?: string;
}

export type StartCheckoutInput = StartCartCheckoutInput | StartFunnelCheckoutInput;

export interface StartCheckoutResult {
  orderId: string;
  orderNumber: string;
  totals: CheckoutTotals;
  next: CheckoutNext;
  funnelNextUrl?: string | null;
}

/** One installment rule: from `minAmount` (inclusive, order total) up to `maxPayments` payments. */
export interface InstallmentRule {
  minAmount: number;
  maxPayments: number;
}

export interface CheckoutCapabilities {
  available: boolean;
  installmentsMax: number;
  /** Amount-based limits; getCheckoutCapabilities always returns it ([] when the store has none). Use `maxInstallmentsFor(total, capabilities)`. */
  installmentRules?: InstallmentRule[];
}

/** GET /api/public/orders/[orderId], the thin shape (no valid ownership token). */
export interface OrderItemThin {
  id: string;
  productId: string | null;
  productName: string;
  productSlug: string | null;
  quantity: number;
  price: number;
  total: number;
  isDigital: boolean;
  productType: string | null;
  fulfillmentStatus: string | null;
}

export interface OrderThin {
  orderId: string;
  orderNumber: string;
  financialStatus: string;
  fulfillmentStatus: string | null;
  subtotal: number;
  total: number;
  currency: string;
  items: OrderItemThin[];
  paidAt: string | null;
  createdAt: string | null;
  /** Stable payment state code from the dashboard while the order is pending (e.g. "confirming", "delayed"); absent or null otherwise. */
  paymentState?: string | null;
  /** The buyer sentence for `paymentState`, translated by the dashboard (plain text). Show it as text, never as HTML. Null when `paymentState` is. */
  paymentMessage?: string | null;
}

/** The full shape (valid ownership token): PII and download links. */
export interface OrderFull extends Omit<OrderThin, 'items'> {
  customerEmail: string | null;
  customerName: string | null;
  customerPhone: string | null;
  items: Array<
    OrderItemThin & {
      downloadUrl: string | null;
      downloadUrls: string[] | null;
      downloadExpiresAt: string | null;
    }
  >;
}

export type ThankYouState =
  /** financialStatus "paid". */
  | 'paid'
  /** financialStatus "failed" or "cancelled". */
  | 'declined'
  /** financialStatus "refunded". */
  | 'refunded'
  /** Polling ended while still pending (cap reached, or a 429): "we have not received your payment yet". */
  | 'not_received'
  /** The order does not exist for this domain. */
  | 'not_found';

export interface ThankYouResult {
  state: ThankYouState;
  order: OrderThin | OrderFull | null;
  /** True when the full shape (ownership token accepted) came back. */
  full: boolean;
  /** Requests made, for the 12-request cap. */
  requests: number;
  /** From the latest response, present only when the dashboard sent a non-null `paymentState` (a pending order that polling gave up on, or a terminal `declined` answer). */
  paymentState?: string;
  /** The dashboard's buyer sentence for `paymentState` (plain text), present only with it and only when non-empty. */
  paymentMessage?: string;
}
