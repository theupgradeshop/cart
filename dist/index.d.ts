import * as react_jsx_runtime from 'react/jsx-runtime';
import { ReactNode } from 'react';

/**
 * A cart line's bundle composition. Optional and additive — absent on every line an
 * account that never touches bundles ever creates, and on every line stored before this
 * field existed (see migrate-storage.ts).
 *
 * `includedItems` carries a quantity per item rather than bare membership: a bundle item's
 * quantity in `product_bundle_items` can be greater than one, so `includedItemSlugs: string[]`
 * cannot represent it.
 */
interface CartItemComposition {
    bundleSlug: string;
    /**
     * The items the line holds. For an edited bundle (`editedBundle: true`) this is the list of items the buyer KEEPS, each at
     * the quantity the bundle holds: exactly what the price route and checkout take as `items`. The removed items are not
     * stored (they are the bundle's items missing from this list), so nothing here can drift from the catalogue.
     */
    includedItems: Array<{
        slug: string;
        quantity: number;
    }>;
    /**
     * Editable bundles (v1.15.0). True when the buyer changed this bundle (took items out and/or added extras): the line is
     * priced by `useCartEditedBundlePrice` through the edited-bundle price route and sent as a `storeBundles` entry with
     * `bundleSlug` and `extras`. Absent on every earlier composition, which keeps its rule-priced path unchanged.
     */
    editedBundle?: true;
    /** Edited bundle only: the product slugs of the bundle's priced extras the buyer added (absent = none). */
    extraSlugs?: string[];
}
/** Stored in localStorage — identity only, no price snapshot */
interface CartItem {
    slug: string;
    quantity: number;
    variantId?: string;
    composition?: CartItemComposition;
}
interface ProductVariant {
    id: string;
    title: string;
    price: number | null;
    salePrice: number | null;
    sku: string;
    stockQuantity: number;
    imageUrl: string;
}
/** Live product data merged with cart quantity — derived from API, never localStorage */
interface CartProduct {
    slug: string;
    name: string;
    price: number;
    salePrice: number | null;
    images: {
        url: string;
        alt: string;
    }[];
    status: 'active' | 'unavailable';
    variants?: ProductVariant[];
    /** The product's type as the public products API returns it (e.g. 'physical', 'digital', 'bundle'); null when absent. */
    product_type?: string | null;
    /** True for a product (a bundle) that contains a physical item; false when the API says false or omits it. */
    contains_physical_product?: boolean;
    quantity: number;
    variantId?: string;
}
/**
 * The cart's single composed-course-bundle line (courses-bundles storefront spec, U3).
 * At most ONE of these exists in a cart at a time -- setting a new one replaces the
 * previous, matching checkout's own contract, which accepts one `composedBundle`
 * (`{ courseIds }`) per order. Kept OUT of the `items` array on purpose: `items` holds
 * only ordinary product lines (`{ slug, quantity, ... }`), and every existing consumer of
 * `items` (use-cart-products, use-cart-prerequisites, use-cart-suggestions, the reducer's
 * slug/variantId keying) assumes exactly that shape -- folding a differently-shaped line
 * into the same array would silently break each of them for a slug-less entry. This is
 * "a sibling type", per the spec's own phrasing, not an extension of `CartItem`.
 */
