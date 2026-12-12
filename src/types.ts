/**
 * A cart line's bundle composition. Optional and additive — absent on every line an
 * account that never touches bundles ever creates, and on every line stored before this
 * field existed (see migrate-storage.ts).
 *
 * `includedItems` carries a quantity per item rather than bare membership: a bundle item's
 * quantity in `product_bundle_items` can be greater than one, so `includedItemSlugs: string[]`
 * cannot represent it.
 */
export interface CartItemComposition {
  bundleSlug: string;
  /**
   * The items the line holds. For an edited bundle (`editedBundle: true`) this is the list of items the buyer KEEPS, each at
   * the quantity the bundle holds: exactly what the price route and checkout take as `items`. The removed items are not
   * stored (they are the bundle's items missing from this list), so nothing here can drift from the catalogue.
   */
  includedItems: Array<{ slug: string; quantity: number }>;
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
export interface CartItem {
  slug: string;       // Product slug — must be treated as immutable in the dashboard
  quantity: number;
  variantId?: string; // Required for variant products — see addItem() contract
  composition?: CartItemComposition; // Present only for an edited bundle line — see CartItemComposition
}

export interface ProductVariant {
  id: string;
  title: string;
  price: number | null;
  salePrice: number | null;
  sku: string;
  stockQuantity: number;
  imageUrl: string;
}

/** Live product data merged with cart quantity — derived from API, never localStorage */
export interface CartProduct {
  slug: string;
  name: string;
  price: number;              // Current live price
  salePrice: number | null;
  images: { url: string; alt: string }[];
  status: 'active' | 'unavailable'; // 'unavailable' = deleted/inactive in catalog
  variants?: ProductVariant[];
  /** The product's type as the public products API returns it (e.g. 'physical', 'digital', 'bundle'); null when absent. */
  product_type?: string | null;
  /** True for a product (a bundle) that contains a physical item; false when the API says false or omits it. */
  contains_physical_product?: boolean;
  quantity: number;           // Merged from CartItem
  variantId?: string;         // Merged from CartItem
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
export interface ComposedCourseBundleCartItem {
  kind: 'composed-course-bundle';
  ruleId: string;
  courseIds: string[];
  title: string;
}

export interface CartContextValue {
  items: CartItem[];
  composedBundle: ComposedCourseBundleCartItem | null;
  isOpen: boolean;
  itemCount: number;          // Always available — computed from localStorage, no API call needed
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

export type CartAction =
  | { type: 'ADD_ITEM'; slug: string; quantity: number; variantId?: string }
  | { type: 'REMOVE_ITEM'; slug: string; variantId?: string }
  | { type: 'UPDATE_QUANTITY'; slug: string; quantity: number; variantId?: string }
  | { type: 'CLEAR_CART' }
  | { type: 'SET_COMPOSITION'; slug: string; composition: CartItemComposition | undefined; variantId?: string }
  | { type: 'DECLINE_REQUIREMENT'; slug: string; requiredBy?: string }
  | { type: 'ADD_REQUIRED_ITEM'; slug: string; requiredBy: string[] }
  | { type: 'ALLOW_REQUIREMENT'; slug: string }
  | {
      type: 'LOAD_DECLINED_REQUIREMENTS';
      slugs: string[];
      autoAdded?: string[];
      links?: Record<string, string[]>;
    }
  | { type: 'OPEN_CART' }
  | { type: 'CLOSE_CART' }
  | { type: 'TOGGLE_CART' }
  | { type: 'LOAD_ITEMS'; items: CartItem[] }
  | { type: 'SET_COMPOSED_BUNDLE'; composedBundle: ComposedCourseBundleCartItem }
  | { type: 'CLEAR_COMPOSED_BUNDLE' }
  | { type: 'LOAD_COMPOSED_BUNDLE'; composedBundle: ComposedCourseBundleCartItem | null };

export interface CartState {
  items: CartItem[];
  composedBundle: ComposedCourseBundleCartItem | null;
  /** See `CartContextValue.declinedRequirements`. */
  declinedRequirements: string[];
  /** Slugs a soft "Requires" rule added to the cart and that the buyer has not removed since. Stored with the cart. */
  autoAddedRequirements: string[];
  /** For an auto-added or declined required slug: the slugs of the products whose rule asked for it. Stored with the cart. */
  requirementLinks: Record<string, string[]>;
  isOpen: boolean;
}

/** Internal config passed through CartConfigContext — not part of public API */
export interface CartConfig {
  apiBaseUrl: string;
}

export interface CartSuggestionProduct {
  id: string;
  slug: string;
  name: string;
  price: number;
  salePrice: number | null;
  image: string | null;
}

export type CartSuggestionType = 'bundle_upgrade' | 'upsell' | 'cross_sell' | 'fallback';

export interface CartSuggestion {
  type: CartSuggestionType;
  product: CartSuggestionProduct;
  sourceProductSlug?: string;
  bundleItemSlugs?: string[];
  savingsAmount?: number;
  savingsPercent?: number;
}

export interface CartSuggestionsResponse {
  style: string;
  suggestions: CartSuggestion[];
}
