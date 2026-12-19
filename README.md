# @upgradeshop/cart

ID-only cart state management with live price fetching for Upgrade Shop
customer websites. The cart itself only ever stores product lines
(`{ slug, quantity, variantId?, composition? }`) plus, since U3, at most one
composed-course-bundle line, as `{ items, composedBundle }` in
`localStorage` — no price, no name, nothing that can go stale. Live product
data (price, name, images, availability) is fetched separately and merged in
at read time.

Consumed by pinned git ref from each customer site's `package.json` (e.g.
`github:theupgradeshop/cart#<sha>` or `#v1.0.1`) — see
`wiki/cross-cutting/customer-site-parent-addon-gate.md` for the current pin
table. **Bumping a site's pin is a separate, deliberate step per site — a
change landing here does not reach any site until that happens.**

## `CartItem.composition`

`composition` is an **optional** field on `CartItem` (`src/types.ts`). It is
absent on every ordinary line, and absent on every line stored before this
field existed — `migrateCartStorage` (`src/migrate-storage.ts`) only ever adds
it when the stored value already carries a valid one, so an old cart (or any
cart on a site that never touches bundles) deserializes with `composition:
undefined`, never `null` and never `{}`.

```ts
composition?: {
  bundleSlug: string;
  includedItems: Array<{ slug: string; quantity: number }>;
}
```

It records the actual contents of a bundle line when they differ from the
bundle's default definition — an item swapped out, removed, or added. Each
included item carries its own **quantity**, not bare membership
(`includedItemSlugs: string[]` was rejected for exactly this reason): a
bundle item's quantity in `product_bundle_items` is 1 on every row today, but
nothing about the schema guarantees that stays true, so the shape has to
express it from the start rather than needing a second migration later.

This unit (U6.1) only lands the shape and its backward compatibility —
nothing yet writes a `composition` (since 1.15.0 `setItemComposition` does, and an edited bundle adds `editedBundle` and
`extraSlugs`: see "Editable bundles and Requires" below). Building a bundle editor is still out of
scope; **U6.2 (`useCartBundlePrice`, below) adds read-only pricing for a line
that already carries one.**

## Exports

- `CartProvider`, `useCart` (`src/cart-context.tsx`) — the cart itself:
  `items`, `addItem`, `removeItem`, `updateQuantity`, `clearCart`,
  `openCart`/`closeCart`/`toggleCart`, `itemCount`.
- `useCartProducts(domain)` (`src/use-cart-products.ts`) — merges the cart's
  slugs with live product data from `GET /api/public/products`.
  Each product also carries `product_type` and `contains_physical_product`
  (v1.4.1; the list's snake_case names, the single-product fallback's camelCase
  read into the same shape), so a site can decide on a shipping-address block.
- `toComposedBundleCheckoutFragment(bundle)` (`src/composed-bundle.ts`) —
  see "Composed course bundle" below.
- `toStoreBundlesCheckoutFragment(cartItems, priceFor)` (`src/store-bundles-checkout.ts`, v1.11.0) —
  see "Edited store bundles at checkout" below.
- `useCartEditedBundlePrice`, `quoteEditedBundle`, `couponsAfterBundleEdit`, `couponsExcludedForEditedBundle`,
  `buildPrerequisitesBody`, `describeBundleRefusal` (from `/checkout`) and `useCart().setItemComposition` /
  `declinedRequirements` / `declineRequirement` / `allowRequirement` (v1.15.0) — see "Editable bundles and Requires".
- Bundle pricing engine (`src/bundle-engine.ts`) and `useBundleOffer`
  (`src/use-bundle-offer.ts`) — see "Course bundle pricing engine" below.
- `useCartSuggestions(domain)` (`src/use-cart-suggestions.ts`) — cross-sell /
  upsell / bundle-upgrade suggestions from
  `GET /api/public/cart/suggestions`, plus `applySuggestion`.
- `useCartPrerequisites(domain, buyerEmail?)` (`src/use-cart-prerequisites.ts`)
  — see below.
- `useCartBundlePrice(domain)` (`src/use-cart-bundle-price.ts`) — see below.

All hooks must be used inside a `<CartProvider>` and throw if they aren't.

## `useCartPrerequisites(domain, buyerEmail?)`

Checks the cart's contents against `POST /api/public/cart/prerequisites`
(dashboard) and **auto-adds** any missing prerequisite product straight into
the cart, surfacing what it added so the consuming site can render a notice.

```ts
const { missing, autoAdded, dependencies, dependentsOf, isLoading, error } = useCartPrerequisites(domain, buyerEmail);
```

- `missing` — every `{ product, prerequisite }` pair the endpoint currently
  reports as unsatisfied (product summaries: `{ id, name, slug, price,
  images }`).
- `autoAdded` — the subset of `missing` this hook has actually added to the
  cart during this mounted instance. **This does not survive a remount** —
  it resets to `[]` on the next page load or navigation even though the
  prerequisite it added is still sitting in the cart, so it cannot answer
  "why is this in my cart" after a reload. Kept because it is still correct
  for the same-mount case (the notice a buyer sees right after the add
  happens).
- `dependencies` — one entry per product already in the cart whose required
  prerequisite is ALSO in the cart, `{ product, prerequisite }` where
  `product` is the dependent item and `prerequisite` is what it requires.
  This is a catalogue relation computed by the server from the cart's
  current contents on every request, not a record of who added what — so,
  unlike `autoAdded`, it is populated the same way on every mount, including
  after a reload or a fresh page load at checkout. **Render the "why is this
  here" notice off `dependencies`, not `autoAdded`**, for anything that must
  survive navigation. Never feeds `addItem` — it is derived from what's
  already in the cart, so surfacing it can't create a loop.