interface ComposedCourseBundleCartItem {
    kind: 'composed-course-bundle';
    ruleId: string;
    courseIds: string[];
    title: string;
}
interface CartContextValue {
    items: CartItem[];
    composedBundle: ComposedCourseBundleCartItem | null;
    isOpen: boolean;
    itemCount: number;
    addItem: (slug: string, quantity?: number, variantId?: string) => void;
    removeItem: (slug: string, variantId?: string) => void;
    updateQuantity: (slug: string, quantity: number, variantId?: string) => void;
    clearCart: () => void;
    /** Replaces any existing composed-bundle line -- a cart holds at most one. */
    setComposedBundle: (bundle: ComposedCourseBundleCartItem) => void;
    clearComposedBundle: () => void;
    /**
     * Slugs of required products ("Requires") the buyer took out of the cart. `useCartPrerequisites` never adds them again.
     * Stored with the cart, so it survives a reload; `[]` for a cart that never declined one.
     */
    declinedRequirements: string[];
    /**
     * Records a required product as declined (the hook does this by itself when the buyer removes one, and the cart does it
     * on its own when the buyer removes a product that was auto-added as a requirement). `requiredBy` is the slug of the
     * product whose rule asked for it: the entry lapses once no such product is left in the cart.
     */
    declineRequirement: (slug: string, requiredBy?: string) => void;
    /**
     * Adds a required product on behalf of a soft "Requires" rule (what `useCartPrerequisites` calls): quantity 1, never more
     * (a line already in the cart is left alone), remembered WITH the cart as auto-added so that removing it later is a decline
     * even when no hook is mounted. `requiredBy` names the product(s) whose rule asked for it.
     */
    addRequiredItem: (slug: string, requiredBy: string | string[]) => void;
    /** Takes a slug off the declined list, so it can be offered and added again. Adding the product with `addItem` does this too. */
    allowRequirement: (slug: string) => void;
    /**
     * Sets (or, with `undefined`, clears) the composition of one cart line. A line that does not exist yet is added with quantity 1;
     * an existing line keeps its quantity (a composed line is sold one at a time: checkout helpers refuse another quantity).
     */
    setItemComposition: (slug: string, composition: CartItemComposition | undefined, variantId?: string) => void;
    openCart: () => void;
    closeCart: () => void;
    toggleCart: () => void;
}
interface CartSuggestionProduct {
    id: string;
    slug: string;
    name: string;
    price: number;
    salePrice: number | null;
    image: string | null;
}
type CartSuggestionType = 'bundle_upgrade' | 'upsell' | 'cross_sell' | 'fallback';
interface CartSuggestion {
    type: CartSuggestionType;
    product: CartSuggestionProduct;
    sourceProductSlug?: string;
    bundleItemSlugs?: string[];
    savingsAmount?: number;
    savingsPercent?: number;
}
interface CartSuggestionsResponse {
    style: string;
    suggestions: CartSuggestion[];
}

interface CartProviderProps {
    children: ReactNode;
    storageKey: string;
    /**
     * Dashboard API base URL.
     * Defaults to 'https://app.upgradeshop.ai'.
     * Pass process.env.NEXT_PUBLIC_PLATFORM_URL so staging hits staging API.
     */
    apiBaseUrl?: string;
}
declare function CartProvider({ children, storageKey, apiBaseUrl, }: CartProviderProps): react_jsx_runtime.JSX.Element;
declare function useCart(): CartContextValue;

declare function useCartProducts(domain: string): {
    products: CartProduct[];
    isLoading: boolean;
    error: Error | null;
};

declare function useCartSuggestions(domain: string): {
    suggestions: CartSuggestion[];
    suggestionsStyle: string;
    isLoading: boolean;
    error: Error | null;
    applySuggestion: (s: CartSuggestion) => void;
};

interface PrerequisiteProduct {
    id: string;
    name: string;
    slug: string;
    price: number;
    images: unknown;
}
interface MissingPrerequisite {
    product: PrerequisiteProduct;
    prerequisite: PrerequisiteProduct;
}
/**
 * A required product the cart does not hold ("Requires", v1.15.0): a soft rule the owner set, never a hard gate. The
 * dashboard answers `mayAlreadyOwn: true` when the site did not prove who the buyer is and the rule is "skip if already
 * owned": the buyer is told "you may already have this; remove it if so".
 */
interface RequiresMissingPrerequisite extends MissingPrerequisite {
    mayAlreadyOwn: boolean;
}
/** A bundle the buyer changed, as the prerequisites route takes it: `bundles: [{ slug, itemSlugs, extraSlugs }]`. */
interface PrerequisiteBundleInput {
    slug: string;
    itemSlugs: string[];
    extraSlugs: string[];
}
interface UseCartPrerequisitesOptions {
    /**
     * The buyer's contact id, for a site that proves the buyer SERVER-SIDE. The dashboard honours a `contactId` only on a
     * request that carries the site's service key (`x-service-key`); without the key it ignores the field. The key never
     * reaches the browser, so only a server route of the site may send it: point `endpoint` at that route. The hook sends
     * `contactId` ONLY when `endpoint` is set (to the dashboard directly it would be ignored at best). The site route must take
     * the contact id from its OWN session and OVERWRITE whatever the body says, never forward the browser's value: a body
     * contactId passed through with the key lets any visitor ask "does contact X own product Y".
     */
    contactId?: string;
    /** Where to POST instead of `${apiBaseUrl}/api/public/cart/prerequisites`: the site's own server route (see `contactId`). */
    endpoint?: string;
}
/**
 * The POST body of the prerequisites route. A cart with no changed bundle and no contact id produces exactly
 * `{ domain, productSlugs }` (plus `buyerEmail` when given), the body this hook has always sent. `productSlugs` is left
 * out when empty: the route accepts a request that holds only `bundles`.
 */
