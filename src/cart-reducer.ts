import { CartState, CartAction, CartItem } from './types';

/** Unique key per cart line — same slug+variant = same line */
export function itemKey(slug: string, variantId?: string): string {
  return variantId ? `${slug}::${variantId}` : slug;
}

export const initialCartState: CartState = {
  items: [],
  composedBundle: null,
  declinedRequirements: [],
  autoAddedRequirements: [],
  requirementLinks: {},
  isOpen: false,
};

/** Every product slug the cart holds in any form: lines, the items and extras of a composed or edited bundle, and the bundle itself. */
function presentSlugs(items: CartItem[]): Set<string> {
  const present = new Set<string>();
  for (const item of items) {
    present.add(item.slug);
    const c = item.composition;
    if (!c) continue;
    present.add(c.bundleSlug);
    for (const i of c.includedItems) present.add(i.slug);
    for (const e of c.extraSlugs ?? []) present.add(e);
  }
  return present;
}

function mergeLinks(links: Record<string, string[]>, slug: string, requiredBy: string[]): Record<string, string[]> {
  const known = links[slug] ?? [];
  const merged = Array.from(new Set([...known, ...requiredBy.filter(Boolean)]));
  return merged.length === known.length ? links : { ...links, [slug]: merged };
}

/**
 * The declined list has a lifetime: an entry whose requiring products have all left the cart lapses (the rule no longer asks
 * for the product, so a later add of the requiring product starts fresh), and a cart that became empty forgets everything.
 * An entry with no recorded requiring product (a cart stored before links existed) lasts until the cart is empty.
 */
function pruneRequirements(state: CartState): CartState {
  if (state.items.length === 0) {
    if (state.declinedRequirements.length === 0 && state.autoAddedRequirements.length === 0 && Object.keys(state.requirementLinks).length === 0) return state;
    return { ...state, declinedRequirements: [], autoAddedRequirements: [], requirementLinks: {} };
  }
  const present = presentSlugs(state.items);
  const lapsed = (slug: string) => {
    const by = state.requirementLinks[slug];
    return by !== undefined && by.length > 0 && !by.some(s => present.has(s));
  };
  const declined = state.declinedRequirements.filter(s => !lapsed(s));
  const autoAdded = state.autoAddedRequirements.filter(s => present.has(s));
  const links: Record<string, string[]> = {};
  for (const [slug, by] of Object.entries(state.requirementLinks)) {
    if (declined.includes(slug) || autoAdded.includes(slug)) links[slug] = by;
  }
  if (
    declined.length === state.declinedRequirements.length &&
    autoAdded.length === state.autoAddedRequirements.length &&
    Object.keys(links).length === Object.keys(state.requirementLinks).length
  ) {
    return state;
  }
  return { ...state, declinedRequirements: declined, autoAddedRequirements: autoAdded, requirementLinks: links };
}

/**
 * The buyer took `slug` out. A product a soft rule added on its own is declined by that act, whether or not any hook is
 * mounted: it goes on the declined list and is never added again. Declined only while a product that asked for it is still
 * in the cart; if the requiring product left first (or the cart is now empty) nothing is declined.
 */
function afterRemoval(state: CartState, nextItems: CartItem[], slug: string): CartState {
  let next: CartState = { ...state, items: nextItems };
  if (state.autoAddedRequirements.includes(slug) && !nextItems.some(i => i.slug === slug)) {
    const by = state.requirementLinks[slug];
    const present = presentSlugs(nextItems);
    const requirerStillHere = nextItems.length > 0 && (by === undefined || by.length === 0 || by.some(s => present.has(s)));
    next = {
      ...next,
      autoAddedRequirements: state.autoAddedRequirements.filter(s => s !== slug),
      ...(requirerStillHere && !state.declinedRequirements.includes(slug)
        ? { declinedRequirements: [...state.declinedRequirements, slug] }
        : {}),
    };
  }
  return pruneRequirements(next);
}

