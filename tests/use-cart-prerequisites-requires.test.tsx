// "Requires" and changed bundles (v1.15.0) in useCartPrerequisites: the request bodies, soft auto-add once, the declined
// list stored with the cart, and the hard path unchanged.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React from 'react';
import { CartProvider, useCart } from '../src/cart-context';
import { useCartPrerequisites, buildPrerequisitesBody } from '../src/use-cart-prerequisites';

const sum = (slug: string, id = slug) => ({ id, name: slug, slug, price: 10, images: [] });
const PRODUCT = sum('product-a');
const REQUIRED = sum('required-x');
const HARD_PARENT = sum('hard-parent');

function wrapper(storageKey: string) {
  return function W({ children }: { children: React.ReactNode }) {
    return <CartProvider storageKey={storageKey} apiBaseUrl="https://api.test">{children}</CartProvider>;
  };
}
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const bodiesSent = () => vi.mocked(fetch).mock.calls.map((c) => (c[1] as { body: string }).body);
// Last element without `.at(-1)` (the package's lib is ES2020).
const lastBody = () => { const all = bodiesSent(); return all[all.length - 1]; };
const harness = (domain: string, opts?: Parameters<typeof useCartPrerequisites>[2]) => () => ({ cart: useCart(), prereq: useCartPrerequisites(domain, undefined, opts) });

beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('request bodies', () => {
  it('a cart without an edited bundle sends the literal body it always sent', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    const { result } = renderHook(harness('rq-bytes.test'), { wrapper: wrapper('rq-bytes') });
    act(() => { result.current.cart.addItem('product-b', 1); result.current.cart.addItem('product-a', 2); });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(lastBody()).toBe('{"domain":"rq-bytes.test","productSlugs":["product-a","product-b"]}');
  });

  it('a rule-priced composed line stays in productSlugs, exactly as before', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    localStorage.setItem('rq-rule', JSON.stringify([{ slug: 'set', quantity: 1, composition: { bundleSlug: 'set', includedItems: [{ slug: 'cap', quantity: 1 }] } }]));
    renderHook(harness('rq-rule.test'), { wrapper: wrapper('rq-rule') });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(lastBody()).toBe('{"domain":"rq-rule.test","productSlugs":["set"]}');
  });

  it('an edited bundle travels as bundles (kept items and extras) and leaves productSlugs', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    localStorage.setItem('rq-edit', JSON.stringify([
      { slug: 'tee', quantity: 1 },
      { slug: 'duo', quantity: 1, composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 3 }, { slug: 'cap', quantity: 1 }], editedBundle: true, extraSlugs: ['gift-card'] } },
    ]));
    renderHook(harness('rq-edit.test'), { wrapper: wrapper('rq-edit') });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(JSON.parse(lastBody())).toEqual({
      domain: 'rq-edit.test',
      productSlugs: ['tee'],
      bundles: [{ slug: 'duo', itemSlugs: ['cap', 'mug'], extraSlugs: ['gift-card'] }],
    });
  });

  it('a cart of an edited bundle only sends no productSlugs at all (the route accepts bundles alone)', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    localStorage.setItem('rq-only', JSON.stringify([
      { slug: 'duo', quantity: 1, composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 1 }], editedBundle: true } },
    ]));
    renderHook(harness('rq-only.test'), { wrapper: wrapper('rq-only') });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const body = JSON.parse(lastBody());
    expect(body).toEqual({ domain: 'rq-only.test', bundles: [{ slug: 'duo', itemSlugs: ['mug'], extraSlugs: [] }] });
    expect(body).not.toHaveProperty('productSlugs');
  });

  it('contactId is sent only when given, and `endpoint` redirects the request to the site route', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    const { result } = renderHook(harness('rq-contact.test', { contactId: 'c-1', endpoint: '/api/site/prerequisites' }), { wrapper: wrapper('rq-contact') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/site/prerequisites');
    expect(bodiesSent()[0]).toBe('{"domain":"rq-contact.test","productSlugs":["product-a"],"contactId":"c-1"}');
  });

  it('a contactId without an endpoint is never sent (it would only be ignored, or read as an ownership probe)', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    const { result } = renderHook(harness('rq-contact-noendpoint.test', { contactId: 'c-1' }), { wrapper: wrapper('rq-contact-noendpoint') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://api.test/api/public/cart/prerequisites');
    expect(bodiesSent()[0]).toBe('{"domain":"rq-contact-noendpoint.test","productSlugs":["product-a"]}');
  });

  it('a site route that refuses the proof (403) is asked once more without the contact id, and the hard list survives', async () => {
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const body = JSON.parse((init as { body: string }).body);
      if (body.contactId) return { ok: false, status: 403, json: async () => ({}) } as Response;
      return ok({ missing: [{ product: PRODUCT, prerequisite: HARD_PARENT }] });
    });
    const { result } = renderHook(harness('rq-403.test', { contactId: 'c-1', endpoint: '/api/site/prerequisites' }), { wrapper: wrapper('rq-403') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(result.current.cart.items.some((i) => i.slug === 'hard-parent')).toBe(true));
    // One request with the proof, refused; every later one (the retry, and the re-ask after the hard parent was added) goes without it.
    const bodies = bodiesSent().map((b) => JSON.parse(b));
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    expect(bodies[0].contactId).toBe('c-1');
    expect(bodies.filter((b) => 'contactId' in b)).toHaveLength(1);
    expect(result.current.prereq.error).toBeNull();
    expect(result.current.cart.items.find((i) => i.slug === 'hard-parent')?.quantity).toBe(1);
  });

  it('buildPrerequisitesBody keeps the key order and omits what is empty', () => {
    expect(JSON.stringify(buildPrerequisitesBody({ domain: 'd', productSlugs: ['a'] }))).toBe('{"domain":"d","productSlugs":["a"]}');
    expect(JSON.stringify(buildPrerequisitesBody({ domain: 'd', productSlugs: ['a'], buyerEmail: 'x@y.z' }))).toBe('{"domain":"d","productSlugs":["a"],"buyerEmail":"x@y.z"}');
    expect(JSON.stringify(buildPrerequisitesBody({ domain: 'd', productSlugs: [], bundles: [{ slug: 'b', itemSlugs: [], extraSlugs: [] }], contactId: 'c' }))).toBe(
      '{"domain":"d","bundles":[{"slug":"b","itemSlugs":[],"extraSlugs":[]}],"contactId":"c"}',
    );
  });
});