declare function buildPrerequisitesBody(input: {
    domain: string;
    productSlugs: string[];
    bundles?: PrerequisiteBundleInput[];
    buyerEmail?: string;
    contactId?: string;
}): Record<string, unknown>;
declare function useCartPrerequisites(domain: string, buyerEmail?: string, options?: UseCartPrerequisitesOptions): {
    missing: MissingPrerequisite[];
    autoAdded: MissingPrerequisite[];
    dependencies: MissingPrerequisite[];
    dependentsOf: (slug: string) => PrerequisiteProduct[];
    /** "Requires" (v1.15.0): required products the cart does not hold, minus the ones the buyer declined. */
    requiresMissing: RequiresMissingPrerequisite[];
    /** The subset of `requiresMissing` this mounted instance added to the cart (empty again on every fresh mount). */
    requiresAutoAdded: RequiresMissingPrerequisite[];
    /** Required products the cart already holds: the "why is this here" line, recomputed by the server on every mount. */
    requiresDependencies: MissingPrerequisite[];
    isLoading: boolean;
    error: Error | null;
};

/** Shape of a successful `POST /api/public/store/bundle-rules/price` response. */
interface CartBundlePriceResult {
    totalMinor: number;
    discountMinor: number;
    appliedRuleId: string | null;
    appliedRuleName: string | null;
    basis: unknown;
    suppressionReason: string | null;
}
type CartBundlePriceEntry = {
    status: 'not-composed';
} | {
    status: 'not-loaded';
} | {
    status: 'priced';
    result: CartBundlePriceResult;
};
/**
 * Fetches a server-computed price for every cart line carrying a `composition` (an edited
 * bundle line — see `CartItemComposition` in `src/types.ts`), from
 * `POST /api/public/store/bundle-rules/price`.
 *
 * A cart with no composed line issues NO request at all — this is deliberate, not an
 * optimization: an account that never touches bundles must not acquire a network call on
 * every cart render. Read-only: never calls `addItem` or `removeItem`.
 *
 * `priceFor(slug, variantId?)` looks up a line's price by its cart identity (the same
 * `slug`+`variantId` key `cart-reducer.ts` uses):
 * - `{ status: 'not-composed' }` — the line has no `composition`, or doesn't exist, or its composition is an edited
 *   bundle (`editedBundle: true`; price those with `useCartEditedBundlePrice`).
 * - `{ status: 'not-loaded' }` — the request hasn't resolved yet (or the
 *   last attempt failed — fail-open, so a failure looks the same as "still pending" and never
 *   renders a stale or partial figure).
 * - `{ status: 'priced', result }` — a server-computed price is available.
 */
declare function useCartBundlePrice(domain: string): {
    priceFor: (slug: string, variantId?: string) => CartBundlePriceEntry;
    isLoading: boolean;
    error: Error | null;
};

/** One line of an edited bundle's price answer (the split the checkout charges). */
interface EditedBundlePriceLine {
    productSlug: string;
    productId: string;
    role: 'bundle' | 'item' | 'extra';
    quantity: number;
    effectiveUnitMinor: number;
    unitChargedMinor: number;
    chargedTotalMinor: number;
}
/** A successful answer of `POST /api/public/store/bundle-rules/price` with `bundleSlug`. */
interface EditedBundlePriceResult {
    /** `whole`: nothing was removed (the ordinary bundle line plus the extras; coupons apply). `edited`: the kept items as lines of their own. */
    kind: 'whole' | 'edited';
    /** What checkout charges for this selection before any coupon, in minor units. This is the figure `expectedTotalMinor` carries. */
    totalMinor: number;
    /** The whole bundle with the chosen extras, in minor units: what the buyer pays without the change. */
    wholeTotalMinor: number;
    /** False for `kind: 'edited'`: a coupon code does not apply to the changed bundle. Read it before the buyer confirms a removal. */
    couponsApply: boolean;
    removedProductIds: string[];
    lines: EditedBundlePriceLine[];
}
/**
 * The price route refused the selection. Never a silent switch to the whole bundle: the site shows the refusal.
 * - `bundle_selection_invalid`: the selection is not one the bundle offers (`reason` is the server's code, e.g. `item_not_removable`,
 *   `extras_over_max`; `ids` names the products where the server does).
 * - `bundle_edit_unavailable`: the bundle can no longer be changed; `wholeTotalMinor` is what the whole bundle with the extras costs.
 *   Offer the whole bundle or taking it out.
 * - `product_unavailable`: the bundle, or an item the buyer keeps, is not sold (`items` lists the slugs).
 * - `unavailable`: any other refusal in the 4xx range (a 400 without a known code such as `amount_too_large`, 401/403, 404,
 *   429, the selling-module gate). `status` is the HTTP status, `code` the server's code when it sent one. The selection
 *   cannot be priced right now: show that the bundle cannot be bought as chosen (never a spinner), and never fall back to the
 *   whole bundle. A 5xx or a network failure is NOT this: it stays `not-loaded` (fail open) and is asked again.
 */