export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case 'ADD_ITEM': {
      const key = itemKey(action.slug, action.variantId);
      const existing = state.items.find(i => itemKey(i.slug, i.variantId) === key);
      // A buyer who adds a product they had declined wants it again: it leaves the declined list.
      const wasDeclined = state.declinedRequirements.includes(action.slug);
      const declinedRequirements = wasDeclined
        ? state.declinedRequirements.filter(s => s !== action.slug)
        : state.declinedRequirements;
      const requirementLinks =
        wasDeclined && !state.autoAddedRequirements.includes(action.slug) && action.slug in state.requirementLinks
          ? Object.fromEntries(Object.entries(state.requirementLinks).filter(([k]) => k !== action.slug))
          : state.requirementLinks;
      if (existing) {
        return {
          ...state,
          declinedRequirements,
          requirementLinks,
          items: state.items.map(i =>
            itemKey(i.slug, i.variantId) === key
              ? { ...i, quantity: i.quantity + action.quantity }
              : i
          ),
        };
      }
      return {
        ...state,
        declinedRequirements,
        requirementLinks,
        items: [
          ...state.items,
          { slug: action.slug, quantity: action.quantity, ...(action.variantId ? { variantId: action.variantId } : {}) },
        ],
      };
    }

    case 'REMOVE_ITEM': {
      const key = itemKey(action.slug, action.variantId);
      return afterRemoval(state, state.items.filter(i => itemKey(i.slug, i.variantId) !== key), action.slug);
    }

    case 'UPDATE_QUANTITY': {
      const key = itemKey(action.slug, action.variantId);
      if (action.quantity <= 0) {
        return afterRemoval(state, state.items.filter(i => itemKey(i.slug, i.variantId) !== key), action.slug);
      }
      return {
        ...state,
        items: state.items.map(i =>
          itemKey(i.slug, i.variantId) === key ? { ...i, quantity: action.quantity } : i
        ),
      };
    }

    case 'CLEAR_CART':
      return { ...state, items: [], composedBundle: null, declinedRequirements: [], autoAddedRequirements: [], requirementLinks: {} };

    case 'SET_COMPOSITION': {
      const key = itemKey(action.slug, action.variantId);
      const existing = state.items.find(i => itemKey(i.slug, i.variantId) === key);
      if (existing) {
        // Changing a composition can take the requiring product out of the cart: a lapsed declined entry goes with it.
        return pruneRequirements({
          ...state,
          items: state.items.map(i => {
            if (itemKey(i.slug, i.variantId) !== key) return i;
            const { composition: _old, ...rest } = i;
            return action.composition ? { ...rest, composition: action.composition } : rest;
          }),
        });
      }
      if (!action.composition) return state;
      return {
        ...state,
        items: [
          ...state.items,
          {
            slug: action.slug,
            quantity: 1,
            ...(action.variantId ? { variantId: action.variantId } : {}),
            composition: action.composition,
          },
        ],
      };
    }

    case 'DECLINE_REQUIREMENT': {
      const requirementLinks = action.requiredBy ? mergeLinks(state.requirementLinks, action.slug, [action.requiredBy]) : state.requirementLinks;
      const autoAddedRequirements = state.autoAddedRequirements.includes(action.slug)
        ? state.autoAddedRequirements.filter(s => s !== action.slug)
        : state.autoAddedRequirements;
      if (state.declinedRequirements.includes(action.slug) && requirementLinks === state.requirementLinks && autoAddedRequirements === state.autoAddedRequirements) {
        return state;
      }
      return {
        ...state,
        autoAddedRequirements,
        requirementLinks,
        declinedRequirements: state.declinedRequirements.includes(action.slug) ? state.declinedRequirements : [...state.declinedRequirements, action.slug],
      };
    }

    case 'ADD_REQUIRED_ITEM': {
      // A line the cart already holds is the buyer's own: left alone, not marked as auto-added, quantity untouched.
      if (state.items.some(i => i.slug === action.slug)) return state;
      return {
        ...state,
        items: [...state.items, { slug: action.slug, quantity: 1 }],
        autoAddedRequirements: state.autoAddedRequirements.includes(action.slug) ? state.autoAddedRequirements : [...state.autoAddedRequirements, action.slug],
        requirementLinks: mergeLinks(state.requirementLinks, action.slug, action.requiredBy),
      };
    }

    case 'ALLOW_REQUIREMENT':
      return state.declinedRequirements.includes(action.slug)
        ? { ...state, declinedRequirements: state.declinedRequirements.filter(s => s !== action.slug) }
        : state;

    case 'LOAD_DECLINED_REQUIREMENTS':
      return {
        ...state,
        declinedRequirements: action.slugs,
        autoAddedRequirements: action.autoAdded ?? [],
        requirementLinks: action.links ?? {},
      };

    case 'SET_COMPOSED_BUNDLE':
      return { ...state, composedBundle: action.composedBundle };

    case 'CLEAR_COMPOSED_BUNDLE':
      return { ...state, composedBundle: null };

    case 'LOAD_COMPOSED_BUNDLE':
      return { ...state, composedBundle: action.composedBundle };

    case 'OPEN_CART':
      return { ...state, isOpen: true };

    case 'CLOSE_CART':
      return { ...state, isOpen: false };

    case 'TOGGLE_CART':
      return { ...state, isOpen: !state.isOpen };

    case 'LOAD_ITEMS':
      return { ...state, items: action.items };

    default:
      return state;
  }
}