- `dependentsOf(slug)` — answers "if `slug` left the cart, which lines would
  lose their prerequisite?": the `product` side of every `dependencies` entry
  whose `prerequisite.slug` matches, deduplicated by product id, `[]` for a
  slug nothing depends on (including one that doesn't exist). Pure and
  derived from `dependencies` alone — no fetch, no extra state — and stable
  across re-renders that don't change `dependencies` (`useCallback`), so it's
  safe in a dependency array. **This is for a consumer to warn before
  removing a line that something else in the cart requires** — e.g. call it
  with the slug about to be removed before calling `removeItem`, and if it
  returns a non-empty array, confirm with the buyer (naming the dependants)
  before proceeding. This hook does not build that UI or call `removeItem`
  itself.
- Calls `addItem(prerequisite.slug, 1)` from the cart context itself — it
  does not require the consumer to wire anything beyond rendering the result.
  This only ever happens off `missing`; `dependencies` never triggers an add.

**Never a hard blocker.** The platform's own checkout
(`POST /api/public/checkout`) is the authoritative gate and independently
refuses an order with a genuinely missing prerequisite — this hook is
storefront UX only, so it fails open on any error (non-ok response, thrown
fetch, malformed body): `missing: []`, `autoAdded: []`, `dependencies: []`, no
add, no throw. A response body from an older platform build that omits the
`dependencies` key entirely is treated the same way — `dependencies: []`,
nothing throws. See
`wiki/cross-cutting/customer-site-parent-addon-gate.md` for the end-to-end
mechanism and why failing open here is safe.

**The loop guard.** Auto-adding a prerequisite changes the cart, which is
exactly the input this hook re-fetches on — naively, that add can re-trigger
the same add. A `useRef`-backed set of already-auto-added prerequisite slugs
(scoped to the mounted hook instance) makes sure a given slug is never
auto-added twice, even against a server that keeps reporting the same
`missing` payload no matter what's already in the cart. This is a *local*
guarantee — it does not depend on the server's `missing` response reflecting
the add. See the comment on `autoAddedSlugsRef` in
`src/use-cart-prerequisites.ts` and the loop-guard test in
`tests/use-cart-prerequisites.test.tsx`.

**Measured, not assumed: without this guard, the failure is bounded, not
runaway.** An implementer removed the guard and counted rather than
speculating — the result was exactly **two** `addItem` calls for a given slug,
not an infinite loop. The reason is the effect's dependency, `slugKey`, built
from `Array.from(new Set(items.map(i => i.slug))).sort()` — a **deduped**
sorted slug set. The first add changes that set (triggering one re-run of the
effect), but re-adding a slug already present in the cart does not change the
set again, so the effect does not fire a third time. **The guard is still
required**: two of a product a buyer never chose is a real defect on its own,
and the bound above only covers a single missing slug — several distinct
missing prerequisites, or a timing race between overlapping fetches, are the
cases the guard actually protects against.

Uses `productSlugs` (not `productIds`) against the endpoint, since the cart
only ever holds slugs — see the endpoint's own file header
(`src/app/api/public/cart/prerequisites/route.ts`, dashboard repo) for why
both forms exist and why slugs are the right choice for a `CartItem`-keyed
caller.

## `useCartBundlePrice(domain)` (U6.2)

Fetches a server-computed price for every cart line that carries a
`composition` (see `CartItem.composition` above) from
`POST /api/public/store/bundle-rules/price`. Read-only — it never calls
`addItem` or `removeItem`.

```ts
const { priceFor, isLoading, error } = useCartBundlePrice(domain);
const entry = priceFor(item.slug, item.variantId);
```

**A cart with no composed line issues no request at all.** This is
deliberate, not an incidental optimization — an account that never touches
bundles must not acquire a network call on every cart render. Only lines
whose `composition` is present are ever included in a fetch.

`priceFor(slug, variantId?)` looks a line up by its cart identity — the same
`slug`/`variantId` key `cart-reducer.ts`'s `itemKey` uses — and returns one
of:

- `{ status: 'not-composed' }` — the line has no `composition`, or no line
  with that identity exists.
- `{ status: 'not-loaded' }` — the request hasn't resolved
  yet. A prior failed attempt for this exact composition also reports this
  state (fail-open — see below), so "still pending" and "last attempt
  failed" are intentionally indistinguishable from the outside: neither ever
  shows a price.
- `{ status: 'priced', result }` — a server-computed price is available:
  `result` is `{ totalMinor, discountMinor, appliedRuleId, appliedRuleName,
  basis, suppressionReason }`, passed straight through from the endpoint.

**Quantity (v1.10.0).** Each included item's `quantity` is sent in the request body as
`items: [{ productSlug, quantity }]`, and the dashboard's evaluator multiplies it: selection size is the sum of
quantities and list prices are weighted by them. (Before v1.10.0 the evaluator was quantity-blind, so the hook refused to
price any composition with an item of quantity above 1; that refusal and the `unpriceable` status are gone.) The `items`
shape needs a dashboard that accepts it; an older dashboard answers 400, which this hook treats as fail-open (no price
shown), never as a quantity-blind price. Do not compute a price client-side: the evaluator is the only place that can
price a bundle rule correctly.

**Fail open**, same register as `useCartPrerequisites`: a non-ok response, a
thrown fetch, or an unparseable body all resolve to no price and no thrown
error (`error` is set on the hook's return value, but nothing blocks and
nothing renders a partial result). A failed attempt is not cached, so the
next composition-set change retries it.

**Caching/dedup**: keyed by `apiBaseUrl` + `domain` + the composition's
`bundleSlug` + its `includedItems` (slug and quantity, order-independent) —
two different compositions never share an entry, and two cart lines (or two
separately mounted instances of this hook — e.g. two cart summaries on one
page, or React StrictMode's double-mount) pricing the *same* composition
content resolve from one request. Same module-scoped-cache /
in-flight-dedup / one-TTL shape as `useCartPrerequisites` and
`useCartProducts`.

Request body is `{ domain, productSlugs }` where `productSlugs` is the
composition's `includedItems` slugs (never the bundle's own slug) — the
generic bundle-rules price endpoint prices whatever chosen-item set it's
given, so it's the *included* items that need pricing, not the bundle
product itself.

## Composed course bundle (U3, courses-bundles storefront spec)

A cart holds at most **one** composed-course-bundle line at a time, kept
**out of** the `items` array on purpose — see the doc comment on
`ComposedCourseBundleCartItem` in `src/types.ts`. `items` holds only ordinary
product lines, and every existing consumer of `items` (`useCartProducts`,
`useCartPrerequisites`, `useCartSuggestions`, the reducer's slug/variantId
keying) assumes exactly that shape; folding a differently-shaped line into
the same array would silently break each of them for a slug-less entry.

```ts
composedBundle?: {
  kind: 'composed-course-bundle';
  ruleId: string;
  courseIds: string[];
  title: string;
} | null
```

`useCart()` exposes it alongside `items`: `composedBundle`,
`setComposedBundle(bundle)` (replaces any existing one — a cart holds at
most one), `clearComposedBundle()`. `clearCart()` clears both. It persists
in the same `storageKey` as `items`, under a top-level envelope,
`{ items, composedBundle }` — `migrateCartStorage` (`src/migrate-storage.ts`)
reads both this envelope AND every prior bare-array format (Bomdia,
Camoflash, pre-U3 current), always resolving `composedBundle: null` for the
latter, since none of them ever wrote one. An old stored cart therefore
loads with exactly the items it always had, nothing more.

`toComposedBundleCheckoutFragment(composedBundle)` (`src/composed-bundle.ts`)
turns the line into the checkout body fragment the dashboard's checkout
route expects, `{ composedBundle: { courseIds } }`, or `undefined` when there
is no such line — spread it straight into a checkout request body.

## Edited store bundles at checkout (v1.11.0)

A cart line carrying `composition` (an edited store bundle, priced by `useCartBundlePrice`) is NOT a plain product at
checkout: the checkout request must send it as `storeBundles`, not as an `items` entry (an `items` entry would be
charged as the bundle product at its own price). `toStoreBundlesCheckoutFragment(items, priceFor)` does the split:

```ts
const frag = toStoreBundlesCheckoutFragment(cartItems, priceFor); // priceFor from useCartBundlePrice(domain)
if (!frag.ok) { /* 'price_not_loaded' | 'composed_quantity_unsupported': do not start checkout */ }
else await startCheckout({ door: 'cart', ..., items: frag.items.map(toDoorItem), storeBundles: frag.storeBundles });
```

Each entry is `{ items: [{ productSlug, quantity }], expectedTotalMinor }`. `expectedTotalMinor` is the server total the
cart showed; the dashboard re-prices the selection with the same function as the price route and refuses the order with
`bundle_price_changed` when its total differs (a rule changed or went draft between preview and pay), and with
`bundle_item_unsupported` for a subscription product, a variable product or a selection it cannot split into whole-cent
unit prices. A cart with no composed line returns unchanged and sends no `storeBundles` key (body bytes identical to
v1.10.0). A composed line whose quantity is not 1 is refused: a composition is one bundle.

**Deploy order.** A site may take v1.11.0 only after the dashboard deploy that carries the store-bundle checkout. An older
dashboard ignores the unknown `storeBundles` field, and the composed lines were removed from `items`: in a MIXED cart those
lines go uncharged (the order holds only the loose lines), and a composed-only cart arrives with empty `items` and is refused
with `cart_empty`. So the dashboard must ship first.

## v1.15.0: editable bundles and Requires

The dashboard sells a bundle the buyer can change (take out the items the owner marked removable, add the bundle's priced
extras) and lets the owner set "Requires" rules ("when this is in the cart, offer that one too"). This release is the cart
side. Dashboard contract: `docs/api/modules/products.md` ("Edited bundle price", "Requires") and `checkout.md` ("Editable
bundles"). The dashboard must carry all of it before a site takes this version; an older one ignores `bundleSlug`/`extras`
and would charge an edited bundle wrongly.

**Nothing changes for a site that never touches these.** A cart without a changed bundle sends byte-identical checkout and
prerequisites bodies, stored carts of every earlier shape load, and no new request is made.

### The cart line

```ts
composition?: {
  bundleSlug: string;
  includedItems: Array<{ slug: string; quantity: number }>; // an edited bundle: the items the buyer KEEPS
  editedBundle?: true;                                      // 1.15.0: this bundle was changed
  extraSlugs?: string[];                                    // 1.15.0: extras the buyer added (edited bundle only)
}
```

`includedItems` of an edited bundle is the **kept** list, not a removed list. That is exactly what the price route and checkout
take as `items`, and a kept list never needs the catalogue to be rebuilt (a removed list would silently keep an item the
owner adds to the bundle later; the kept list makes the server answer `bundle_selection_invalid` or a new total instead).
`editedBundle: true` is what routes the line to the edited-bundle price route and the `bundleSlug` checkout entry; an
earlier rule-priced composition has no such flag and keeps its path. A stored line that claims an edit (it carries
`editedBundle` or `extraSlugs`) but whose composition is malformed is **dropped from the cart on load**: reading it as the
ordinary bundle would quietly charge the whole price for what the buyer shortened, so the buyer sees the line gone and adds
the bundle again. Any other malformed composition loads as before (the line without it). `extraSlugs` is sent de-duplicated
everywhere (price route, checkout `extras`, prerequisites `bundles`): the server refuses a list that names a slug twice.

`useCart()` gains `setItemComposition(slug, composition | undefined, variantId?)`: it writes (or, with `undefined`, clears)
a line's composition. A missing line is added with quantity 1; an existing line keeps its quantity. An edited bundle is
sold one at a time: the checkout helpers refuse another quantity (`composed_quantity_unsupported`).

### Pricing a changed bundle

```ts
const { priceFor, isLoading, error } = useCartEditedBundlePrice(domain);
const entry = priceFor(item.slug, item.variantId);
```

`useCartEditedBundlePrice` is the sibling of `useCartBundlePrice` (which now skips edited lines and answers `not-composed`
for them). A cart with no edited line makes no request. The request is `POST /api/public/store/bundle-rules/price` with
`{ domain, bundleSlug, items: [{ productSlug, quantity }], extraSlugs? }` (`extraSlugs` only when there are some). `priceFor`
answers:

- `{ status: 'not-edited' }`: not an edited line, or no such line.
- `{ status: 'not-loaded' }`: pending, or the last attempt failed (fail open, like the other cart hooks). An edited line
  with no kept item sends no request and stays here: the site removes that line.
- `{ status: 'priced', result }`: `result` is `{ kind: 'whole' | 'edited', totalMinor, wholeTotalMinor, couponsApply,
  removedProductIds, lines }`. `totalMinor` is what checkout charges before any coupon and is the figure
  `expectedTotalMinor` carries. `kind: 'whole'` means nothing was removed.
- `{ status: 'refused', refusal }`: `refusal.code` is `bundle_selection_invalid` (`reason`, `ids?`), `bundle_edit_unavailable`
  (`wholeTotalMinor`), `product_unavailable` (`items`) or `unavailable` (`status`, `serverCode?`: every other 4xx answer, such
  as a 400 without a known code, 401/403, 404, 429 or the selling-module gate). Show it: for `unavailable` say the bundle
  cannot be bought as chosen right now. Never fall back to the whole bundle silently. A 5xx or a network failure stays
  `not-loaded` (fail open) and is asked again.

`refresh(slug, variantId?)` (returned beside `priceFor`) asks the server again for one line, past the 60 s cache, and makes
`priceFor` read `not-loaded` for that line until the answer lands, so a stale `expectedTotalMinor` is never sent. **Call it
after checkout answered `bundle_price_changed`**: the cart does not re-price by itself, and without it every retry would send
the old figure and be refused again.

`quoteEditedBundle({ apiBaseUrl, domain, bundleSlug, items, extraSlugs? })` is the same call as a plain function (resolves
to `{ status: 'priced' | 'refused', ... }`, rejects on a network failure). A site calls it **before the buyer confirms a
removal**, when nothing is in the cart yet, to show the new total (`totalMinor` against `wholeTotalMinor`) and whether codes
still apply (`couponsApply`).

### Coupons

An edited bundle's lines are outside the coupon base: `couponsApply: false`. Before the buyer confirms a removal, read
`couponsApply` from `quoteEditedBundle` (or `couponsExcludedForEditedBundle(entry)` on a cart entry) and say it. After the
change, `couponsAfterBundleEdit({ appliedCodes, items, editedPriceFor })` returns `{ stillFit, noLongerFit, reason,
changedBundleExcluded }`: a code still fits while some other line can take it; when the only lines left are changed or
rule-composed bundles every code is in `noLongerFit` and the site drops it with the reason instead of letting checkout refuse
it: `reason: 'only_changed_bundles'` when a changed bundle is among those lines ("codes do not apply to a changed bundle"),
`'only_composed_bundles'` when the cart holds only rule-priced composed bundles, which never took codes and which no edit of
the buyer's caused (word it "codes do not apply to bundles"). It is advisory: checkout validates every code again, and an edited line whose
price is not loaded never drops a code.

### Checkout

```ts
const frag = toStoreBundlesCheckoutFragment(cartItems, priceFor, editedPriceFor); // editedPriceFor from useCartEditedBundlePrice
if (!frag.ok) { /* 'price_not_loaded' | 'composed_quantity_unsupported' | 'edited_bundle_refused' (frag.slug, frag.refusal, frag.variantId?) */ }
```

An edited line becomes `{ items: <kept>, expectedTotalMinor, bundleSlug, extras? }` (`extras` left out when empty). Every
other cart sends the entries it always sent. The third argument is optional; an edited line without it is
`price_not_loaded`.

The checkout refusals are typed for the site (`@upgradeshop/cart/checkout`): `describeBundleRefusal(error)` returns, or `null`
for any other error:

- `{ kind: 'edit_unavailable', wholeTotalMinor, offers: ['buy_whole', 'take_out'] }` (409 `bundle_edit_unavailable`): the
  bundle can no longer be changed. Offer the whole bundle at `wholeTotalMinor` (`setItemComposition(slug, undefined)`) or
  taking the line out. Never switch silently: the removed item would come back unannounced.
- `{ kind: 'price_changed', totalMinor }` (409 `bundle_price_changed`, as before): show the new total and let the buyer
  confirm, call `refresh(slug, variantId?)` from `useCartEditedBundlePrice` (it does not re-price by itself; until the new
  answer lands the line is `not-loaded`, so nothing stale is sent), then retry.
- `{ kind: 'selection_invalid', reason?, ids? }` (400 `bundle_selection_invalid`): the cart door's closed body carries no
  `reason`; ask `quoteEditedBundle` for it, or take the line out.

`CheckoutErrorKey` and `CHECKOUT_ERROR_KEYS` gain `bundle_edit_unavailable` and `bundle_selection_invalid`: a site that keeps
a sentence per key needs two more. `CheckoutError` gains `wholeTotalMinor`, `reason` and `ids` (set only for those keys).

### Requires

`useCartPrerequisites(domain, buyerEmail?, options?)` now also reads `requiresMissing` (entries
`{ product, prerequisite, mayAlreadyOwn }`) and `requiresDependencies` (`{ product, prerequisite }`) off the same response, and
returns `requiresMissing`, `requiresAutoAdded` and `requiresDependencies` beside the hard ones. A response without them (an
older dashboard) reads as empty lists. Hard `missing`, `autoAdded` and `dependencies` behave exactly as before.

- **Request.** An edited bundle goes in `bundles: [{ slug, itemSlugs, extraSlugs }]` and its own line leaves `productSlugs`
  (a whole bundle in `productSlugs` would count as all of its items). A cart of only edited bundles sends `bundles` alone.
  Every other cart sends `{ domain, productSlugs }` (plus `buyerEmail` when given), the body it always sent.
  `buildPrerequisitesBody` builds it, for a site's server route.
- **Added once, with a notice.** A required product the cart lacks is added once at quantity 1, like a hard one, and listed in
  `requiresAutoAdded` (one entry per product that asked for it). Two products that need the same required product add it
  **once**, soft and hard alike. `mayAlreadyOwn: true` means the site did not prove who the buyer is: the notice says the
  buyer may already own it and can remove it. After a reload the reason is `requiresDependencies`, never `requiresAutoAdded`.
- **Declined list.** `useCart()` gains `declinedRequirements`, `declineRequirement(slug, requiredBy?)`, `allowRequirement(slug)`
  and `addRequiredItem(slug, requiredBy)` (what the hook calls). The cart stores, with itself, the declined list
  (`declinedRequirements`), the slugs a soft rule auto-added (`autoAddedRequirements`) and which products asked for each
  (`requirementLinks`); each key is written only when it holds something, so a cart stored earlier loads with empty ones and
  keeps its bytes. **Removing an auto-added required product (`removeItem`, or `updateQuantity` to 0) is itself the decline,
  recorded by the cart, whether or not the hook is mounted:** it is not added again, not after a reload, and `requiresMissing`
  leaves it out. A required product the buyer added or kept themselves is declined by the hook when the server reported it as
  in the cart and it then leaves the cart while the product that asked for it is still there (the hook must be mounted for
  that one; mount it in the cart and checkout). Only a required product that is itself a cart line, a bundle line or an
  edited bundle's extra is watched: a requirement satisfied by what is INSIDE a bundle has nothing the buyer could remove and
  is never declined. A declined entry lapses when no product that asked for it is left in the cart (an entry stored without
  that information lasts until the cart is empty); an emptied cart forgets the list. `clearCart` empties it; call it after a
  paid order so the next purchase starts fresh; adding the product with `addItem` takes it off the list. The list never
  applies to the hard `missing` path.
- **Proving the buyer (`contactId`).** The dashboard honours a `contactId` only on a request carrying the site's service key
  (`x-service-key`). **The key never reaches the browser, so only a server route of the site may send it.** A site that proves
  the buyer (a logged-in contact) points `options.endpoint` at its own server route. **That route takes the contact id from
  its OWN session and overwrites whatever `contactId` the body carries; it never forwards the browser's value.** A forwarded
  browser value, sent with the key, would let any visitor ask whether contact X owns product Y. The hook sends `contactId`
  **only when `endpoint` is set** (to the dashboard directly it would be ignored at best), and a site that does not need it
  simply leaves `contactId` out and lets the route add it. With proof, a "skip if owned" requirement the contact already
  bought is left out. If the route answers 401/403 to a request with a contact id, the hook asks once more without it, so the
  hard `missing` list is never emptied by a refused key.
- Checkout never refuses an order for a soft requirement, so a failure here costs only the suggestion.

### Limits worth knowing

- **A bundle's own hard parent is gated only at checkout.** The prerequisites route reads the hard `missing` rule from cart
  lines; a changed bundle travels as `bundles`, so a bundle product that itself has a hard parent is not reported missing
  here. Checkout still refuses it. Sites show the checkout refusal for that case.
- **Type changes to know about** (all in `types.ts`; `CartProvider` is the only producer, so only a site that builds its own
  `CartContextValue` value, in tests for instance, has to add them): `CartContextValue` gains the required members
  `declinedRequirements`, `declineRequirement`, `addRequiredItem`, `allowRequirement` and `setItemComposition`; `CartState`
  gains `declinedRequirements`, `autoAddedRequirements` and `requirementLinks`; `CartAction` gains five variants;
  `StoreBundlesCheckoutFragment` gains the failure `{ ok: false, reason: 'edited_bundle_refused', slug, variantId?, refusal }`
  (a site that switches on `reason` handles it; `StoreBundlesFragmentRefusal` lists the key too); `EditedBundleRefusal` gains
  `unavailable`; `CouponsAfterBundleEdit.reason` gains `only_composed_bundles`; `CartEditedBundlePriceEntry`'s hook gains
  `refresh`.

### What a site must render (one behaviour, one set of words)

Sites word these in their own language from the same source sentences, and every site shows all of them:

1. **Changing a bundle.** Items the owner marked removable have a remove control; extras can be added up to the owner's limit.
   Before confirming a removal the buyer sees the new total next to the whole-bundle total and, when `couponsApply` is false,
   "Discount codes do not apply to a changed bundle."
2. **A required product that was added for the buyer.** It is in the cart with the notice "Added because <product> needs it."
   (from `requiresDependencies`), with a remove control. When `mayAlreadyOwn` is true: "You may already have this. Remove it if you do."
3. **Removing a required product** is allowed and final: it is not added again. If other lines still need it the buyer is
   told once ("<product> works best with this. It stays out unless you add it back.") and `allowRequirement` plus `addItem` bring it back.
4. **A codes notice** when `couponsAfterBundleEdit` lists `noLongerFit`: "This code no longer applies to your cart." and the code is removed.
5. **A refused change at checkout:** `edit_unavailable`: "This bundle can no longer be changed. Buy the whole bundle for
   <wholeTotal>, or take it out." (two buttons); `price_changed`: "The price changed to <total>. Confirm to continue.";
   `selection_invalid`: "This selection is no longer available. Take it out or choose again." A price answer that is `refused` with
   `unavailable`: "This bundle cannot be bought as chosen right now. Take it out or try again later." (never a spinner).

Not proven here: nothing in this package has been run against the live dashboard; the tests that ship with it were written
without being run.

## Unreleased: attribution on the cart door

`StartCartCheckoutInput.attribution?: Attribution` (`{ first: Touch | null; last: Touch | null }`; `Touch` keys, all optional
strings: `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `gclid`, `fbclid`, `landing_path`,
`referrer_host`, `at`) is sent as `attribution` in the cart-door body when it is a plain object; absent, null, an array or
a primitive sends nothing. The body carries a fresh copy, never the caller's object: only the 10 `Touch` keys survive, only
string values, each cut to 200 characters; a touch that is not a plain object becomes `null`, and extra keys and nested
objects are dropped. A cyclic object, a BigInt or a throwing getter cannot break the checkout: the key is left out. The
dashboard sanitizes again on receipt, so every existing body keeps its bytes. The funnel door is unchanged (it keeps `utms`). Types
`Touch` and `Attribution` are exported from `/checkout` and `/checkout/server`. The dashboard must accept the field before a
site sends it.

## v1.14.0: affiliate link codes on the cart and funnel doors

`StartCartCheckoutInput.affiliate?: AffiliateLinks` (`{ first?: { code, at }, last?: { code, at } }`, the codes a visitor
arrived through with `?ref=<code>`) is sent as `affiliate` in the cart-door body. The body carries a fresh copy built by the
dashboard's own rules (`sanitizeAffiliateLinks`): only `first` and `last` are read, own keys only, a link is a plain object of
at most 8 keys; `code` is text of at most 80 characters that, trimmed, matches `^[A-Za-z0-9_-]{2,40}$`, sent in capitals;
`at` is strict ISO 8601 date-time text WITH a zone and real calendar parts, not more than 5 minutes ahead of the browser clock,
sent as `toISOString()`. A link that fails is dropped alone; with no usable link, or on a cyclic object, a BigInt or a throwing
getter, the key is left out and every existing body keeps its bytes. `StartFunnelCheckoutInput.affiliate?` (the funnels door, `POST /api/public/funnels/checkout`) takes the same field through the same sanitiser. Types `AffiliateLink` and
`AffiliateLinks` are exported from `/checkout` and `/checkout/server`. The dashboard already accepts the field at
`POST /api/public/checkout` (an unknown code answers like none).

## Course bundle pricing engine (U3, courses-bundles storefront spec)

`src/bundle-engine.ts` is a pure, framework-free client mirror of the
dashboard's server pricing (`evaluateBundleRules` +
`guardNonPositiveDiscount`) for a course bundle rule — see that file's own
header for the exact behaviour it reproduces (all four schemes, D1's
exact-count `fixed_price_per_tier`, D2's non-positive-discount/negative-total
suppression, rounding, ties) and the one deliberate, documented divergence
from the generic design reference it otherwise ports directly (a "gap" or
below-minimum selection on the primary offer never falls through to check
alternates — the storefront's own UX decision, not a server pricing rule).
All money is in MINOR units. Exports: `quoteOne`, `quote`, `next`,
`fixedQuote`, plus the `RuleOffer`/`FixedOffer`/`BundleOffer`/`CourseDetail`/
`CoursesById`/`Quote`/`Nudge`/`FixedQuote`/`Gap`/`EvaluationBasis` types.

Parity with the server is enforced by a shared golden fixture
(`tests/fixtures/bundle-pricing-golden.json`, sha256-pinned in
`tests/bundle-engine-golden.test.ts`), generated from and byte-identical to
the dashboard's own copy (`src/lib/store/__fixtures__/bundle-pricing-golden.json`,
`src/lib/store/__tests__/bundle-pricing-golden.test.ts`) — regenerate both
together, never one alone.

`useBundleOffer(url)` (`src/use-bundle-offer.ts`) fetches a single bundle
offer from the site's own route (contract:
`2026-09-27-course-bundles-storefront-and-pe-block.md`), holds the shopper's
`sel` (resetting on `url` change), and returns `{ status, currency, offer,
courses, alts, owned, sel, setSel, toggle, quote, next, loading, error,
presets, preset, setPreset, takePreset, buildOwn, undoChanges }`.
No UI, no React-DOM rendering — that's per site (courses-bundles spec, U4).

## Bundle builder presets (D8/D10, courses-bundles storefront spec Round 2, Unit R3)

Pure helpers in `src/bundle-presets.ts` for a rule offer's ready-made picks
("presets" — `offer.presets: OfferPreset[]`, `{ id, name, ids, swap }`),
mirroring the presets design reference's derived state and actions exactly
(`cowork/design-references/design_handoff_bundle_builder_presets/README.md`
"Derived state" / "Actions", `BundleBuilder.jsx`'s `BB_same` and the
`BundleBuilderBlock`'s `act`/`locked`/`pSel`/`mine`/`take`/`buildOwn`).
**A preset carries no price of its own (D10)** — every price shown for a
preset comes from `quotePreset`, which is the same `quote()` engine every
manual selection uses, never a second price path.

- `sameSet(a, b)` — set equality by membership, order-independent.
- `presetSelection(preset, owned)` — the preset's own selection with owned
  courses removed (`pSel` in the README: `preset.ids minus owned`).
- `presetOwned(preset, owned)` — the owned set to price the preset against
  (README "owned'"): `owned ∩ preset.ids` for a non-swappable preset, the
  full `owned` list for a swappable one.
- `derivePresetState({ presets, preset, sel, owned })` — `{ act, locked,
  pSel, mine }`, field-for-field per the README's "Derived state". `mine` is
  derived, never stored: editing a swappable pick's selection back to
  exactly the preset's own set makes it read as the preset again.
- `quotePreset(offer, alts, preset, owned, courses)` — the card/CTA price
  for a preset: `quote()` against `presetOwned(preset, owned)`.
- `resolveCheckoutSelection({ presets, preset, sel, owned, quote })` — the
  course ids to send to checkout (D10): a locked (non-swappable) preset
  sends `preset.ids` (owned included — the server prices the owned courses
  via the session contact); otherwise it's `quote.own` + `quote.picked` —
  the SAME combination `BundleBuilder.jsx`'s own CTA (`filled = [...q.own,
  ...q.picked]`) already uses, reused rather than re-derived, so there is
  exactly one rule for how owned ids get included in a checkout selection.

`useBundleOffer` wires these in: it fetches `offer.presets` (mirrored at
`BundleOfferResponse.presets` too, so a caller never has to narrow `offer`
to `RuleOffer` just to read them) and exposes `presets`, the controlled
`preset` (resets to `null` whenever `url` changes, alongside `sel`),
`setPreset`, and the README's three actions as functions: `takePreset(id)`
(take), `buildOwn()` (build your own — clears an untouched preset's `sel`,
keeps an edited/"mine" one), `undoChanges()` (only meaningful when the
current selection is "mine"; a no-op otherwise).

## Checkout (`@upgradeshop/cart/checkout`, `@upgradeshop/cart/checkout/server`)

Headless checkout logic for template-built sites (customer-websites-6f52). Behaviour only: no visual
components, no visitor words (every failure is a stable key the site words itself), no gateway name.
It talks only to the store/payments public API: `POST /api/public/checkout` and
`POST /api/public/funnels/checkout` in contract 2, `GET /api/public/checkout-settings`,
`GET /api/public/orders/[orderId]`. Every site value (`apiBaseUrl`, `domain`, return URLs, the
thank-you path) is a REQUIRED parameter with no default.

Two entries, because a function exported from a `'use client'` module cannot be called from a
Server Component:

- `@upgradeshop/cart/checkout/server` (no directive, no React): `getCheckoutCapabilities(domain, apiBaseUrl)`
  -> `{ available, installmentsMax, installmentRules }` (invalid rules are dropped, absent -> `[]`; call it in the product page to decide Buy server-side, no cart JS),
  `maxInstallmentsFor(total, capabilities)` (pure; `total` is the post-coupon, post-shipping order total in
  major units, rounded like the checkout door; no rules -> `installmentsMax`; with rules -> the rule with the
  HIGHEST `minAmount` the total reaches decides (ties: first in array order), with no cap by `installmentsMax`,
  and no rule reached -> 1; per-product limits are not known to the site, so it never offers more than this
  gateway-level number; also re-exported from `./checkout`, and a total that is not finite gives 1; it trusts its input),
  `buildCartDoorBody`, `buildFunnelDoorBody`, `CheckoutError`, `isCheckoutError`, `checkoutErrorKey`,
  `CHECKOUT_ERROR_KEYS` (includes `shipping_address_required`, a dashboard follow-up not yet emitted), and the types.
  A request slower than `timeoutMs` (default 5000) reads as not available.
- `@upgradeshop/cart/checkout` (`'use client'`): `startCheckout`, `getOrderForThankYou`,
  `useThankYouOrder`, `useLinkCoupon`, and re-exports of the errors, body builders and types (NOT
  `getCheckoutCapabilities`). Import errors/types from one entry; capabilities only from `./checkout/server`. Use `isCheckoutError(e)`,
  not `instanceof`, since each entry bundles its own copy of the class.

```ts
const r = await startCheckout({ door: 'cart', domain, apiBaseUrl, customer, items,
  successUrl, cancelUrl, thankYouPath, selectedInstallments });
// paid: ownership token stored in sessionStorage (by orderId) then location.assign(pay url)
// free: token stored, goes to `${thankYouPath}?orderId=...`. successUrl and thankYouPath name the same page.
```

- `selectedInstallments` is sent only when it is an integer above 1.
- A 200 that is not the closed v2 shape (missing field, negative total, empty currency, non-https pay url)
  is a `generic` error: no token stored, no navigation. The result is rebuilt from the contract's fields only.
  An unsafe `funnelNextUrl` does not fail the order: it becomes `null`.
- Errors: `CheckoutError.key` is one of `CHECKOUT_ERROR_KEYS`; `product_unavailable` also carries `items`
  (the failing slugs).
- Bundle refusals (new keys, also in `CHECKOUT_ERROR_KEYS`): `bundle_price_changed` (HTTP 409; `error.totalMinor?` is the selection's current total in minor units: re-show the price and let the buyer confirm) and `bundle_item_unsupported` (a product in the selection cannot be sold in a composed bundle). A 409 JSON body goes through the same mapping as any other refusal. Word the keys yourself.
- `getOrderForThankYou(orderId, { domain, apiBaseUrl, onPaid, onUpdate, signal, locale })` sends the stored token as
  `Authorization: Bearer` (never in a URL), polls every 4 s up to 12 requests while the status is not terminal
  (`paid`, `failed`, `cancelled`, `refunded`), ends a 429 in `not_received`, clears the token only after a
  terminal status, and calls `onPaid` only on `paid`. Inside a SAME-ORIGIN frame (`window.self !== window.top` and the top window's origin equals this page's, e.g. the pay pop-up's iframe landing on the thank-you page; a cross-origin top, or one whose read throws, counts as unframed and polls normally) it keeps the token and does not call `onPaid`, and `useThankYouOrder` makes no request and stays `confirming` until the top window reloads the page (otherwise the frame would clear the shared token and the top page would get the thin order) (clear the cart and the pending coupon there). An aborted
  run never clears the token and never calls `onPaid`. Without a stored token it returns the thin response.
  Payment message (v1.3.3): the order answer may carry `paymentState` and `paymentMessage` (the dashboard's buyer sentence,
  already translated; plain text, never HTML). `locale` (also an option of `useThankYouOrder`) is sent as `&locale=` so the
  sentence is in the page language; omitted, the dashboard uses the order's language. When polling ends in `not_received`
  and the latest answer had a non-null `paymentState`, the result also carries `paymentState` and (when non-empty)
  `paymentMessage`; the `state` values are unchanged and a result without a payment state has neither key. While
  `confirming`, `order.paymentMessage` is available on the latest order. The fields also ride the terminal `declined` result. The package never maps a state to text itself. The template, for `paymentState` `paid_not_applied` (payment received, not applied), shows its confirming heading plus the dashboard sentence in both `declined` and `not_received`, and no back-to-checkout button, because a second payment would be the risk.
- Slow watch (v1.9.0, customer-websites-d7d1 item 2): `useThankYouOrder` no longer gives up when the short poll above ends with the order still
  pending. Unless `keepWatching: false` is passed (default `true`), the hook returns `{ status: 'done', state: 'not_received', watching: true, ... }`
  and goes on checking on `SLOW_WATCH_GAPS_MS` (15 s, 30 s, 60 s, then 120 s x5): one request after each gap, at most 8 more
  requests over 705 s (about 11.75 minutes). If the order turns `paid` meanwhile, the result becomes `paid` and `onPaid` fires exactly once
  (the token is cleared as after a short-poll terminal status); `failed`/`cancelled` and `refunded` end it as `declined`/`refunded`; a 404 as
  `not_found`. When the 8 requests are used up the result is `not_received` again, without `watching` (the key is only present while
  the watch runs). While the tab is hidden (`document.visibilityState`) no request is made; on becoming visible it checks once at once (that
  check is one of the 8) and then the schedule resumes. Every request, a 429 included, uses one of the 8; a 429 is not a failure and also doubles the next gap only. Any other error likewise uses its slot
  and the watch goes on. Unmount or a changed `orderId` aborts it (no more requests, no `onPaid`). `keepWatching: false` is exactly the
  old behaviour (no `watching` key, no extra request). The package renders and says nothing: the page decides what `watching` looks like.
  Request budget per buyer, IP and order: short poll 12 + slow watch 8 = 20, under the orders route's 30 per 15 minutes.
  When the pay pop-up already ran its full 14 requests in the same 15-minute window, the total (34) can pass the route's 30
  (a reload adds up to 12 more); the route then answers 429, which the watch treats as a doubled gap, not a failure. Also exported:
  `watchOrderForThankYou(orderId, opts)` (the watch on its own; resolves `null` when aborted) and `SLOW_WATCH_GAPS_MS`.
- `usePayFrame({ orderId, payUrl, successUrl, cancelUrl, domain, apiBaseUrl, open, onCancelled, onClose, navigateTop })`
  (v1.3.0; its own entry `@upgradeshop/cart/checkout/pay-frame` since v1.3.1, `'use client'`, so a site loads it lazily with the pop-up) drives the payment pop-up, behaviour only: the component renders the iframe (`src=payUrl`,
  `ref={frameRef}`, `onLoad={onFrameLoad}`) and a Back button calling `close()`. On each iframe load a same-origin
  frame at `successUrl` (origin + path, trailing slash ignored) with `?orderId=` of this order navigates the TOP window
  to it; at `cancelUrl` it calls `onCancelled` (cart untouched); a cross-origin frame throws on read and is ignored.
  It also polls the order on its own schedule, `PAY_FRAME_POLL_GAPS_MS`: the first request at once, then gaps of
  4 s x5, 15 s x4, 45 s x4, i.e. 14 requests over 260 s (about 4.3 minutes), so the pop-up's 14 plus the thank-you
  page's 12 stay under the orders route's 30 per 15 minutes with room for one reload. `paid` navigates to
  `successUrl?orderId=`; a failed or cancelled status does nothing (the pay page shows its own error and may offer a
  retry) and polling goes on; a 404 or 429 ends it. The token is never cleared by the pop-up. A `message` is accepted only
  from the pay URL's origin AND from the iframe's own window (`event.source`), shaped
  `{type:"tus-payment", status:"paid"|"cancelled", orderId}` for this order. The first outcome wins (one navigation
  or one `onCancelled`); once it happened `close()` does nothing, so the form is not unlocked after a paid. A frame-load
  success navigates to `successUrl?orderId=` (never the frame's raw URL). Everything stops on close, on the first
  outcome and on unmount; setting `open` false then true starts a fresh session.
  `breakOutOfFrame()` (same entry) lets the cancel page escape a same-origin frame (no-op otherwise).
- `next` may carry an optional `display: "redirect"` (only that value passes through; any other value is dropped like every server extra);
  `startCheckout` still navigates to `next.url` exactly as before.
- `useLinkCoupon` follows the template's link-coupon recipe but does NOT clear the pending code after an
  auto-apply (a cancel-return re-applies it); the site clears it on remove, a manual apply and a paid thank-you.

### Several coupon codes (v1.5.0, DC13)

- `couponCode` stays the first applied code. `couponCodes?: string[]` on both doors lists ALL applied codes in applied order and
  is sent ONLY for 2 or more (one code keeps the exact body it always had; a pre-DC13 dashboard applies `couponCode`).
- `startCheckout` refusals `coupon_not_combinable` and `too_many_coupons` (new `CheckoutErrorKey`s, also in `CHECKOUT_ERROR_KEYS`)
  and the coupon keys `coupon_invalid` / `coupon_limit_reached` expose `error.couponCode?`, `error.conflictsWith?` and
  `error.coupons?` (the codes the server kept, `{code, discount}`). The server's sentence is still not carried: word the key yourself.
- `buildCouponValidateBody(codes, rest)` (pure, `./checkout`): one code gives `{ code, ...rest }`; 2 or more give
  `{ code: codes[0], codes, ...rest }` (max 5, blanks dropped, new code LAST as given).
- `parseCouponValidation(status, json, sentCodes)` (pure) reads the preview answer into
  `{ kind: 'ok', applied: { coupons: [{code, discount, allowCombining}], total, freeShipping } }`,
  `{ kind: 'refused', errorCode?, refusedCode?, conflictsWith?, message?, keep: [...] }` (`message` is the dashboard's sentence in
  the buyer's language, shown as text; `keep` are the coupons the dashboard kept) or `{ kind: 'unreachable' }` (status 0, 429 and
  above, non-JSON, or an answer off the contract: change nothing). The applied set is always the response's; a missing
  `allowCombining` reads as false; `refusedCode` is set only when the response names a code that was sent.
- `useLinkCoupon` uses both helpers internally; its options and `onApply` are unchanged.

## Tracking (`@upgradeshop/cart/tracking`)

Meta pixel conversion events for template-family sites (customer-websites-278d, v1.4.0; form kind, `content_type` and late consent in v1.6.0, customer-websites-d924). Plain
browser code: no React, no `'use client'`. It does not load the pixel; the site's own loader does,
only after consent. Every function returns `Promise<boolean>`: `true` only when `fbq` was actually
called, `false` for every drop (guard, declined, no consent within the hour, no `fbq`, a failed rule, already sent).

- `configureTracking({ hasConsent, hasDeclined? })`: each site calls it once with its own
  `hasAnalyticsConsent` (the cookie-consent provider does it). `hasDeclined` is optional: true when
  the visitor explicitly declined (a stored `"declined"`), as opposed to "not answered yet".
  **Fail closed:** until it is called nothing is ever sent. It also re-sends the events a previous
  page of this tab carried across a reload (see `persistPendingTracking`).
- `persistPendingTracking(): void`: call in every consent accept handler that reloads the page,
  after the consent value is saved and just before `window.location.reload()`. It never throws.
- `trackPurchase(order)`: `order` is `TrackableOrder`: `orderId`, `financialStatus`, `total`,
  `currency`, `paidAt`, `items[].productId`. Both `OrderThin` and a site's own order type fit.
- `trackLead(submissionId, formKind?)`: a Lead only with the dashboard's stored submission id.
  `formKind` is `LeadFormKind` = `'contact' | 'newsletter' | 'waitlist' | 'popup' | 'lesson' |
  'product'`, sent as Meta's predefined `content_category`. A missing or unknown kind sends `{}` (as
  before); a one-argument call is unchanged.
- `trackCompleteRegistration(key, memberId?)`: `key` is the once-per-browser key, e.g.
  `reg_course_<courseSlug>` or `reg_hub`.

```ts
configureTracking({ hasConsent: hasAnalyticsConsent });                 // once, in the consent provider
void trackPurchase({ orderId, financialStatus, total, currency, paidAt, items });  // order reached paid
void trackLead(result.submissionId);                                    // after /api/contact returned an id
void trackCompleteRegistration(`reg_course_${courseSlug}`, memberId);   // sign-up form accepted
```

**Rules (all enforced inside the module, so a call site is one line):**

- **Guard:** nothing inside a frame (`window.self !== window.top`) and nothing on a `/preview*` path.
- **Declined:** an event created while `hasDeclined()` is true returns `false` at once and is never queued.
  A decline at any time drops a waiting event too: `hasDeclined()` is re-read on every wake of the wait
  and again right before `fbq` (so an event created before `configureTracking`, or before the visitor
  declined, is never sent after a later accept); its stored copy is removed.
- **Wait (late consent):** otherwise the event waits up to **1 hour from its creation** until
  `hasConsent() && typeof window.fbq === "function"`, polling every 250 ms for the first 10 s and every
  2 s after. Past 1 hour it is dropped, unmarked. Waiting events sit in a module-level list built
  after the guard and the fired/in-flight checks (so a framed, `/preview` or already-fired event is never
  queued), at most **20**; the oldest is dropped (and stops waiting) when a 21st arrives. An event leaves
  the list when sent, refused or expired.
- **Across the accept reload:** `persistPendingTracking()` writes the waiting list to **sessionStorage**
  `tus:tracking:pending` (tab-scoped), a JSON array of `{ key, event, params, eventId, createdAt }`, only
  when `hasConsent()` is true and the list is not empty. **Nothing about a conversion is stored before the
  visitor has accepted.** `configureTracking()` reads it, drops malformed entries (event not one of
  Purchase / Lead / CompleteRegistration, params not an object, empty key, eventId not a string or null,
  createdAt not a finite number) and entries 1 h or older, and re-sends the rest through the same path
  (guard, consent at send time, fired-key and in-flight dedup; Purchase rules were checked at creation).
  An entry stays in sessionStorage until its send completes (sent or refused), so a second navigation
  before the pixel loads does not lose it; calling `configureTracking` twice does not double-send.
  The 1 h window is measured from the original event (the stored `createdAt`), not from the reload; a
  `createdAt` more than 10 min in the future is rejected. At flush a stored entry is dropped and removed
  when the visitor has declined (`hasDeclined()`), when the guard blocks the page (frame, `/preview`),
  or when it is already fired. `persistPendingTracking()` with consent and an empty list clears a stale
  stored list.
  Not covered: leaving or reloading before accepting, accepting in another tab. Purchase still recovers
  by reopening the thank-you page within 24 h of `paidAt`.
- **Consent is re-read at send time**, right before `fbq` is called. Withdrawn during the wait: dropped.
- **Marked only after `fbq` ran.** A dropped event marks nothing, so a later page load can still send
  it (a buyer who accepts on a reload-on-accept site's thank-you page is recovered this way).
- **Once per key per browser:** fired keys live in localStorage `tus:tracking:fired` (last 200 kept).
  Another browser or cleared storage can send the same key again.
- **Purchase only when** `financialStatus === "paid"`, `total` is a finite number `> 0`, `currency` is
  a 3-letter code (sent upper-case, from the order, never a site default), and `paidAt` is present and
  at most 24 h old (a `paidAt` up to 10 min in the future counts as age 0; null fails closed).
  `value` = `total`. `content_ids` and `contents` come only from items with a non-null `productId`
  (quantity defaults to 1); with none, both are omitted. `content_type: 'product'` is sent exactly when
  `content_ids` is. No `num_items`. Free orders and trials send nothing.
- **eventIDs:** Purchase `purchase_<orderId>`, Lead `lead_<submissionId>`, CompleteRegistration
  `reg_<memberId>` only when a `memberId` is passed (otherwise none; never a random id). Purchase and
  Lead use the same string as their fired key. Lead and CompleteRegistration send no value or currency.
- An empty `orderId`, `submissionId` or `key` sends nothing.

The 24 h gate narrows a re-count from another browser; it does not close it. Owner-facing behaviour,
per-site call points and gaps: `wiki/customer-websites/meta-pixel-conversion-events.md`.

## Under-construction gate (`@upgradeshop/cart/site-gate`, v1.7.4)

Spec: `knowledge/cowork/lead/plans/2026-10-31-websites-o-p-under-construction-and-sign-in-problems-SPEC.md` (D2-D5).
The dashboard decides whether a site is "under construction"; this entry is the site-side gate that asks it and
answers visitors with a 503 coming-soon page. It is a presentation and search signal over already-public content,
**not access control**.

Two entries (the server one must stay free of React and `'use client'`, a middleware imports it):

- `@upgradeshop/cart/site-gate` (server, `next` is a peer): `siteGate(req, { domain, platformUrl, extraSkip?, fetchImpl?, rewriteRequestHeaders?, deployedHidden? })`
  -> `Promise<Response | null>`; `thankYouSkip(path | paths[], enabledLanguages)`; `isSiteGateSkipped(pathname)`;
  types `SiteGateOptions`, `SiteGateAnswer`, `SiteGateView`, `SiteGateVariant`.
  (`__resetSiteGateForTests`, `__siteGateCacheSizes` are test helpers.)
- `@upgradeshop/cart/site-gate/client` (`'use client'`): `SiteGateBar`, `PreviewPill`.

```ts
// middleware.ts / proxy.ts: first thing in the handler (after a private-folder 404 where the site has one)
const gated = await siteGate(req, {
  domain: SITE_DOMAIN,
  platformUrl: PLATFORM_URL,
  extraSkip: thankYouSkip('/checkout/thank-you', ENABLED_LANGUAGES), // the site's OWN thank-you path
});
if (gated) return gated;
```

`null` means "not gated, carry on" (mode off, a skipped path, no answer known yet on a site that was not deployed hidden,
or any error inside such a site: the body is wrapped). The handler therefore must be `async`.

**Skipped, at segment boundaries only** (`/api` and `/api/x` yes, `/api-docs` no): `/api`, `/_next`, `/preview`,
`/brand-icon`, `/d`, `/l`, `/robots.txt`, `/sitemap.xml`, any path whose LAST segment has a file extension
(`/x/file.ext`; `/products/x.y/z` is gated), plus `extraSkip`. **`/site-coming-soon` is NOT skipped:** it is gated like any
page (mode on: the visitor rewrite or the team view, always with clean request headers; mode off: a plain 404 `no-store`),
so it never renders in public with the mode off and forged `x-tus-uc-*` headers never reach it.
`/cart`, `/checkout`, `/login`, `/verify` stay gated. `thankYouSkip` matches the path (or any of several, e.g. add
`/checkout-thank-you`), with or without a trailing slash, behind an optional language prefix (codes regex-escaped),
and anything below it; `<path>-x` is gated.

**Dashboard call:** `GET {platformUrl}/api/public/site-gate?domain=<domain>` with optional `x-tus-site-pass` /
`x-tus-site-preview` headers, built from scratch (the incoming request's headers are never copied). Contract
`{ on, view: 'visitor'|'team'|'preview', variant: 'centered'|'split'|'banner', businessName }`; `{ on: false }` is enough
when off (an older dashboard sends no `known` key: a plain `{ on: false }` is a known "off"). **No answer** (never written to the
cache, never overwrites the last known answer, next attempt after the 5 s backoff) is any of three kinds: (1) unreachable:
non-2xx, 429, 503, timeout of 1 s, network error; (2) a bad shape or malformed body; (3) `{ on: false, known: false }`, the
dashboard answering that no account has this address. A 2xx with a valid body that does not carry `known: false` is a
**known** answer.

**Cache:** one 5 s TTL keyed `(domain, sha256(token)|"")`. Tokenless answers: after the TTL the refresh is awaited (1 s timeout), so a change takes effect within 5 s; backoff,
in-flight dedupe, last-known kept through any outage (held outside the LRU so a flood of tokens cannot evict it).
Token answers: valid for one TTL only, bounded LRU (64), negative answers cached. Only a 2xx with a valid body writes.
With a known last answer (on or off) a tokenless request is served from it through any outage, however long. Tokens are shape-checked (base64url, max 1024 chars)
before any forward, and token-bearing forwards are capped per process (5 burst, 5 per second); overflow = no answer of its own.

**Cold start (no known answer at all), `deployedHidden` (v1.16.0):** `siteGate(..., { deployedHidden: true })` is the site's own env
setting (only exactly `true` counts; the package reads no env, saves no file, and stays edge-safe: memory only). Until the
dashboard has given a known answer, a site that is not deployed hidden is served OPEN and a site deployed hidden shows the
coming-soon view (503, `Retry-After`, `no-store`, variant `centered`, empty business name, the `rewriteRequestHeaders` hook
applied). This holds for every request, with or without cookies or a `?tus_preview=` link. A token-bearing request with no answer of
its own (outage, 429, unknown address, over the per-process cap) first takes the TOKENLESS answer for the domain (fetched through the
same 5 s clock and shared in-flight call when not known yet): known on = visitor view, known off = open, still none = the rule above.
So junk tokens over the cap never open a hidden site whose mode the dashboard can still tell, and a live site never shows coming soon
because of an outage. The token cookies are kept. Worst case 2 s (the token call and the tokenless call may each wait the 1 s
timeout); each waits at most once per 5 s backoff window, the tokenless one per domain, the token one per token. Errors inside and a missing `domain` / `platformUrl` give open on a site not deployed hidden;
on a hidden one they count as no answer (the last known answer decides, else coming soon; a plain 503 when even that page cannot be built). The skip list and `extraSkip` always come
first (a thank-you page stays reachable; a throwing `extraSkip` on a hidden site counts as "not skipped"). A direct request of
`/site-coming-soon` keeps its rule: plain 404 when the site is open, the visitor rewrite when coming soon is shown. The failure
log line says which: "serving the last-known answer", "no answer known yet, the site is served OPEN", "no answer known yet, the
site was deployed hidden: coming soon is shown", and for an unknown address "the dashboard answered, but no account has the address
<domain>" (same rate limit: one, then at most one per 5 min; a token is never logged).

**Responses**

| Case | Response |
|---|---|
| visitor, mode on | `rewrite` to `/site-coming-soon`, status 503, `Retry-After: 3600`, `Cache-Control: no-store`; request headers `x-tus-uc-variant`, `x-tus-uc-business-name` (url-encoded) for the render route; no noindex |
| valid `?tus_preview=<token>` | 302 to the same URL without the param, sets `__Host-tus_site_preview` (httpOnly, Secure, Lax, Path=/, session), `no-store`, `Referrer-Policy: no-referrer`. Invalid/turned-off: visitor 503, no cookie |
| team (`__Host-tus_site_pass`, set by the site's `/api/site-pass`) or preview cookie | `NextResponse.next()` with `Cache-Control: private, no-store` and the readable cookie `tus_site_view=team\|preview` (30 s, refreshed on each gated request; expired by the gate when the mode is off) |
| `?tus_view=visitor` | visitor view for a team member (narrows only; the token is not forwarded) |
| mode off | `null` |

A cookie is deleted only on a definitive 2xx "invalid" answer, never on a timeout, 429, 5xx, bad body, unknown address or the
last-known fallback. Incoming `x-tus-site-*` and `x-tus-uc-*` request headers are stripped on every response the
gate builds (the `null` path cannot rewrite the request).

**Visitor-rewrite headers:** `siteGate(..., { rewriteRequestHeaders: (req) => ({ 'x-tus-language': lang }) })` adds request
headers to the visitor rewrite (so a multilingual site's `<html lang dir>` is right on the coming-soon page, which
returns before the site's own language handling). It runs after the gate strips `x-tus-site-*` / `x-tus-uc-*`, can never
override `x-tus-uc-variant` / `x-tus-uc-business-name`, and a throw is ignored. `cleanGateRequestHeaders(headers)` is the same
strip for a site's own pass-through request headers.

**Banner ink:** the dashboard answer may carry `bannerInk: "dark"|"light"` (default `light`); the visitor rewrite sets the
request header `x-tus-uc-banner-ink` next to `x-tus-uc-variant` (the hook cannot override it; the render route reads it
like the other two). The direct-request 404 guard also covers a language prefix (`/he/site-coming-soon`).

**Render route contract:** `/site-coming-soon` reads the variant and the business name ONLY from the request headers the gate
sets (`x-tus-uc-variant`, `x-tus-uc-business-name`), treats them as untrusted text, and wraps `decodeURIComponent` of the
name in try/catch (empty name on failure). Cookie lifetimes: `__Host-tus_site_preview` session; `__Host-tus_site_pass` set by
the site's route (pass expiry); `tus_site_view` 30 s. The 302 location takes its protocol from `x-forwarded-proto` (else `nextUrl`) and its host from
`x-forwarded-host` / `host` ONLY when that equals `domain` (case-insensitive, port stripped); otherwise it is `domain` itself. A token answer is never served past 5 s: a failed refresh drops it.

**Client:** `<SiteGateBar text visitorViewLabel settingsLabel settingsUrl />` (team: slim charcoal sticky bar, gold dot;
"view as visitors" link = current URL + `tus_view=visitor`) and `<PreviewPill text />` (preview guests, bottom-start).
Words come from the site. Both read `tus_site_view` after mount and render nothing on `/preview*` or inside an iframe.
Inline styles with logical properties (RTL needs nothing). While the bar shows it publishes its measured height as
`--tus-site-gate-bar-h` on `<html>` (ResizeObserver; removed on unmount or when no bar renders). A site with a fixed header
offsets it with `top: var(--tus-site-gate-bar-h, 0px)`.

## Cookie consent: drawing your own banner (`@upgradeshop/cart/consent`, v1.8.0)

Headless: the package keeps the rules (region, storage, re-ask, loaders, withdrawal, cart events) and draws nothing.
The site draws its own banner, settings panel and footer link from `useConsent()`. It is a subpath of this package on
purpose: it registers with the same `@upgradeshop/cart/tracking` instance your cart events call, so Purchase and Lead
fire only while MARKETING is on. Spec: `knowledge/cowork/lead/plans/2026-11-09-websites-cookie-consent-SPEC.md` (D1-D8).

```tsx
import { CookieConsentProvider, useConsent, useCookieSettingsLink, useConsentScripts } from '@upgradeshop/cart/consent';

<CookieConsentProvider
  storageKey="camoflash-cookie-consent"          // REQUIRED: the key the site's old banner used
  legacyAcceptedMeans={['analytics', 'marketing']} // REQUIRED: what the old banner asked
  config={snapshot}                                // server snapshot, see below
  dashboardUrl="https://app.upgradeshop.ai"       // for the region call; absent = no call, ask first
  hasNoticeWords                                   // true only if the site ships its own Notice words
>
```

`config` = `{ regions: { europe, israel, rest }: 'ask' | 'notice', privacyPath, categoriesInUse: ('analytics' | 'marketing')[], googleAnalyticsId?, metaPixelId?, embeds? }`
(the dashboard `website-config` `cookieConsent` block plus the GA and pixel ids).

`useConsent()` returns `{ ready, active, mode: 'ask' | 'notice', categories, choices, bannerOpen, settingsOpen, privacyPath, gpc, country, isUS, embeds, acceptAll, declineAll, save(choices), openSettings, closeSettings }`.
`categories` are the categories that have a tool in use: draw one switch each. `choices` is what may run right now.
`useCookieSettingsLink()` returns `{ visible, open, isUS }` for the footer link (no markup; `visible` is false where there is no banner; `isUS` says which label to draw).
`useConsentScripts(items)` injects the public site scripts (`{ placement, content, category }`; placement `head`, `body_start` or `body_end`, the camelCase `bodyStart`/`bodyEnd` also accepted; an item without `id` is keyed by a hash of placement + content, so it injects once per page) whose category is allowed
(`necessary` always, a null category counts as marketing); `injectConsentScripts` is the same without a hook.

### What it does

- **Region.** In the browser: `GET <dashboardUrl>/api/public/visitor-geo`, cut at 1.5 s, the answer kept in `sessionStorage` for the visit
  (one call per visit). Europe = EU 27 + IS, LI, NO + GB + CH; `IL` = israel; any other country = rest. Unknown country, a failed, blocked
  or timed-out call = **ask first** with the snapshot's categories, and the banner still draws. `ready` turns true when the answer (or its failure) is in.
- **Staging country override.** A page URL with `?ck_country=<CC>` (2 ASCII letters; anything else is ignored) is forwarded as `?ck_country=<CC>` on the visitor-geo call and the `sessionStorage` cache is neither read nor written, so countries can be switched while testing. The dashboard honours it only when its `USE_STAGING_DOMAINS` is `"true"`; production ignores it.
- **`active`** = at least one category in use, not inside an iframe, not on `/preview*`, and (Notice mode) the site supplied notice words.
  When `active` is false draw nothing and render no footer link.
- **Storage** at `storageKey`: `{ mode, asked, choices: { analytics, marketing }, at }`. An old `"accepted"` turns on exactly the categories in
  `legacyAcceptedMeans` (the rest off); an old `"declined"` turns all off; both count as asked for exactly those categories.
- **Re-ask.** The banner shows again only for a category in use that is not in `asked`, or when the stored mode was Notice and this visit is Ask.
  An older explicit off stays off. In an Ask region nothing new runs until the visitor answers (a stored Notice choice does not carry over to an Ask region).
- **Notice mode.** The tools run from the first visit unless the stored choice turned them off; `bannerOpen` is still true until the visitor presses OK (`save({})`, never `acceptAll()`: that would turn back on a category the visitor switched off).
- **Loaders.** Meta Pixel (autoConfig off before init, nothing on `/s/*`, `/g/*` or a page whose query carries such an address), Google Analytics (gtag) and site scripts run only while their category is allowed.
- **Capability pages.** No site scripts (not even `necessary`), no pixel and no GA on an address that is a secret or carries one.
  - **Paths** (a language prefix is allowed, the path is also checked percent-decoded): `/s/<id>` and `/g/<code>` (Forms Pro result and group join), `/d/<shortCode>` (bearer download link), `/book/(g|cancel|reschedule)/<token>` (booking guest links), `/result` (its emailed link carries a one-time `#claim=` secret). `/verify`, `/thank-you` and `/book/<service>` with no secret are ordinary pages.
  - **Query parameters:** `booking` (booking-resume token), `t` (guest-link token of `/appointment?a=move|cancel&t=<token>`, also the emailed order link), `token` (`/verify` magic link, `/set-password`, `/api/download`), `p` (`/pay/order/<id>?p=<pay token>`), `code` (one-time / by-email lookup code), `email` (by-email order lookup: personal data, never sent to tools), any `*handoff` (`portal_handoff`, `visit_handoff`: one-time sign-in codes), and any value that holds a capability address (`/s/<32 hex>`, `/g/<32 hex>`). `orderId` is deliberately NOT one: the thank-you URL always carries `?orderId=`, and the pixel has to load there or no Purchase is ever sent. **A site must not use `?code=`, `?p=`, `?token=` or `?email=` on marketing links** (use `?coupon=` for coupons): those pages are never tracked.
  - **Referrer.** After a same-origin capability address (e.g. `/verify?token=...` or `/pay/order/<id>?p=...`, then a link or redirect to a normal page) `document.referrer` still holds that address, and gtag (`page_referrer`) and fbevents (`rl`) would send it. Before the pixel, GA or any site script loads, the package shadows `document.referrer` with `origin + '/'` (`shieldCapabilityReferrer`, idempotent). Only when it actually changed the referrer does it also pass that value as `page_referrer` on GA's `config` and each `page_view`; otherwise no `page_referrer` key is sent and gtag keeps its own referrer handling. A cross-origin or ordinary referrer is left as is. Residual: a script hardcoded in a site layout, outside the consent loaders, is not shielded.
  - **Navigation.** Scripts are re-evaluated when the path changes. GA runs with `send_page_view: false` and the package sends each `page_view` itself (load and every route change, never on a capability page; `page_location` never carries the hash). The Meta Pixel is loaded with `fbq.disablePushState = true`, so it never tracks history changes itself; the package sends its `PageView` on load and on each route change off capability pages. The package wraps `history.pushState` / `replaceState` once: when a tool or site script was loaded and the TARGET is a capability address, it does a hard navigation (`location.assign`) instead of the history change, so no tool ever sees the address; with nothing loaded the navigation stays soft. Residual: a back/forward (`popstate`) into a capability address cannot be cancelled, so the address is already current when the package reloads the page; a script that reads `location` in that instant, or a tool that reacts to `popstate` itself, can still see it.
- **Global Privacy Control.** When `navigator.globalPrivacyControl === true`, Analytics and Marketing are off for that visitor in every region (Ask and Notice), whatever is stored: `gpc` is true, `choices` are off, `bannerOpen` is false (only Necessary is left, so nothing is asked), and no GA, Meta Pixel or analytics / marketing / null-category site script loads (`necessary` scripts still do). A stored "on" is overridden; both categories' cookies are cleared once, with no reload (nothing was started in this page). `save()` / `acceptAll()` / `declineAll()` write nothing, change nothing stored and trigger no reload; they only close the settings panel, so the visitor's earlier choice (or no choice) applies again once GPC is off. The settings panel still opens from the footer link (`visible` stays true): draw the Analytics / Marketing switches off and `disabled` when `gpc` is true, with one site-word line saying the browser asked not to be tracked. Cart events see marketing off and declined.
- **US label.** `country` is the resolved country and `isUS` is true only for `US` (unknown or failed call = false). When `isUS`, the settings control (footer link and the banner's settings link) reads "Do not sell or share my info" (a site word) instead of "Cookie settings". Region group stays `rest`.
- **Cookie domain (v1.16.1).** On a platform host (`*.upgradeshop.ai`) GA's `config` carries `cookie_domain` = that host, so `_ga` / `_ga_<id>` stay on the site and never ride on the dashboard's requests via the shared `.upgradeshop.ai`; before gtag.js loads, `expireSharedGaCookie(gaId)` expires only this site's own `_ga_<id>` left on `upgradeshop.ai` / `.upgradeshop.ai` by older versions (never `_ga`, `_gid`, `_fbp`, `_fbc`, never on `app.upgradeshop.ai` / `app.staging.upgradeshop.ai`). Any other host keeps gtag's `auto` (no `cookie_domain`), so www, the apex and checkout subdomains of a custom domain share one visitor. The pixel is unchanged: fbevents.js was seen writing no `_fbp` on a platform host, so nothing is seeded.
- **Withdrawal.** Any category going from on to off clears its cookies on the host and parent domains (analytics `_ga`, `_ga_*`, `_gid`; marketing `_fbp`, `_fbc`) and reloads the page.
- **Cart events.** Purchase, Lead and CompleteRegistration use `configureTracking` with `hasConsent` = marketing allowed and `hasDeclined` = marketing explicitly declined.
- **Notice words guard.** A Notice banner without its own words is refused: when the visitor's mode is `notice` and `hasNoticeWords` is not true, the provider is inactive
  (`active=false`, no banner, no loader runs) and logs one `console.error`. Ask-region visitors are unaffected.
- No floating button. The only ways back are the footer "Cookie settings" link (`useCookieSettingsLink`) and the banner's own settings link.

### Rules for the banner you draw (tests on the site must assert them)

- **Ask mode: Decline equals Accept.** "Accept" and "Decline" sit on the same row and have the same size (same Brand Hub size, the same prominence). The site's test renders the
  ask banner and asserts both buttons share a row and `data-btn-size`. A third "Cookie settings" link and the privacy link are allowed beside them.
- **Notice mode:** a short notice that says plainly what is measured, an OK button, and a **Cookie settings control that is a real, visible button or link at least the size of the notice text** (not an icon, not smaller text). No Decline button.
- **Words.** Ask, Notice and per-category words are the site's own site words in every language it serves; never reuse the Ask words for a Notice banner.
- **`storageKey` and `legacyAcceptedMeans` are set per site** from what its old banner stored and asked: template and howhippie = `['marketing']` (pixel only); Camoflash, HIC and bomdia.upgradeu.ai = `['analytics', 'marketing']`; honeydew and new Bomdia are confirmed by their seats from their live banner words.

### Embeds: Google Maps ask-first decision (`useEmbedConsent`, v1.12.0)

Headless, like the rest of the consent entry: the package decides, the site draws the map or its "Show map" face.

- `config.embeds?: 'europe_ask' | 'always_load'` (type `EmbedsMode`, guard `isEmbedsMode`). Absent or any unknown value = `europe_ask`.
- The consent entry is a `"use client"` module, so server code (a layout's config fetch) may import only its TYPES; check the two `embeds` values inline there instead of calling `isEmbedsMode`.
- `embedAskFirst(embeds, country): boolean` (pure): `always_load` is false; otherwise true for a European visitor and for an unknown country, false for Israel and the rest of the world.
- `useEmbedConsent(editing: boolean): 'load' | 'ask' | 'pending'`:
  - `editing === true` is `'load'`. Pass the template's own `useIsEditing()`. The package never tests for a frame or /preview in this decision.
  - Outside a `CookieConsentProvider` it is `'ask'`.
  - Inside, on the server, before mount, or while the country is not resolved it is `'pending'`. A site framed by a foreign page never resolves its country, so it stays `'pending'`: draw the same face as `'ask'`, without the "loads only when you click" line.
  - Once the country is resolved it is `'ask'` or `'load'` from `embedAskFirst`.
- It works with no banner on the site (no category in use). `useConsent()` also returns `embeds`; nothing else about the banner changed.

```tsx
const state = useEmbedConsent(useIsEditing()); // 'load' draws the iframe; 'ask' / 'pending' draw the face
```

## Development

```bash
npm install
npm test          # vitest run
npm run test:watch
npm run build      # tsup — dist/ is committed (GitHub package installs read it directly)
```

No database, no branches — this is a plain npm package, versioned in
`package.json` and consumed by other repos via git-ref pin, never via a
registry.