type EditedBundleRefusal = {
    code: 'bundle_selection_invalid';
    reason: string;
    ids?: string[];
} | {
    code: 'bundle_edit_unavailable';
    wholeTotalMinor: number;
} | {
    code: 'product_unavailable';
    items: string[];
} | {
    code: 'unavailable';
    status: number;
    serverCode?: string;
};
type EditedBundleOutcome = {
    status: 'priced';
    result: EditedBundlePriceResult;
} | {
    status: 'refused';
    refusal: EditedBundleRefusal;
};
type CartEditedBundlePriceEntry = 
/** The line is not an edited bundle (no `composition.editedBundle`), or does not exist. */
{
    status: 'not-edited';
}
/** Not answered yet, or the last attempt failed (fail open: never a partial figure). */
 | {
    status: 'not-loaded';
} | EditedBundleOutcome;
interface QuoteEditedBundleInput {
    apiBaseUrl: string;
    domain: string;
    bundleSlug: string;
    /** The items the buyer KEEPS, each at the quantity the bundle holds. At least one. */
    items: Array<{
        slug: string;
        quantity: number;
    }>;
    extraSlugs?: string[];
}
/**
 * Prices ONE edited bundle through `POST /api/public/store/bundle-rules/price` with `bundleSlug` (the very function checkout
 * calls for the same `storeBundles` entry). Resolves to a price or to a typed refusal; REJECTS on a network failure, an
 * unrecognised non-ok answer or a malformed body, so a caller can fail open the way the cart hooks do.
 *
 * This is also what a site calls BEFORE the buyer confirms a removal (nothing is in the cart yet): the answer says what
 * the total becomes (`totalMinor` against `wholeTotalMinor`) and whether coupon codes still apply (`couponsApply`).
 */
declare function quoteEditedBundle(input: QuoteEditedBundleInput): Promise<EditedBundleOutcome>;
/**
 * Prices every cart line whose `composition.editedBundle` is true, from the edited-bundle price route. The sibling of
 * `useCartBundlePrice` (which skips these lines): a cart with no edited line issues NO request, and nothing here ever calls
 * `addItem` or `removeItem`.
 *
 * `priceFor(slug, variantId?)` returns:
 * - `{ status: 'not-edited' }`: the line has no edited composition, or does not exist.
 * - `{ status: 'not-loaded' }`: pending, or the last attempt failed (fail open, like the other cart hooks). A line with no kept
 *   item sends no request and stays here: the site removes such a line.
 * - `{ status: 'priced', result }`: `result.totalMinor` is the figure checkout wants as `expectedTotalMinor`; `result.couponsApply`
 *   is false when a removal made the bundle ineligible for coupon codes.
 * - `{ status: 'refused', refusal }`: the server will not sell this selection (see `EditedBundleRefusal`). Show it; never fall
 *   back to the whole bundle silently.
 *
 * After `bundle_price_changed` at checkout, call `refresh(slug, variantId?)`: the figure does not change by itself.
 */
declare function useCartEditedBundlePrice(domain: string): {
    priceFor: (slug: string, variantId?: string) => CartEditedBundlePriceEntry;
    /**
     * Asks the server again for one line's price, bypassing the 60 s cache; until the answer lands `priceFor` reads
     * `not-loaded` for that line (so a stale `expectedTotalMinor` is never sent). Call it after checkout answered
     * `bundle_price_changed`: without it the cart keeps the old figure and every retry is refused again.
     */
    refresh: (slug: string, variantId?: string) => void;
    isLoading: boolean;
    error: Error | null;
};

/**
 * Coupon codes and a changed bundle (editable bundles, v1.15.0). The dashboard keeps a changed bundle's lines out of the
 * coupon base: its own discount is already in the price, and a code does not apply to it (`couponsApply: false` in the price
 * answer). A code still works on the other lines of the cart. A cart whose ONLY lines are changed or composed bundles has
 * nothing a code can apply to, and the server refuses the code (`NO_PRODUCTS`).
 *
 * This is advisory UI input, never the authority: checkout validates every code again. It answers from the cart and the
 * price answers the site already holds.
 */