describe('the same edited cart gives the same selection in every body', () => {
  it('prerequisites bundles, price body and checkout entry name the same bundle, items and extras', async () => {
    const { toStoreBundlesCheckoutFragment } = await import('../src/store-bundles-checkout');
    const { quoteEditedBundle } = await import('../src/use-cart-edited-bundle-price');
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [], kind: 'edited', totalMinor: 4340, wholeTotalMinor: 5000, couponsApply: false, removedProductIds: [], lines: [] }));
    const composition = { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 3 }, { slug: 'cap', quantity: 1 }], editedBundle: true as const, extraSlugs: ['gift-card'] };
    localStorage.setItem('rq-agree', JSON.stringify([{ slug: 'duo', quantity: 1, composition }]));
    renderHook(harness('rq-agree.test'), { wrapper: wrapper('rq-agree') });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const prereqBundle = JSON.parse(bodiesSent()[0]).bundles[0];

    await quoteEditedBundle({ apiBaseUrl: 'https://api.test', domain: 'rq-agree.test', bundleSlug: composition.bundleSlug, items: composition.includedItems, extraSlugs: composition.extraSlugs });
    const priceBody = JSON.parse(bodiesSent()[1]);

    const frag = toStoreBundlesCheckoutFragment(
      [{ slug: 'duo', quantity: 1, composition }],
      () => ({ status: 'not-composed' }),
      () => ({ status: 'priced', result: { kind: 'edited', totalMinor: 4340, wholeTotalMinor: 5000, couponsApply: false, removedProductIds: [], lines: [] } }),
    );
    if (!frag.ok) throw new Error('expected ok');
    const entry = frag.storeBundles![0];

    const sorted = (a: string[]) => [...a].sort();
    expect(prereqBundle.slug).toBe(priceBody.bundleSlug);
    expect(priceBody.bundleSlug).toBe(entry.bundleSlug);
    expect(sorted(prereqBundle.itemSlugs)).toEqual(sorted(priceBody.items.map((i: { productSlug: string }) => i.productSlug)));
    expect(sorted(priceBody.items.map((i: { productSlug: string }) => i.productSlug))).toEqual(sorted(entry.items.map((i) => i.productSlug)));
    expect(sorted(prereqBundle.extraSlugs)).toEqual(sorted(priceBody.extraSlugs));
    expect(sorted(priceBody.extraSlugs)).toEqual(sorted(entry.extras!));
    expect(entry.expectedTotalMinor).toBe(4340);
  });
});

