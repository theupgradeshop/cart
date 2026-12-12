import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CartContext, CartConfigContext } from './cart-context';
import type { CartItem } from './types';

export interface PrerequisiteProduct {
  id: string;
  name: string;
  slug: string;
  price: number;
  images: unknown;
}

export interface MissingPrerequisite {
  product: PrerequisiteProduct;
  prerequisite: PrerequisiteProduct;
}

/**
 * A required product the cart does not hold ("Requires", v1.15.0): a soft rule the owner set, never a hard gate. The
 * dashboard answers `mayAlreadyOwn: true` when the site did not prove who the buyer is and the rule is "skip if already
 * owned": the buyer is told "you may already have this; remove it if so".
 */
export interface RequiresMissingPrerequisite extends MissingPrerequisite {
  mayAlreadyOwn: boolean;
}

/** A bundle the buyer changed, as the prerequisites route takes it: `bundles: [{ slug, itemSlugs, extraSlugs }]`. */
export interface PrerequisiteBundleInput {
  slug: string;
  itemSlugs: string[];
  extraSlugs: string[];
}

interface PrerequisitesResult {
  missing: MissingPrerequisite[];
  dependencies: MissingPrerequisite[];
  requiresMissing: RequiresMissingPrerequisite[];
  requiresDependencies: MissingPrerequisite[];
}