interface CouponsAfterBundleEdit {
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
declare function couponsExcludedForEditedBundle(entry: CartEditedBundlePriceEntry): boolean;
/**
 * Which of the `appliedCodes` still fit once `items` (the cart AFTER the change) is what the buyer will pay for.
 * A line takes a code when it has no `composition` at all, or is an edited bundle whose price answer says `couponsApply`
 * (nothing removed: it is the ordinary bundle line plus extras). A rule-priced composed line (the earlier kind) never does.
 * An edited line whose answer is not loaded or was refused does not decide: it is counted as able to take a code, so a
 * pending answer never drops a code.
 */
declare function couponsAfterBundleEdit(input: {
    appliedCodes: string[];
    items: CartItem[];
    editedPriceFor: (slug: string, variantId?: string) => CartEditedBundlePriceEntry;
}): CouponsAfterBundleEdit;

/**
 * Turns the cart's composed-course-bundle line (if any) into the checkout body fragment
 * the dashboard's checkout route expects — `{ composedBundle: { courseIds } }`. Returns
 * `undefined` when there is no such line, so a caller can spread the result straight into
 * its checkout request body (`{ ...otherFields, ...toComposedBundleCheckoutFragment(bundle) }`)
 * without an `if` at the call site.
 */
declare function toComposedBundleCheckoutFragment(composedBundle: ComposedCourseBundleCartItem | null | undefined): {
    composedBundle: {
        courseIds: string[];
    };
} | undefined;

/**
 * One edited-bundle selection of a store bundle rule, sent beside `items` (v1.11.0). The dashboard prices it with the
 * same function as `POST /api/public/store/bundle-rules/price` and refuses the order (`bundle_price_changed`) when its
 * own total differs from `expectedTotalMinor`, the figure the buyer was shown. Never a price the server trusts.
 */
interface StoreBundleCheckoutEntry {
    items: Array<{
        productSlug: string;
        quantity: number;
    }>;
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

type StoreBundlesFragmentRefusal = 
/** A composed line's server price is not loaded (pending, or its last attempt failed): never send a body without the figure. */
'price_not_loaded'
/** A composed line with a quantity other than 1: a composition is one bundle, copies are not defined. */
 | 'composed_quantity_unsupported'
/** An edited bundle line whose price route answered with a refusal (see `refusal`): the site shows it, never sends the line. */
 | 'edited_bundle_refused';
type StoreBundlesCheckoutFragment = {
    ok: true;
    /** The cart lines that are NOT composed: these are the checkout request's `items`. The same array when there is no composed line. */
    items: CartItem[];
    /** One entry per composed line, or undefined when the cart has none (nothing is sent). */
    storeBundles: StoreBundleCheckoutEntry[] | undefined;
} | {
    ok: false;
    reason: 'price_not_loaded' | 'composed_quantity_unsupported';
} | {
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
declare function toStoreBundlesCheckoutFragment(cartItems: CartItem[], priceFor: (slug: string, variantId?: string) => CartBundlePriceEntry, editedPriceFor?: (slug: string, variantId?: string) => CartEditedBundlePriceEntry): StoreBundlesCheckoutFragment;

/**
 * Pure, framework-free bundle pricing engine for course bundles (D3,
 * `2026-09-27-course-bundles-storefront-and-pe-block.md`, Unit U3).
 *
 * Mirrors the dashboard's server pricing EXACTLY:
 *  - `src/lib/store/bundle-rule-evaluator.ts` (`evaluateBundleRules`) — rule
 *    selection, per-scheme math, rounding, ties.
 *  - `src/lib/courses/bundle-discount-guard.ts` (`guardNonPositiveDiscount`)
 *    — suppression of a non-positive discount or a negative total to full
 *    price, applied ONLY to the winning candidate, never per-rule.
 *  - D1 (2026-09-27): `fixed_price_per_tier` is EXACT-COUNT — a tier applies
 *    only when the selection size equals its `count` exactly. Any other
 *    size inside [min, max] is a "gap": no candidate from that rule.
 *
 * All money is in MINOR units throughout. No React, no fetch, no storage.
 *
 * The storefront UI-facing shape (`Quote`, `Nudge`, `FixedQuote`) follows
 * the generic design reference's pricing functions
 * (`design_handoff_bundle_builder/BundleBuilder.jsx`: `BB_quoteOne`,
 * `BB_quote`, `BB_next`, `BB_fixedQuote`) field-for-field, ported directly
 * per that README ("Port this logic directly — it encodes confirmed
 * pricing rules"). One deliberate refinement over the prototype: the
 * prototype applies its "pay >= full -> show full price" fallback PER
 * OFFER, before comparing against alternates; this engine instead computes
 * the RAW candidate (allowing a non-positive discount or a negative total)
 * for the primary offer and every eligible alternate, picks the cheapest
 * raw total (ties -> lowest id, matching the evaluator's own tie rule),
 * and applies the guard's suppression ONCE, to that single winner — the
 * same order of operations as the real server. In every case the fixture
 * can construct with a positive, sane discount the two produce an
 * identical externally-visible result (a non-positive-discount rule's raw
 * total is never lower than full price, so it can never spuriously win
 * over a real alternate); they diverge only for a misconfigured rule whose
 * percentOff exceeds 100 and drives the total negative, which is exactly
 * the case the guard exists to catch, so following the guard's real
 * predicate rather than the prototype's incidental shortcut is the
 * correct — and D3-mandated — choice.
 *
 * The primary offer anchors the block: like the prototype, when the
 * PRIMARY offer's own candidate is invalid (below min, above max, not
 * eligible, or — fixed_price_per_tier only — a "gap") alternates are never
 * consulted at all, even if one of them would price the same selection.
 * This is the storefront UX decision the design reference encodes (the
 * block is about completing THIS bundle), not a server pricing rule.
 */
interface CountTier {
    count: number;
    percentOff: number;
}
interface FixedPriceTier {
    count: number;
    fixedPriceMinor: number;
}
/**
 * A ready-made pick on a rule offer (D8, presets Round 2). See `bundle-presets.ts`
 * for the derived state / actions built on this shape.
 */
interface OfferPreset {
    id: string;
    name: string;
    ids: string[];
    swap: boolean;
}
interface RuleOfferBase {
    kind: 'rule';
    id: string;
    name: string;
    title: string;
    description: string | null;
    eligible: string[];
    min: number;
    max: number;
    /** Ready-made picks (D8, presets Round 2 R2/R3) — only on rule offers, only valid ones. */
    presets?: OfferPreset[];
}
type RuleOffer = (RuleOfferBase & {
    scheme: 'tiered_by_count';
    tiers: CountTier[];
}) | (RuleOfferBase & {
    scheme: 'flat_percentage';
    percentOff: number;
}) | (RuleOfferBase & {
    scheme: 'fixed_price_per_tier';
    tiers: FixedPriceTier[];
}) | (RuleOfferBase & {
    scheme: 'per_course_contribution';
    coursePricesMinor: Record<string, number | null | undefined>;
});
interface FixedOffer {
    kind: 'fixed';
    id: string;
    name: string;
    title: string;
    description: string | null;
    ids: string[];
    priceMinor: number;
    productSlug: string;
}
type BundleOffer = RuleOffer | FixedOffer;
interface CourseDetail {
    id: string;
    title: string;
    slug: string;
    imageUrl: string | null;
    listPriceMinor: number;
    productSlug: string | null;
}
type CoursesById = Record<string, CourseDetail>;
interface MatchedTierBasis {
    scheme: 'tiered_by_count' | 'fixed_price_per_tier';
    tier: CountTier | FixedPriceTier | null;
}
interface FlatPercentageBasis {
    scheme: 'flat_percentage';
    percentOff: number;
}
interface PerItemBasis {
    scheme: 'per_course_contribution';
    perItemMinor: Record<string, number>;
}
type EvaluationBasis = MatchedTierBasis | FlatPercentageBasis | PerItemBasis;
interface Gap {
    lo: FixedPriceTier | null;
    hi: FixedPriceTier | null;
}
interface Quote {
    count: number;
    own: string[];
    picked: string[];
    fullMinor: number;
    payMinor: number;
    offMinor: number;
    pct: number;
    valid: boolean;
    short: number;
    atMax: boolean;
    noSaving: boolean;
    basis: EvaluationBasis | null;
    /** Set only when a rule other than the primary offer produced the winning price. */
    wonOfferId: string | null;
    /** Set only for `fixed_price_per_tier` when the size is in range but matches no exact tier. */
    gap: Gap | null;
}
/**
 * Quote for exactly one offer against a selection — mirrors `BB_quoteOne`.
 * Used both standalone (to detect a `fixed_price_per_tier` gap on the
 * primary offer) and as the anchor for `quote()`'s cross-offer comparison.
 */
declare function quoteOne(offer: RuleOffer, sel: string[], owned: string[], coursesById: CoursesById): Quote;
/**
 * Quote for the primary offer, then checks `alts` and swaps in whichever
 * live rule (primary or alt) prices the same selection cheapest — mirrors
 * `BB_quote`. When the primary offer's own quote is invalid (below min,
 * above max, or a fixed-scheme gap) alternates are never consulted.
 */
declare function quote(offer: RuleOffer, alts: RuleOffer[], sel: string[], owned: string[], coursesById: CoursesById): Quote;
type Nudge = {
    kind: 'tier';
    add: number;
    to: number;
    n: number;
    mMinor: number | null;
} | {
    kind: 'set';
    add: number;
    n: number;
    priceMinor: number;
};
declare function next(offer: RuleOffer, alts: RuleOffer[], q: Quote, sel: string[], owned: string[], coursesById: CoursesById): Nudge | null;
interface FixedQuote {
    fixed: true;
    count: number;
    picked: string[];
    fullMinor: number;
    payMinor: number;
    offMinor: number;
    pct: number;
    valid: true;
    noSaving: boolean;
}
declare function fixedQuote(offer: FixedOffer, coursesById: CoursesById): FixedQuote;

type BundleOfferStatus = 'live' | 'draft' | 'gone';
/**
 * The site route's response shape (contract:
 * `2026-09-27-course-bundles-storefront-and-pe-block.md` "Camoflash server
 * route"): the U2 dashboard read, PLUS `owned` — course ids the logged-in
 * shopper already owns, added server-side from the session's `contactId`,
 * never client-supplied.
 */
interface BundleOfferResponse {
    status: BundleOfferStatus;
    currency: string;
    offer: BundleOffer | null;
    courses: CourseDetail[];
    alts: RuleOffer[];
    owned: string[];
    /**
     * Ready-made picks for a rule offer (D8, R2 contract) — the R2 route nests these
     * under `offer.presets`; this mirrors the same list at the response's top level so
     * a consumer never has to narrow `offer` to `RuleOffer` just to read them. Always
     * `undefined`/absent for a fixed offer or when the offer has no presets.
     */
    presets?: OfferPreset[];
}
interface UseBundleOfferResult {
    status: 'loading' | 'error' | 'live' | 'draft' | 'gone';
    currency: string | null;
    offer: BundleOffer | null;
    courses: CoursesById;
    alts: RuleOffer[];
    owned: string[];
    sel: string[];
    setSel: (next: string[]) => void;
    toggle: (id: string) => void;
    /** Non-null only for a `rule` offer (a `fixed` offer has no picking — see `fixedQuote`). */
    quote: Quote | null;
    next: Nudge | null;
    loading: boolean;
    error: Error | null;
    /** Ready-made picks for the current rule offer (D8) — `[]` for a fixed offer or none. */
    presets: OfferPreset[];
    /** The active preset's id, or `null` when building your own. Resets when `url` changes. */
    preset: string | null;
    /** Controlled setter for `preset` — the README's raw `onPreset`. */
    setPreset: (id: string | null) => void;
    /** "Take preset" (README Actions): selects the preset and seeds `sel` per its `swap` flag. */
    takePreset: (id: string) => void;
    /** "Build your own" (README Actions): clears the active preset, keeping an edited (`mine`) selection. */
    buildOwn: () => void;
    /** "Undo changes" (README Actions): resets `sel` back to the active preset's own selection. Only meaningful when the current selection is `mine` (a no-op otherwise). */
    undoChanges: () => void;
}
/**
 * Fetches a single bundle offer from the site's own route (`url`, e.g.
 * `/api/bundles/rule/<id>` or `/api/bundles/fixed/<id>`) and holds the
 * shopper's current selection (`sel`), resetting it whenever `url` changes
 * (a different bundle starts from an empty selection, never carries over
 * the previous bundle's picks).
 *
 * No UI. `setSel`/`toggle` respect `owned` (never toggle-able) and the
 * offer's `max` (a full selection ignores further adds, same guard the
 * storefront design encodes — `BundleBuilder.jsx`'s `toggle`).
 */
declare function useBundleOffer(url: string): UseBundleOfferResult;

/**
 * Bundle builder presets (D8/D10, `2026-09-27-course-bundles-storefront-and-pe-block.md`
 * Round 2, Unit R3). Pure helpers mirroring the presets design reference exactly
 * (`cowork/design-references/design_handoff_bundle_builder_presets/README.md`,
 * "Derived state" / "Actions", and `BundleBuilder.jsx`'s `BB_same`,
 * `BundleBuilderBlock`'s `act`/`locked`/`pSel`/`mine`/`take`/`buildOwn`).
 *
 * A preset carries NO price of its own (D10, the presets README: "Presets have no
 * price field") — its price is always `quote()`/`quoteOne()` against the resolved
 * owned set, never a new price path.
 */

/** Set equality by membership, order-independent — mirrors `BB_same`. */
declare function sameSet(a: string[], b: string[]): boolean;
/** A preset's own selection with owned courses removed — mirrors `pSel` (`p.ids minus owned`). */
declare function presetSelection(preset: OfferPreset, owned: string[]): string[];
/**
 * The owned set to price a preset against (README "owned'"): a NON-swappable preset
 * prices against `owned ∩ preset.ids` (a set is a set); a swappable preset prices
 * against the full `owned` list, exactly like manual picking.
 */
declare function presetOwned(preset: OfferPreset, owned: string[]): string[];
interface PresetDerivedState {
    /** The active preset object, or `null` when building your own. */
    act: OfferPreset | null;
    /** A non-swappable preset is active — tray/toggles hidden, only its own courses shown. */
    locked: boolean;
    /** The active preset's selection with owned removed (`[]` when no preset is active). */
    pSel: string[];
    /** A swappable preset was taken, then the shopper edited away from its exact set. */
    mine: boolean;
}
/**
 * Derived state for the active preset against the current selection — mirrors the
 * README's "Derived state" block field-for-field (`act`, `locked`, `pSel`, `mine`).
 * `mine` is derived, never stored: editing back to exactly the preset's set makes it
 * read as the preset again.
 */
declare function derivePresetState(params: {
    presets: OfferPreset[];
    preset: string | null;
    sel: string[];
    owned: string[];
}): PresetDerivedState;
/**
 * Price for a preset card/CTA — always `quote()` against the resolved owned set
 * (README: "Price is always `BB_quote(offer, alts, preset.ids, owned', courses)` —
 * identical to picking by hand"). Never a new price path.
 */
declare function quotePreset(offer: RuleOffer, alts: RuleOffer[], preset: OfferPreset, owned: string[], courses: CoursesById): Quote;
/**
 * The course ids to send to checkout (D10): a locked (non-swappable) preset sends
 * its full `preset.ids` (owned courses included — the server prices owned via the
 * session contact via `composed-bundle.ts`'s checkout fragment); otherwise the same
 * combination the design's own CTA uses today — the picked (non-owned) selection
 * plus whichever owned courses are actually eligible on this offer (`filled =
 * [...q.own, ...q.picked]` in `BundleBuilder.jsx`). `quote` is the `Quote` already
 * computed for the current offer/alts/sel/owned (via `quote()` in `bundle-engine.ts`)
 * — its `own`/`picked` fields are THE one rule for how owned ids get included, so
 * this reuses them rather than re-deriving eligibility a second time.
 */
declare function resolveCheckoutSelection(params: {
    presets: OfferPreset[];
    preset: string | null;
    sel: string[];
    owned: string[];
    quote: Quote;
}): string[];

export { type FixedQuote as BundleFixedQuote, type Nudge as BundleNudge, type BundleOffer, type BundleOfferResponse, type BundleOfferStatus, type Quote as BundleQuote, type CartBundlePriceEntry, type CartBundlePriceResult, type CartContextValue, type CartEditedBundlePriceEntry, type CartItem, type CartItemComposition, type CartProduct, CartProvider, type CartSuggestion, type CartSuggestionProduct, type CartSuggestionType, type CartSuggestionsResponse, type ComposedCourseBundleCartItem, type CountTier, type CouponsAfterBundleEdit, type CourseDetail, type CoursesById, type EditedBundleOutcome, type EditedBundlePriceLine, type EditedBundlePriceResult, type EditedBundleRefusal, type EvaluationBasis, type FixedOffer, type FixedPriceTier, type FlatPercentageBasis, type Gap, type MatchedTierBasis, type MissingPrerequisite, type OfferPreset, type PerItemBasis, type PrerequisiteBundleInput, type PrerequisiteProduct, type PresetDerivedState, type ProductVariant, type QuoteEditedBundleInput, type RequiresMissingPrerequisite, type RuleOffer, type StoreBundleCheckoutEntry, type StoreBundlesCheckoutFragment, type StoreBundlesFragmentRefusal, type UseBundleOfferResult, type UseCartPrerequisitesOptions, buildPrerequisitesBody, couponsAfterBundleEdit, couponsExcludedForEditedBundle, derivePresetState, fixedQuote, next, presetOwned, presetSelection, quote, quoteEditedBundle, quoteOne, quotePreset, resolveCheckoutSelection, sameSet, toComposedBundleCheckoutFragment, toStoreBundlesCheckoutFragment, useBundleOffer, useCart, useCartBundlePrice, useCartEditedBundlePrice, useCartPrerequisites, useCartProducts, useCartSuggestions };
