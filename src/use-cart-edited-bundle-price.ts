import { useCallback, useContext, useEffect, useState } from 'react';
import { CartContext, CartConfigContext } from './cart-context';
import { itemKey } from './cart-reducer';
import type { CartItemComposition } from './types';

/** One line of an edited bundle's price answer (the split the checkout charges). */
export interface EditedBundlePriceLine {
  productSlug: string;
  productId: string;
  role: 'bundle' | 'item' | 'extra';
  quantity: number;
  effectiveUnitMinor: number;
  unitChargedMinor: number;
  chargedTotalMinor: number;
}

/** A successful answer of `POST /api/public/store/bundle-rules/price` with `bundleSlug`. */
export interface EditedBundlePriceResult {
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
export type EditedBundleRefusal =
  | { code: 'bundle_selection_invalid'; reason: string; ids?: string[] }
  | { code: 'bundle_edit_unavailable'; wholeTotalMinor: number }
  | { code: 'product_unavailable'; items: string[] }
  | { code: 'unavailable'; status: number; serverCode?: string };

export type EditedBundleOutcome =
  | { status: 'priced'; result: EditedBundlePriceResult }
  | { status: 'refused'; refusal: EditedBundleRefusal };

export type CartEditedBundlePriceEntry =
  /** The line is not an edited bundle (no `composition.editedBundle`), or does not exist. */
  | { status: 'not-edited' }
  /** Not answered yet, or the last attempt failed (fail open: never a partial figure). */
  | { status: 'not-loaded' }
  | EditedBundleOutcome;

export interface QuoteEditedBundleInput {
  apiBaseUrl: string;
  domain: string;
  bundleSlug: string;
  /** The items the buyer KEEPS, each at the quantity the bundle holds. At least one. */
  items: Array<{ slug: string; quantity: number }>;
  extraSlugs?: string[];
}

interface CacheEntry {
  data?: EditedBundlePriceResult;
  timestamp: number;
  promise?: Promise<EditedBundleOutcome>;
}

/**
 * Module-scoped cache of SUCCESSES, keyed by "apiBaseUrl::domain::bundleSlug::sortedKept::sortedExtras", same shape and TTL as
 * `useCartBundlePrice`. A refusal and a failed attempt are never cached (the next call asks again); in-flight requests are shared.
 */
const editedPriceCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60_000;

function selectionKey(bundleSlug: string, items: Array<{ slug: string; quantity: number }>, extraSlugs: string[]): string {
  const kept = items.map(i => `${i.slug}:${i.quantity}`).sort().join(',');
  return `${bundleSlug}::${kept}::${[...extraSlugs].sort().join(',')}`;
}

function compositionKeyOf(c: CartItemComposition): string {
  return selectionKey(c.bundleSlug, c.includedItems, c.extraSlugs ?? []);
}

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');

function parseResult(json: Record<string, unknown>): EditedBundlePriceResult {
  const total = json.totalMinor;
  const whole = json.wholeTotalMinor;
  if (typeof total !== 'number' || !Number.isFinite(total) || typeof whole !== 'number' || !Number.isFinite(whole)) {
    throw new Error('Edited bundle price: malformed answer');
  }
  const lines: EditedBundlePriceLine[] = Array.isArray(json.lines)
    ? (json.lines as Array<Record<string, unknown>>)
        .filter(l => l && typeof l.productSlug === 'string')
        .map(l => ({
          productSlug: l.productSlug as string,
          productId: typeof l.productId === 'string' ? l.productId : '',
          role: l.role === 'bundle' || l.role === 'extra' ? l.role : 'item',
          quantity: typeof l.quantity === 'number' ? l.quantity : 1,
          effectiveUnitMinor: typeof l.effectiveUnitMinor === 'number' ? l.effectiveUnitMinor : 0,
          unitChargedMinor: typeof l.unitChargedMinor === 'number' ? l.unitChargedMinor : 0,
          chargedTotalMinor: typeof l.chargedTotalMinor === 'number' ? l.chargedTotalMinor : 0,
        }))
    : [];
  return {
    kind: json.kind === 'edited' ? 'edited' : 'whole',
    totalMinor: total,
    wholeTotalMinor: whole,
    couponsApply: json.couponsApply === true,
    removedProductIds: isStringArray(json.removedProductIds) ? json.removedProductIds : [],
    lines,
  };
}

/** The server's refusal of an edited selection, or null for a 5xx / unreadable answer (those fail open). */
function parseRefusal(status: number, json: unknown): EditedBundleRefusal | null {
  const b = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
  if (status === 400 && b.code === 'bundle_selection_invalid') {
    return {
      code: 'bundle_selection_invalid',
      reason: typeof b.reason === 'string' ? b.reason : 'input_invalid',
      ...(isStringArray(b.ids) ? { ids: b.ids } : {}),
    };
  }
  if (status === 409 && b.code === 'bundle_edit_unavailable' && typeof b.wholeTotalMinor === 'number' && Number.isFinite(b.wholeTotalMinor)) {
    return { code: 'bundle_edit_unavailable', wholeTotalMinor: b.wholeTotalMinor };
  }
  if (status === 400 && b.code === 'product_unavailable') {
    return { code: 'product_unavailable', items: isStringArray(b.items) ? b.items : [] };
  }
  // Any other client-side refusal is typed, so the line never reads as "loading" forever. 408 is a timeout, not a refusal.
  if (status >= 400 && status < 500 && status !== 408) {
    return { code: 'unavailable', status, ...(typeof b.code === 'string' ? { serverCode: b.code } : {}) };
  }
  return null;
}

/** Forgets the cached answer of one selection, so the next quote asks the server again (used after `bundle_price_changed`). */
function forgetQuote(apiBaseUrl: string, domain: string, composition: CartItemComposition): void {
  editedPriceCache.delete(`${apiBaseUrl}::${domain}::${selectionKey(composition.bundleSlug, composition.includedItems, Array.from(new Set(composition.extraSlugs ?? [])))}`);
}

/**
 * Prices ONE edited bundle through `POST /api/public/store/bundle-rules/price` with `bundleSlug` (the very function checkout
 * calls for the same `storeBundles` entry). Resolves to a price or to a typed refusal; REJECTS on a network failure, an
 * unrecognised non-ok answer or a malformed body, so a caller can fail open the way the cart hooks do.
 *
 * This is also what a site calls BEFORE the buyer confirms a removal (nothing is in the cart yet): the answer says what
 * the total becomes (`totalMinor` against `wholeTotalMinor`) and whether coupon codes still apply (`couponsApply`).
 */
export async function quoteEditedBundle(input: QuoteEditedBundleInput): Promise<EditedBundleOutcome> {
  // A slug named twice is one extra (the server refuses a selection that lists one twice).
  const extraSlugs = Array.from(new Set(input.extraSlugs ?? []));
  const cacheKey = `${input.apiBaseUrl}::${input.domain}::${selectionKey(input.bundleSlug, input.items, extraSlugs)}`;
  const cached = editedPriceCache.get(cacheKey);
  const now = Date.now();

  if (cached?.data && !cached.promise && now - cached.timestamp < CACHE_TTL_MS) {
    return { status: 'priced', result: cached.data };
  }
  if (cached?.promise) return cached.promise;

  const promise: Promise<EditedBundleOutcome> = fetch(`${input.apiBaseUrl}/api/public/store/bundle-rules/price`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      domain: input.domain,
      bundleSlug: input.bundleSlug,
      items: input.items.map(i => ({ productSlug: i.slug, quantity: i.quantity })),
      ...(extraSlugs.length > 0 ? { extraSlugs } : {}),
    }),
  })
    .then(async (res): Promise<EditedBundleOutcome> => {
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        /* non-JSON body */
      }
      if (!res.ok) {
        const refusal = parseRefusal(res.status, json);
        if (refusal) return { status: 'refused', refusal };
        throw new Error(`Edited bundle price API ${res.status}`);
      }
      const result = parseResult((json && typeof json === 'object' ? json : {}) as Record<string, unknown>);
      // Write data BEFORE .finally clears the promise
      editedPriceCache.set(cacheKey, { data: result, timestamp: Date.now() });
      return { status: 'priced', result };
    })
    .finally(() => {
      const entry = editedPriceCache.get(cacheKey);
      if (entry) {
        if (entry.data) editedPriceCache.set(cacheKey, { ...entry, promise: undefined });
        else editedPriceCache.delete(cacheKey);
      }
    });

  editedPriceCache.set(cacheKey, { data: cached?.data, timestamp: cached?.timestamp ?? 0, promise });
  return promise;
}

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
export function useCartEditedBundlePrice(domain: string): {
  priceFor: (slug: string, variantId?: string) => CartEditedBundlePriceEntry;
  /**
   * Asks the server again for one line's price, bypassing the 60 s cache; until the answer lands `priceFor` reads
   * `not-loaded` for that line (so a stale `expectedTotalMinor` is never sent). Call it after checkout answered
   * `bundle_price_changed`: without it the cart keeps the old figure and every retry is refused again.
   */
  refresh: (slug: string, variantId?: string) => void;
  isLoading: boolean;
  error: Error | null;
} {
  const cartCtx = useContext(CartContext);
  const config = useContext(CartConfigContext);

  if (!cartCtx) throw new Error('useCartEditedBundlePrice must be used inside <CartProvider>');

  const { items } = cartCtx;
  const { apiBaseUrl } = config;

  const editedLines = items.filter(i => i.composition?.editedBundle && i.composition.includedItems.length > 0);

  const [outcomes, setOutcomes] = useState<Map<string, EditedBundleOutcome>>(new Map());
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(new Set());
  const [error, setError] = useState<Error | null>(null);

  const compKey = editedLines.map(i => compositionKeyOf(i.composition!)).sort().join('|');
  // Bumped by `refresh` so the effect asks again even though the selection itself did not change.
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let cancelled = false;

    if (editedLines.length === 0) {
      setLoadingKeys(new Set());
      return;
    }

    const byContent = new Map<string, CartItemComposition>();
    for (const line of editedLines) {
      const key = compositionKeyOf(line.composition!);
      if (!byContent.has(key)) byContent.set(key, line.composition!);
    }

    setLoadingKeys(new Set(byContent.keys()));

    for (const [key, composition] of byContent) {
      quoteEditedBundle({
        apiBaseUrl,
        domain,
        bundleSlug: composition.bundleSlug,
        items: composition.includedItems,
        extraSlugs: composition.extraSlugs,
      })
        .then(outcome => {
          if (cancelled) return;
          setOutcomes(prev => {
            const next = new Map(prev);
            next.set(key, outcome);
            return next;
          });
          setError(null);
        })
        .catch(err => {
          if (cancelled) return;
          // Fail open: no figure is shown for this selection (reads as 'not-loaded').
          setError(err instanceof Error ? err : new Error(String(err)));
        })
        .finally(() => {
          if (cancelled) return;
          setLoadingKeys(prev => {
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        });
    }

    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compKey, apiBaseUrl, domain, refreshTick]);

  const refresh = useCallback(
    (slug: string, variantId?: string) => {
      const key = itemKey(slug, variantId);
      const line = items.find(i => itemKey(i.slug, i.variantId) === key);
      if (!line?.composition?.editedBundle) return;
      forgetQuote(apiBaseUrl, domain, line.composition);
      const contentKey = compositionKeyOf(line.composition);
      // Drop the old answer now: reading it again before the new one lands would send the stale total.
      setOutcomes(prev => {
        if (!prev.has(contentKey)) return prev;
        const next = new Map(prev);
        next.delete(contentKey);
        return next;
      });
      setRefreshTick(n => n + 1);
    },
    [items, apiBaseUrl, domain]
  );

  const priceFor = (slug: string, variantId?: string): CartEditedBundlePriceEntry => {
    const key = itemKey(slug, variantId);
    const line = items.find(i => itemKey(i.slug, i.variantId) === key);
    if (!line?.composition?.editedBundle) return { status: 'not-edited' };
    const outcome = outcomes.get(compositionKeyOf(line.composition));
    return outcome ?? { status: 'not-loaded' };
  };

  return { priceFor, refresh, isLoading: loadingKeys.size > 0, error };
}