export interface UseCartPrerequisitesOptions {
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

interface CacheEntry {
  data: PrerequisitesResult;
  timestamp: number;
  promise?: Promise<PrerequisitesResult>;
}

/**
 * Module-scoped cache — keyed by "apiBaseUrl::domain::slugKey::buyerEmail::bundlesKey::contactId::endpoint".
 * Survives React StrictMode double-mount and cart drawer open/close cycles.
 * In-flight deduplication prevents duplicate simultaneous requests.
 * Same shape as useCartProducts / useCartSuggestions.
 *
 * One entry holds `missing`, `dependencies`, `requiresMissing` and `requiresDependencies` — they come off the same
 * response body, so there is exactly one request, one cache key and one TTL for the set. Never split these into
 * separate fetches/caches.
 */
const prerequisiteCache = new Map<string, CacheEntry>();
/** Proofs a site route refused (401/403), by base, domain, endpoint and contact id: later requests in this page go without the id. */
const refusedProofs = new Set<string>();
const CACHE_TTL_MS = 60_000;

const EMPTY_RESULT: PrerequisitesResult = { missing: [], dependencies: [], requiresMissing: [], requiresDependencies: [] };

/**
 * The POST body of the prerequisites route. A cart with no changed bundle and no contact id produces exactly
 * `{ domain, productSlugs }` (plus `buyerEmail` when given), the body this hook has always sent. `productSlugs` is left
 * out when empty: the route accepts a request that holds only `bundles`.
 */
export function buildPrerequisitesBody(input: {
  domain: string;
  productSlugs: string[];
  bundles?: PrerequisiteBundleInput[];
  buyerEmail?: string;
  contactId?: string;
}): Record<string, unknown> {
  return {
    domain: input.domain,
    ...(input.productSlugs.length > 0 || !input.bundles || input.bundles.length === 0 ? { productSlugs: input.productSlugs } : {}),
    ...(input.buyerEmail ? { buyerEmail: input.buyerEmail } : {}),
    ...(input.bundles && input.bundles.length > 0 ? { bundles: input.bundles } : {}),
    ...(input.contactId ? { contactId: input.contactId } : {}),
  };
}

interface PrerequisitesJson {
  missing?: MissingPrerequisite[];
  dependencies?: MissingPrerequisite[];
  requiresMissing?: Array<MissingPrerequisite & { mayAlreadyOwn?: boolean }>;
  requiresDependencies?: MissingPrerequisite[];
}

async function fetchPrerequisites(
  apiBaseUrl: string,
  domain: string,
  productSlugs: string[],
  bundles: PrerequisiteBundleInput[],
  buyerEmail?: string,
  options: UseCartPrerequisitesOptions = {}
): Promise<PrerequisitesResult> {
  const proofKey = `${apiBaseUrl}::${domain}::${options.endpoint ?? ''}::${options.contactId ?? ''}`;
  if (options.contactId && refusedProofs.has(proofKey)) {
    // A refused proof is not sent again: the cart changing (for example a required product being added) must not re-ask with it.
    options = { endpoint: options.endpoint };
  }
  const slugParam = productSlugs.join(',');
  const cacheKey = `${apiBaseUrl}::${domain}::${slugParam}::${buyerEmail ?? ''}::${JSON.stringify(bundles)}::${options.contactId ?? ''}::${options.endpoint ?? ''}`;
  const cached = prerequisiteCache.get(cacheKey);
  const now = Date.now();

  if (cached && !cached.promise && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  // In-flight deduplication
  if (cached?.promise) {
    return cached.promise;
  }

  const promise = fetch(options.endpoint ?? `${apiBaseUrl}/api/public/cart/prerequisites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildPrerequisitesBody({ domain, productSlugs, bundles, buyerEmail, contactId: options.contactId })),
  })
    .then(async (res): Promise<{ retried: PrerequisitesResult } | { json: PrerequisitesJson }> => {
      if (!res.ok) {
        // The site route refused the proof (401/403): the buyer's own cart is still answerable without it, so ask once more
        // without the contact id. Otherwise a refused key would empty the hard `missing` list too.
        if ((res.status === 401 || res.status === 403) && options.contactId) {
          refusedProofs.add(proofKey);
          return { retried: await fetchPrerequisites(apiBaseUrl, domain, productSlugs, bundles, buyerEmail, { endpoint: options.endpoint }) };
        }
        throw new Error(`Cart prerequisites API ${res.status}`);
      }
      return { json: (await res.json()) as PrerequisitesJson };
    })
    .then(out => {
      // `dependencies`, `requiresMissing` and `requiresDependencies` are missing from an older platform build — default
      // to [] so this hook never breaks against a not-yet-upgraded endpoint.
      const data: PrerequisitesResult =
        'retried' in out
          ? out.retried
          : {
              missing: out.json.missing ?? [],
              dependencies: out.json.dependencies ?? [],
              requiresMissing: (out.json.requiresMissing ?? []).map(entry => ({ ...entry, mayAlreadyOwn: entry.mayAlreadyOwn === true })),
              requiresDependencies: out.json.requiresDependencies ?? [],
            };
      // Write data BEFORE .finally clears the promise
      prerequisiteCache.set(cacheKey, { data, timestamp: Date.now() });
      return data;
    })
    .finally(() => {
      const entry = prerequisiteCache.get(cacheKey);
      if (entry) prerequisiteCache.set(cacheKey, { ...entry, promise: undefined });
    });

  prerequisiteCache.set(cacheKey, {
    data: cached?.data ?? EMPTY_RESULT,
    timestamp: cached?.timestamp ?? 0,
    promise,
  });

  return promise;
}

/** The bundles the buyer changed, one entry per bundle slug, in the shape the route takes. Sorted, so the request key is stable. */
function editedBundlesOf(items: CartItem[]): PrerequisiteBundleInput[] {
  const bySlug = new Map<string, PrerequisiteBundleInput>();
  for (const item of items) {
    const c = item.composition;
    if (!c?.editedBundle || bySlug.has(c.bundleSlug)) continue;
    bySlug.set(c.bundleSlug, {
      slug: c.bundleSlug,
      itemSlugs: Array.from(new Set(c.includedItems.map(i => i.slug))).sort(),
      extraSlugs: Array.from(new Set(c.extraSlugs ?? [])).sort(),
    });
  }
  return Array.from(bySlug.values()).sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/** Every slug the buyer put in the cart: lines, edited bundles and their extras (the products a "Requires" rule can sit on). */
function heldSlugsOf(items: CartItem[]): Set<string> {
  const held = new Set<string>();
  for (const item of items) {
    held.add(item.slug);
    if (item.composition?.editedBundle) {
      held.add(item.composition.bundleSlug);
      for (const extra of item.composition.extraSlugs ?? []) held.add(extra);
    }
  }
  return held;
}

/**
 * One entry per prerequisite slug (the first). Two products that need the same required product name it twice; adding by entry
 * would add it twice (quantity 2, charged twice).
 */
function slugsToAdd<T extends { prerequisite: { slug: string } }>(entries: T[], alreadyAdded: Set<string>): string[] {
  const out: string[] = [];
  for (const entry of entries) {
    const slug = entry.prerequisite.slug;
    if (!alreadyAdded.has(slug) && !out.includes(slug)) out.push(slug);
  }
  return out;
}

export function useCartPrerequisites(
  domain: string,
  buyerEmail?: string,
  options?: UseCartPrerequisitesOptions
): {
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
} {
  const cartCtx = useContext(CartContext);
  const config = useContext(CartConfigContext);

  if (!cartCtx) throw new Error('useCartPrerequisites must be used inside <CartProvider>');

  const { items, addItem, addRequiredItem, declinedRequirements, declineRequirement } = cartCtx;
  const { apiBaseUrl } = config;
  const endpoint = options?.endpoint;
  // A contact id goes only to a site's own server route (see `UseCartPrerequisitesOptions.contactId`).
  const contactId = endpoint ? options?.contactId : undefined;

  const [missing, setMissing] = useState<MissingPrerequisite[]>([]);
  // `autoAdded` only ever reflects an add THIS mounted instance performed —
  // it is empty again on every fresh mount (reload, page navigation), so it
  // cannot explain a prerequisite that a PRIOR mount added. `dependencies`
  // is the value that survives a remount: it is recomputed from the cart's
  // current contents on every mount, server-side, so "why is this in my
  // cart" still has an answer after a reload even though `autoAdded` is
  // reset to []. Render the reason off `dependencies`, not `autoAdded`.
  const [autoAdded, setAutoAdded] = useState<MissingPrerequisite[]>([]);
  const [dependencies, setDependencies] = useState<MissingPrerequisite[]>([]);
  // The soft "Requires" twins of the three above, with the same remount rule: render the reason off `requiresDependencies`.
  const [rawRequiresMissing, setRawRequiresMissing] = useState<RequiresMissingPrerequisite[]>([]);
  const [requiresAutoAdded, setRequiresAutoAdded] = useState<RequiresMissingPrerequisite[]>([]);
  const [requiresDependencies, setRequiresDependencies] = useState<MissingPrerequisite[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  // ── The loop guard ────────────────────────────────────────────────────
  // Auto-adding a prerequisite changes `items`, which is exactly the input
  // this hook re-fetches on — the add can re-trigger the effect that
  // performed it. This ref tracks every prerequisite slug already added
  // during THIS mounted instance, so a given slug is never auto-added
  // twice no matter how many times it keeps showing up in `missing`.
  // Deliberately NOT relying on the server stopping reporting it as missing
  // after the add (a correctness argument about the endpoint, not a local
  // guarantee) — this must hold even against a server that keeps answering
  // the same "missing" payload regardless of cart contents. A ref (not
  // state) so checking it never itself triggers a re-render/re-fetch.
  // The soft requirements share it: a slug is added once per mount whichever list named it.
  const autoAddedSlugsRef = useRef<Set<string>>(new Set());

  // The declined list as of the latest render, read inside the fetch callback (which closes over an older render).
  // Slugs this hook declined that the cart state has not shown yet (the dispatch lands on the next render): a fetch answer
  // arriving in between must already see them as declined.
  const pendingDeclinesRef = useRef<Set<string>>(new Set());
  for (const slug of declinedRequirements) pendingDeclinesRef.current.delete(slug);
  const declinedRef = useRef<string[]>(declinedRequirements);
  declinedRef.current = [...declinedRequirements, ...Array.from(pendingDeclinesRef.current)];

  // The cart lines as of the latest render, read inside the fetch callback (which closes over an older render).
  const itemsRef = useRef<CartItem[]>(items);
  itemsRef.current = items;

  // The soft pairs the server last reported as satisfied by a line in the cart; used to notice the buyer removing one.
  const requiredPairsRef = useRef<MissingPrerequisite[]>([]);

  // Stable dependency: sorted unique slug list — re-fetch only when the set
  // of distinct slugs in the cart changes, not on every quantity change.
  // A bundle the buyer changed travels as `bundles` (its kept items and extras count as present on the server), and its
  // own line leaves `productSlugs`: a whole bundle in `productSlugs` would count as all of its non-optional items.
  const bundles = editedBundlesOf(items);
  const productSlugs = Array.from(new Set(items.filter(i => !i.composition?.editedBundle).map(i => i.slug))).sort();
  const slugKey = `${productSlugs.join(',')}${bundles.length > 0 ? `|${JSON.stringify(bundles)}` : ''}`;

  useEffect(() => {
    let cancelled = false;

    if (productSlugs.length === 0 && bundles.length === 0) {
      setMissing([]);
      setAutoAdded([]);
      setDependencies([]);
      setRawRequiresMissing([]);
      setRequiresAutoAdded([]);
      setRequiresDependencies([]);
      requiredPairsRef.current = [];
      setError(null);
      return;
    }

    setIsLoading(true);

    fetchPrerequisites(apiBaseUrl, domain, productSlugs, bundles, buyerEmail, { contactId, endpoint })
      .then(({ missing: data, dependencies: deps, requiresMissing: soft, requiresDependencies: softDeps }) => {
        if (cancelled) return;
        setMissing(data);
        setDependencies(deps);
        setRawRequiresMissing(soft);
        setRequiresDependencies(softDeps);
        // Watch only the pairs whose required product is itself something the buyer put in the cart (a line, an extra, a bundle
        // line). A requirement the server satisfied from a bundle's CONTENTS has no line the buyer could remove, so its absence
        // from the cart is never a decline.
        const heldNow = heldSlugsOf(itemsRef.current);
        requiredPairsRef.current = softDeps.filter(pair => heldNow.has(pair.prerequisite.slug));
        setError(null);

        // `dependencies` is a catalogue relation, never an input to the
        // auto-add loop or its guard — only `missing` (what the endpoint
        // says is still absent from the cart) ever drives addItem.
        // One add per required product, however many products name it (two products needing the same X add it once).
        const hardSlugs = slugsToAdd(data, autoAddedSlugsRef.current);
        if (hardSlugs.length > 0) {
          const toAdd = data.filter(entry => hardSlugs.includes(entry.prerequisite.slug));
          hardSlugs.forEach(slug => {
            autoAddedSlugsRef.current.add(slug);
            addItem(slug, 1);
          });
          setAutoAdded(prev => [...prev, ...toAdd]);
        }

        // "Requires": added once, with a notice, like the hard ones — except that a product the buyer declined (removed
        // from the cart after it was added) is never added again, not even after a reload. `mayAlreadyOwn` rides along
        // so the notice can say "you may already have this; remove it if so". Hard `missing` above is unchanged. The cart
        // remembers what was added here (`addRequiredItem`), so a later removal is a decline even with no hook mounted.
        const softCandidates = soft.filter(entry => !declinedRef.current.includes(entry.prerequisite.slug));
        const softSlugs = slugsToAdd(softCandidates, autoAddedSlugsRef.current);
        if (softSlugs.length > 0) {
          const softToAdd = softCandidates.filter(entry => softSlugs.includes(entry.prerequisite.slug));
          softSlugs.forEach(slug => {
            autoAddedSlugsRef.current.add(slug);
            addRequiredItem(slug, softToAdd.filter(e => e.prerequisite.slug === slug).map(e => e.product.slug));
          });
          setRequiresAutoAdded(prev => [...prev, ...softToAdd]);
          // Watch the ones just added too: a buyer who removes one before the next answer arrives still declines it.
          requiredPairsRef.current = [
            ...requiredPairsRef.current,
            ...softToAdd.map(({ product, prerequisite }) => ({ product, prerequisite })),
          ];
        }
      })
      .catch(err => {
        if (cancelled) return;
        // Fail open, deliberately: the platform's own checkout performs the
        // authoritative check (POST /api/public/checkout's capability
        // gate), so failing open here risks at worst the rejection the
        // buyer would have gotten anyway. Failing closed would put a hard
        // blocker in front of a purchase, which the owning spec forbids
        // outright — see wiki/cross-cutting/customer-site-parent-addon-gate.md.
        // A soft requirement is never refused by checkout at all, so failing open costs only the suggestion.
        setError(err instanceof Error ? err : new Error(String(err)));
        setMissing([]);
        setDependencies([]);
        setRawRequiresMissing([]);
        setRequiresDependencies([]);
        requiredPairsRef.current = [];
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slugKey, apiBaseUrl, domain, buyerEmail, contactId, endpoint]);

  // ── Declining a required product ──────────────────────────────────────
  // A required product the server last reported as in the cart that is no longer there, while the line that carries the rule
  // still is, was removed by the buyer: it goes on the declined list (stored with the cart) and is not added again. If the
  // requiring line left too (a removal of the whole thing, or a cleared cart) nothing is declined. Needs the hook mounted
  // while the buyer removes the line; a removal made while it is not mounted is not noticed.
  useEffect(() => {
    if (requiredPairsRef.current.length === 0) return;
    const held = heldSlugsOf(items);
    const stillPaired: MissingPrerequisite[] = [];
    for (const pair of requiredPairsRef.current) {
      if (held.has(pair.prerequisite.slug)) {
        stillPaired.push(pair);
      } else if (held.has(pair.product.slug)) {
        pendingDeclinesRef.current.add(pair.prerequisite.slug);
        declinedRef.current = [...declinedRef.current, pair.prerequisite.slug];
        declineRequirement(pair.prerequisite.slug, pair.product.slug);
      }
    }
    requiredPairsRef.current = stillPaired;
  }, [items, declineRequirement]);

  const requiresMissing = rawRequiresMissing.filter(entry => !declinedRequirements.includes(entry.prerequisite.slug));

  // Answers "if `slug` left the cart, which lines would lose their
  // prerequisite?" — the `product` side of every `dependencies` entry whose
  // `prerequisite.slug` matches. Pure and derived from `dependencies` alone
  // (no fetch, no extra state); `useCallback` keyed on `dependencies` keeps
  // the identity stable across re-renders that don't change it, so a
  // consumer can put it in an effect/memo dependency array without causing
  // a render loop — the same hazard the auto-add loop guard above exists
  // for. Deduplicated by product id, in case a catalogue names the same
  // pair more than once. Never throws; an unknown or unrelated slug yields
  // `[]`.
  const dependentsOf = useCallback(
    (slug: string): PrerequisiteProduct[] => {
      const seenIds = new Set<string>();
      const dependents: PrerequisiteProduct[] = [];
      for (const entry of dependencies) {
        if (entry.prerequisite.slug !== slug) continue;
        if (seenIds.has(entry.product.id)) continue;
        seenIds.add(entry.product.id);
        dependents.push(entry.product);
      }
      return dependents;
    },
    [dependencies]
  );

  return {
    missing,
    autoAdded,
    dependencies,
    dependentsOf,
    requiresMissing,
    requiresAutoAdded,
    requiresDependencies,
    isLoading,
    error,
  };
}