describe('soft "Requires": added once, with a notice', () => {
  const requiresResponse = (mayAlreadyOwn: boolean) => ({
    missing: [],
    requiresMissing: [{ product: PRODUCT, prerequisite: REQUIRED, mayAlreadyOwn }],
  });

  it('auto-adds a required product once and reports it, with mayAlreadyOwn', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(requiresResponse(true)));
    const { result } = renderHook(harness('rq-soft.test'), { wrapper: wrapper('rq-soft') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(result.current.cart.items.some((i) => i.slug === 'required-x')).toBe(true));
    expect(result.current.prereq.requiresAutoAdded).toEqual([{ product: PRODUCT, prerequisite: REQUIRED, mayAlreadyOwn: true }]);
    // Hard lists are untouched by a soft rule.
    expect(result.current.prereq.autoAdded).toEqual([]);
    expect(result.current.prereq.missing).toEqual([]);
  });

  it('LOOP GUARD: a server that keeps answering the same requirement yields exactly one add', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(requiresResponse(false)));
    const { result } = renderHook(harness('rq-soft-loop.test'), { wrapper: wrapper('rq-soft-loop') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(result.current.cart.items.some((i) => i.slug === 'required-x')).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    await waitFor(() => expect(result.current.prereq.isLoading).toBe(false));
    expect(result.current.cart.items.find((i) => i.slug === 'required-x')?.quantity).toBe(1);
    expect(result.current.prereq.requiresAutoAdded).toHaveLength(1);
  });

  it('H2: two products requiring the same product add it once, at quantity 1, and both pairs are reported', async () => {
    const other = sum('product-b');
    vi.mocked(fetch).mockResolvedValue(ok({
      missing: [],
      requiresMissing: [
        { product: PRODUCT, prerequisite: REQUIRED, mayAlreadyOwn: false },
        { product: other, prerequisite: REQUIRED, mayAlreadyOwn: false },
      ],
    }));
    const { result } = renderHook(harness('rq-soft-dup.test'), { wrapper: wrapper('rq-soft-dup') });
    act(() => { result.current.cart.addItem('product-a', 1); result.current.cart.addItem('product-b', 1); });
    await waitFor(() => expect(result.current.cart.items.some((i) => i.slug === 'required-x')).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.cart.items.filter((i) => i.slug === 'required-x')).toEqual([{ slug: 'required-x', quantity: 1 }]);
    expect(result.current.prereq.requiresAutoAdded).toHaveLength(2);
    // The cart remembers both products asked for it.
    expect(JSON.parse(localStorage.getItem('rq-soft-dup')!).requirementLinks).toEqual({ 'required-x': ['product-a', 'product-b'] });
  });

  it('a response from an older platform without the soft fields reads as empty lists', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    const { result } = renderHook(harness('rq-old.test'), { wrapper: wrapper('rq-old') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(result.current.prereq.isLoading).toBe(false));
    expect(result.current.prereq.requiresMissing).toEqual([]);
    expect(result.current.prereq.requiresDependencies).toEqual([]);
  });

  it('requiresDependencies is read off the answer on every mount (the "why is this here" line)', async () => {
    const dep = { product: PRODUCT, prerequisite: REQUIRED };
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [], requiresDependencies: [dep] }));
    const { result } = renderHook(harness('rq-deps.test'), { wrapper: wrapper('rq-deps') });
    act(() => { result.current.cart.addItem('product-a', 1); result.current.cart.addItem('required-x', 1); });
    await waitFor(() => expect(result.current.prereq.requiresDependencies).toEqual([dep]));
    expect(result.current.prereq.requiresAutoAdded).toEqual([]);
  });

  it('fails open: an error answers empty soft lists and adds nothing', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) } as Response);
    const { result } = renderHook(harness('rq-500.test'), { wrapper: wrapper('rq-500') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(result.current.prereq.isLoading).toBe(false));
    expect(result.current.prereq.requiresMissing).toEqual([]);
    expect(result.current.cart.items).toEqual([{ slug: 'product-a', quantity: 1 }]);
  });
});

describe('the declined list', () => {
  const requires = { missing: [], requiresMissing: [{ product: PRODUCT, prerequisite: REQUIRED, mayAlreadyOwn: false }] };
  const requiresAndHeld = { missing: [], requiresDependencies: [{ product: PRODUCT, prerequisite: REQUIRED }] };

  it('a stored declined slug is never added, and the entry is not listed as missing', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(requires));
    localStorage.setItem('rq-decl-stored', JSON.stringify({ items: [{ slug: 'product-a', quantity: 1 }], composedBundle: null, declinedRequirements: ['required-x'] }));
    const { result } = renderHook(harness('rq-decl-stored.test'), { wrapper: wrapper('rq-decl-stored') });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.cart.declinedRequirements).toEqual(['required-x']);
    expect(result.current.cart.items).toEqual([{ slug: 'product-a', quantity: 1 }]);
    expect(result.current.prereq.requiresMissing).toEqual([]);
    expect(result.current.prereq.requiresAutoAdded).toEqual([]);
  });

  it('removing an auto-added required product declines it, survives a reload, and blocks the re-add', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(requires));
    const first = renderHook(harness('rq-decl-flow.test'), { wrapper: wrapper('rq-decl-flow') });
    act(() => { first.result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(first.result.current.cart.items.some((i) => i.slug === 'required-x')).toBe(true));
    // The buyer takes the required product out.
    act(() => { first.result.current.cart.removeItem('required-x'); });
    await waitFor(() => expect(first.result.current.cart.declinedRequirements).toEqual(['required-x']));
    await new Promise((r) => setTimeout(r, 30));
    expect(first.result.current.cart.items.map((i) => i.slug)).toEqual(['product-a']);
    first.unmount();

    // A fresh mount (a reload): the list is read back from the stored cart, and the product is not added again.
    expect(JSON.parse(localStorage.getItem('rq-decl-flow')!).declinedRequirements).toEqual(['required-x']);
    const second = renderHook(harness('rq-decl-flow.test'), { wrapper: wrapper('rq-decl-flow') });
    await waitFor(() => expect(second.result.current.cart.declinedRequirements).toEqual(['required-x']));
    await waitFor(() => expect(second.result.current.prereq.isLoading).toBe(false));
    await new Promise((r) => setTimeout(r, 30));
    expect(second.result.current.cart.items.map((i) => i.slug)).toEqual(['product-a']);
    expect(second.result.current.prereq.requiresAutoAdded).toEqual([]);
  });

  it('removing a required product the server reported as held declines it (no add made by this mount)', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(requiresAndHeld));
    const { result } = renderHook(harness('rq-decl-held.test'), { wrapper: wrapper('rq-decl-held') });
    act(() => { result.current.cart.addItem('product-a', 1); result.current.cart.addItem('required-x', 1); });
    await waitFor(() => expect(result.current.prereq.requiresDependencies).toHaveLength(1));
    act(() => { result.current.cart.removeItem('required-x'); });
    await waitFor(() => expect(result.current.cart.declinedRequirements).toEqual(['required-x']));
  });

  it('H1: a requirement satisfied by a kept bundle item is never declined, however the cart changes afterwards', async () => {
    const mug = sum('mug');
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [], requiresDependencies: [{ product: PRODUCT, prerequisite: mug }] }));
    localStorage.setItem('rq-h1', JSON.stringify([
      { slug: 'product-a', quantity: 1 },
      { slug: 'duo', quantity: 1, composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 1 }], editedBundle: true } },
    ]));
    const { result } = renderHook(harness('rq-h1.test'), { wrapper: wrapper('rq-h1') });
    await waitFor(() => expect(result.current.prereq.requiresDependencies).toHaveLength(1));
    // 'mug' is not a cart line: the bundle's content satisfies the rule. Any later change of the cart must not read as a removal.
    act(() => { result.current.cart.addItem('tee', 1); });
    await waitFor(() => expect(result.current.prereq.isLoading).toBe(false));
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.cart.declinedRequirements).toEqual([]);
    act(() => { result.current.cart.removeItem('tee'); });
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.cart.declinedRequirements).toEqual([]);
  });

  it('H1: a requirement satisfied by an extra of an edited bundle IS watched (the extra is something the buyer chose)', async () => {
    const gift = sum('gift-card');
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [], requiresDependencies: [{ product: PRODUCT, prerequisite: gift }] }));
    const bundleLine = (extraSlugs: string[]) => ({ slug: 'duo', quantity: 1, composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 1 }], editedBundle: true, extraSlugs } });
    localStorage.setItem('rq-h1-extra', JSON.stringify([{ slug: 'product-a', quantity: 1 }, bundleLine(['gift-card'])]));
    const { result } = renderHook(harness('rq-h1-extra.test'), { wrapper: wrapper('rq-h1-extra') });
    await waitFor(() => expect(result.current.prereq.requiresDependencies).toHaveLength(1));
    act(() => { result.current.cart.setItemComposition('duo', bundleLine([]).composition); });
    await waitFor(() => expect(result.current.cart.declinedRequirements).toEqual(['gift-card']));
  });

  it('M1: a soft auto-add stored with the cart is declined by its removal even when no prerequisites hook is mounted', async () => {
    localStorage.setItem('rq-m1', JSON.stringify({
      items: [{ slug: 'product-a', quantity: 1 }, { slug: 'required-x', quantity: 1 }],
      composedBundle: null,
      autoAddedRequirements: ['required-x'],
      requirementLinks: { 'required-x': ['product-a'] },
    }));
    // Only useCart is mounted: no hook is watching the cart.
    const { result } = renderHook(() => useCart(), { wrapper: wrapper('rq-m1') });
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    act(() => { result.current.removeItem('required-x'); });
    expect(result.current.declinedRequirements).toEqual(['required-x']);
    const stored = JSON.parse(localStorage.getItem('rq-m1')!);
    expect(stored.declinedRequirements).toEqual(['required-x']);
    expect(stored.autoAddedRequirements).toBeUndefined();
  });

  it('M1: taking the quantity of an auto-added product to 0 declines it too', async () => {
    localStorage.setItem('rq-m1-qty', JSON.stringify({
      items: [{ slug: 'product-a', quantity: 1 }, { slug: 'required-x', quantity: 1 }],
      composedBundle: null,
      autoAddedRequirements: ['required-x'],
      requirementLinks: { 'required-x': ['product-a'] },
    }));
    const { result } = renderHook(() => useCart(), { wrapper: wrapper('rq-m1-qty') });
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    act(() => { result.current.updateQuantity('required-x', 0); });
    expect(result.current.declinedRequirements).toEqual(['required-x']);
  });

  it('M1: what the hook auto-adds is stored with the cart as auto-added, with the product that asked for it', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(requires));
    const { result } = renderHook(harness('rq-m1-store.test'), { wrapper: wrapper('rq-m1-store') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(result.current.cart.items.some((i) => i.slug === 'required-x')).toBe(true));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('rq-m1-store')!).autoAddedRequirements).toEqual(['required-x']));
    expect(JSON.parse(localStorage.getItem('rq-m1-store')!).requirementLinks).toEqual({ 'required-x': ['product-a'] });
  });

  it('M2: a declined entry lapses when the product that asked for it leaves the cart (other lines stay)', async () => {
    localStorage.setItem('rq-m2', JSON.stringify({
      items: [{ slug: 'product-a', quantity: 1 }, { slug: 'tee', quantity: 1 }],
      composedBundle: null,
      declinedRequirements: ['required-x'],
      requirementLinks: { 'required-x': ['product-a'] },
    }));
    const { result } = renderHook(() => useCart(), { wrapper: wrapper('rq-m2') });
    await waitFor(() => expect(result.current.declinedRequirements).toEqual(['required-x']));
    act(() => { result.current.removeItem('tee'); });
    expect(result.current.declinedRequirements).toEqual(['required-x']);
    act(() => { result.current.addItem('tee', 1); result.current.removeItem('product-a'); });
    expect(result.current.declinedRequirements).toEqual([]);
    expect(JSON.parse(localStorage.getItem('rq-m2')!).requirementLinks).toBeUndefined();
  });

  it('M2: an entry stored without links lasts until the cart is empty, then is forgotten', async () => {
    localStorage.setItem('rq-m2-old', JSON.stringify({ items: [{ slug: 'product-a', quantity: 1 }, { slug: 'tee', quantity: 1 }], composedBundle: null, declinedRequirements: ['required-x'] }));
    const { result } = renderHook(() => useCart(), { wrapper: wrapper('rq-m2-old') });
    await waitFor(() => expect(result.current.declinedRequirements).toEqual(['required-x']));
    act(() => { result.current.removeItem('tee'); });
    expect(result.current.declinedRequirements).toEqual(['required-x']);
    act(() => { result.current.removeItem('product-a'); });
    expect(result.current.declinedRequirements).toEqual([]);
  });

  it('removing a required product and the requiring line together declines nothing', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(requiresAndHeld));
    const { result } = renderHook(harness('rq-decl-both.test'), { wrapper: wrapper('rq-decl-both') });
    act(() => { result.current.cart.addItem('product-a', 1); result.current.cart.addItem('required-x', 1); });
    await waitFor(() => expect(result.current.prereq.requiresDependencies).toHaveLength(1));
    act(() => { result.current.cart.removeItem('product-a'); result.current.cart.removeItem('required-x'); });
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.cart.declinedRequirements).toEqual([]);
  });

  it('clearCart empties the declined list', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    localStorage.setItem('rq-clear', JSON.stringify({ items: [{ slug: 'product-a', quantity: 1 }], composedBundle: null, declinedRequirements: ['required-x'] }));
    const { result } = renderHook(harness('rq-clear.test'), { wrapper: wrapper('rq-clear') });
    await waitFor(() => expect(result.current.cart.declinedRequirements).toEqual(['required-x']));
    act(() => { result.current.cart.clearCart(); });
    expect(result.current.cart.declinedRequirements).toEqual([]);
    expect(result.current.cart.items).toEqual([]);
  });

  it('adding the declined product again by hand takes it off the list', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    localStorage.setItem('rq-decl-readd', JSON.stringify({ items: [], composedBundle: null, declinedRequirements: ['required-x'] }));
    const { result } = renderHook(harness('rq-decl-readd.test'), { wrapper: wrapper('rq-decl-readd') });
    await waitFor(() => expect(result.current.cart.declinedRequirements).toEqual(['required-x']));
    act(() => { result.current.cart.addItem('required-x', 1); });
    expect(result.current.cart.declinedRequirements).toEqual([]);
  });

  it('a cart stored before the list existed loads with an empty list and keeps its stored bytes', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [] }));
    localStorage.setItem('rq-legacy', JSON.stringify([{ slug: 'product-a', quantity: 1 }]));
    const { result } = renderHook(harness('rq-legacy.test'), { wrapper: wrapper('rq-legacy') });
    await waitFor(() => expect(result.current.cart.items).toHaveLength(1));
    expect(result.current.cart.declinedRequirements).toEqual([]);
    expect(localStorage.getItem('rq-legacy')).toBe('{"items":[{"slug":"product-a","quantity":1}],"composedBundle":null}');
  });
});

describe('the hard path is unchanged', () => {
  const hard = { missing: [{ product: PRODUCT, prerequisite: HARD_PARENT }] };

  it('a hard missing prerequisite is auto-added once and reported in autoAdded', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(hard));
    const { result } = renderHook(harness('rq-hard.test'), { wrapper: wrapper('rq-hard') });
    act(() => { result.current.cart.addItem('product-a', 1); });
    await waitFor(() => expect(result.current.cart.items.some((i) => i.slug === 'hard-parent')).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.cart.items.find((i) => i.slug === 'hard-parent')?.quantity).toBe(1);
    expect(result.current.prereq.autoAdded).toEqual(hard.missing);
    expect(result.current.prereq.requiresAutoAdded).toEqual([]);
  });

  it('H2: two products needing the same hard prerequisite add it once, at quantity 1', async () => {
    const other = sum('product-b');
    vi.mocked(fetch).mockResolvedValue(ok({ missing: [{ product: PRODUCT, prerequisite: HARD_PARENT }, { product: other, prerequisite: HARD_PARENT }] }));
    const { result } = renderHook(harness('rq-hard-dup.test'), { wrapper: wrapper('rq-hard-dup') });
    act(() => { result.current.cart.addItem('product-a', 1); result.current.cart.addItem('product-b', 1); });
    await waitFor(() => expect(result.current.cart.items.some((i) => i.slug === 'hard-parent')).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.cart.items.filter((i) => i.slug === 'hard-parent')).toEqual([{ slug: 'hard-parent', quantity: 1 }]);
    expect(result.current.prereq.autoAdded).toHaveLength(2);
  });

  it('a hard prerequisite is added even when its slug sits on the declined list (the list is for soft rules only)', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(hard));
    localStorage.setItem('rq-hard-decl', JSON.stringify({ items: [{ slug: 'product-a', quantity: 1 }], composedBundle: null, declinedRequirements: ['hard-parent'] }));
    const { result } = renderHook(harness('rq-hard-decl.test'), { wrapper: wrapper('rq-hard-decl') });
    await waitFor(() => expect(result.current.cart.items.some((i) => i.slug === 'hard-parent')).toBe(true));
  });
});
