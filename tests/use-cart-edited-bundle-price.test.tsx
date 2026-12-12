// Editable bundles (v1.15.0): pricing a changed bundle through the price route.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import React from 'react';
import { CartProvider } from '../src/cart-context';
import { useCartEditedBundlePrice, quoteEditedBundle } from '../src/use-cart-edited-bundle-price';
import { useCartBundlePrice } from '../src/use-cart-bundle-price';

const wholeAnswer = {
  kind: 'edited',
  totalMinor: 4340,
  wholeTotalMinor: 5000,
  couponsApply: false,
  removedProductIds: ['p-removed'],
  lines: [
    { productSlug: 'mug', productId: 'p-mug', role: 'item', quantity: 3, effectiveUnitMinor: 1000, unitChargedMinor: 1000, chargedTotalMinor: 3000 },
    { productSlug: 'gift-card', productId: 'p-gift', role: 'extra', quantity: 1, effectiveUnitMinor: 1340, unitChargedMinor: 1340, chargedTotalMinor: 1340 },
  ],
};

const editedLine = {
  slug: 'duo',
  quantity: 1,
  composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 3 }], editedBundle: true, extraSlugs: ['gift-card'] },
};
const ruleLine = {
  slug: 'set',
  quantity: 1,
  composition: { bundleSlug: 'set', includedItems: [{ slug: 'cap', quantity: 1 }] },
};

function seed(key: string, items: unknown[]) {
  localStorage.setItem(key, JSON.stringify(items));
}
function wrapper(key: string) {
  return function W({ children }: { children: React.ReactNode }) {
    return <CartProvider storageKey={key} apiBaseUrl="https://api.test">{children}</CartProvider>;
  };
}
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const refusal = (status: number, body: unknown) => ({ ok: false, status, json: async () => body }) as Response;
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body);

beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('useCartEditedBundlePrice', () => {
  it('a cart with no edited line issues no request, and says not-edited for every line', async () => {
    seed('eb-none', [{ slug: 'tee', quantity: 1 }, ruleLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-none.test'), { wrapper: wrapper('eb-none') });
    await new Promise((r) => setTimeout(r, 0));
    expect(fetch).not.toHaveBeenCalled();
    expect(result.current.priceFor('tee')).toEqual({ status: 'not-edited' });
    expect(result.current.priceFor('set')).toEqual({ status: 'not-edited' });
  });

  it('prices an edited line with bundleSlug, the kept items and the extras, and returns the whole answer', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(wholeAnswer));
    seed('eb-ok', [editedLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-ok.test'), { wrapper: wrapper('eb-ok') });
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('priced'));
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('https://api.test/api/public/store/bundle-rules/price');
    expect((init as RequestInit).method).toBe('POST');
    expect(bodyOf(vi.mocked(fetch).mock.calls[0])).toEqual({
      domain: 'eb-ok.test',
      bundleSlug: 'duo',
      items: [{ productSlug: 'mug', quantity: 3 }],
      extraSlugs: ['gift-card'],
    });
    const entry = result.current.priceFor('duo');
    if (entry.status !== 'priced') throw new Error('expected priced');
    expect(entry.result.kind).toBe('edited');
    expect(entry.result.totalMinor).toBe(4340);
    expect(entry.result.wholeTotalMinor).toBe(5000);
    expect(entry.result.couponsApply).toBe(false);
    expect(entry.result.removedProductIds).toEqual(['p-removed']);
    expect(entry.result.lines).toHaveLength(2);
    expect(entry.result.lines[1]).toEqual({ productSlug: 'gift-card', productId: 'p-gift', role: 'extra', quantity: 1, effectiveUnitMinor: 1340, unitChargedMinor: 1340, chargedTotalMinor: 1340 });
  });

  it('leaves extraSlugs out of the request when the buyer added none', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ ...wholeAnswer, kind: 'whole', couponsApply: true }));
    seed('eb-noextra', [{ ...editedLine, composition: { ...editedLine.composition, extraSlugs: undefined } }]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-noextra.test'), { wrapper: wrapper('eb-noextra') });
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('priced'));
    expect(bodyOf(vi.mocked(fetch).mock.calls[0])).not.toHaveProperty('extraSlugs');
  });

  it('a 409 bundle_edit_unavailable is a typed refusal with the whole total', async () => {
    vi.mocked(fetch).mockResolvedValue(refusal(409, { error: 'x', code: 'bundle_edit_unavailable', wholeTotalMinor: 4671 }));
    seed('eb-409', [editedLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-409.test'), { wrapper: wrapper('eb-409') });
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('refused'));
    expect(result.current.priceFor('duo')).toEqual({ status: 'refused', refusal: { code: 'bundle_edit_unavailable', wholeTotalMinor: 4671 } });
    expect(result.current.error).toBeNull();
  });

  it('a 400 bundle_selection_invalid is a typed refusal with reason and ids', async () => {
    vi.mocked(fetch).mockResolvedValue(refusal(400, { error: 'x', code: 'bundle_selection_invalid', reason: 'item_not_removable', ids: ['p1'] }));
    seed('eb-400', [editedLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-400.test'), { wrapper: wrapper('eb-400') });
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('refused'));
    expect(result.current.priceFor('duo')).toEqual({ status: 'refused', refusal: { code: 'bundle_selection_invalid', reason: 'item_not_removable', ids: ['p1'] } });
  });

  it('a 400 product_unavailable is a typed refusal naming the slugs', async () => {
    vi.mocked(fetch).mockResolvedValue(refusal(400, { error: 'x', code: 'product_unavailable', items: ['mug'] }));
    seed('eb-pu', [editedLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-pu.test'), { wrapper: wrapper('eb-pu') });
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('refused'));
    expect(result.current.priceFor('duo')).toEqual({ status: 'refused', refusal: { code: 'product_unavailable', items: ['mug'] } });
  });

  it.each([
    [400, { error: 'x', code: 'amount_too_large' }, { code: 'unavailable', status: 400, serverCode: 'amount_too_large' }],
    [400, { error: 'x' }, { code: 'unavailable', status: 400 }],
    [403, { error: 'x', code: 'module_not_enabled' }, { code: 'unavailable', status: 403, serverCode: 'module_not_enabled' }],
    [404, {}, { code: 'unavailable', status: 404 }],
    [429, {}, { code: 'unavailable', status: 429 }],
  ])('M5: a %s answer the contract does not name is a typed `unavailable` refusal, never "loading" forever', async (status, body, expected) => {
    vi.mocked(fetch).mockResolvedValue(refusal(status as number, body));
    seed(`eb-un-${status}-${JSON.stringify(body).length}`, [editedLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice(`eb-un-${status}.test`), { wrapper: wrapper(`eb-un-${status}-${JSON.stringify(body).length}`) });
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('refused'));
    expect(result.current.priceFor('duo')).toEqual({ status: 'refused', refusal: expected });
    expect(result.current.error).toBeNull();
  });

  it('H4: after bundle_price_changed, refresh() asks again and the new total replaces the stale one', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(ok(wholeAnswer));
    seed('eb-refresh', [editedLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-refresh.test'), { wrapper: wrapper('eb-refresh') });
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('priced'));
    expect(fetch).toHaveBeenCalledTimes(1);

    // The owner changed a price: the server now answers a different total for the same selection.
    vi.mocked(fetch).mockResolvedValueOnce(ok({ ...wholeAnswer, totalMinor: 4500 }));
    act(() => { result.current.refresh('duo'); });
    // Until the new answer lands the stale figure is not offered (it would be sent as expectedTotalMinor again).
    expect(result.current.priceFor('duo').status).not.toBe('priced');
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('priced'));
    expect(fetch).toHaveBeenCalledTimes(2);
    const entry = result.current.priceFor('duo');
    if (entry.status !== 'priced') throw new Error('expected priced');
    expect(entry.result.totalMinor).toBe(4500);
  });

  it('H4: refresh() on a line that is not an edited bundle does nothing', async () => {
    seed('eb-refresh-none', [{ slug: 'tee', quantity: 1 }]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-refresh-none.test'), { wrapper: wrapper('eb-refresh-none') });
    act(() => { result.current.refresh('tee'); result.current.refresh('nope'); });
    await new Promise((r) => setTimeout(r, 0));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('L3: a slug named twice in extraSlugs is sent once', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(wholeAnswer));
    seed('eb-dupextra', [{ ...editedLine, composition: { ...editedLine.composition, extraSlugs: ['gift-card', 'gift-card'] } }]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-dupextra.test'), { wrapper: wrapper('eb-dupextra') });
    await waitFor(() => expect(result.current.priceFor('duo').status).toBe('priced'));
    expect(bodyOf(vi.mocked(fetch).mock.calls[0]).extraSlugs).toEqual(['gift-card']);
  });

  it('fails open on an unrecognised error: not-loaded, error set, no throw', async () => {
    vi.mocked(fetch).mockResolvedValue(refusal(500, {}));
    seed('eb-500', [editedLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-500.test'), { wrapper: wrapper('eb-500') });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.priceFor('duo')).toEqual({ status: 'not-loaded' });
    expect(result.current.error).toBeInstanceOf(Error);
  });

  it('a malformed 200 body fails open too (no figure is invented)', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ kind: 'edited' }));
    seed('eb-bad', [editedLine]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-bad.test'), { wrapper: wrapper('eb-bad') });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.priceFor('duo')).toEqual({ status: 'not-loaded' });
  });

  it('an edited line with no kept item sends no request and stays not-loaded', async () => {
    seed('eb-empty', [{ ...editedLine, composition: { ...editedLine.composition, includedItems: [] } }]);
    const { result } = renderHook(() => useCartEditedBundlePrice('eb-empty.test'), { wrapper: wrapper('eb-empty') });
    await new Promise((r) => setTimeout(r, 0));
    expect(fetch).not.toHaveBeenCalled();
    expect(result.current.priceFor('duo')).toEqual({ status: 'not-loaded' });
  });
});

describe('the rule price hook leaves edited lines to the edited hook', () => {
  it('useCartBundlePrice asks only about the rule-priced line and calls an edited line not-composed', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ totalMinor: 900, discountMinor: 100 }));
    seed('eb-mixed', [ruleLine, editedLine]);
    const { result } = renderHook(() => useCartBundlePrice('eb-mixed.test'), { wrapper: wrapper('eb-mixed') });
    await waitFor(() => expect(result.current.priceFor('set').status).toBe('priced'));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(bodyOf(vi.mocked(fetch).mock.calls[0])).toEqual({ domain: 'eb-mixed.test', items: [{ productSlug: 'cap', quantity: 1 }] });
    expect(result.current.priceFor('duo')).toEqual({ status: 'not-composed' });
  });

  it('a cart whose only composed line is edited makes the rule hook send nothing', async () => {
    seed('eb-only-edited', [editedLine]);
    renderHook(() => useCartBundlePrice('eb-only-edited.test'), { wrapper: wrapper('eb-only-edited') });
    await new Promise((r) => setTimeout(r, 0));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('quoteEditedBundle (asked before the buyer confirms a removal)', () => {
  it('answers the total, the whole total and couponsApply', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(wholeAnswer));
    const out = await quoteEditedBundle({ apiBaseUrl: 'https://api.test', domain: 'quote.test', bundleSlug: 'duo', items: [{ slug: 'mug', quantity: 3 }], extraSlugs: ['gift-card'] });
    if (out.status !== 'priced') throw new Error('expected priced');
    expect({ total: out.result.totalMinor, whole: out.result.wholeTotalMinor, coupons: out.result.couponsApply }).toEqual({ total: 4340, whole: 5000, coupons: false });
  });

  it('shares one request between identical asks and caches a success, not a refusal', async () => {
    vi.mocked(fetch).mockResolvedValue(ok(wholeAnswer));
    const input = { apiBaseUrl: 'https://api.test', domain: 'cache.test', bundleSlug: 'duo', items: [{ slug: 'b', quantity: 1 }, { slug: 'a', quantity: 1 }] };
    await Promise.all([quoteEditedBundle(input), quoteEditedBundle({ ...input, items: [...input.items].reverse() })]);
    await quoteEditedBundle(input);
    expect(fetch).toHaveBeenCalledTimes(1);

    vi.mocked(fetch).mockClear();
    vi.mocked(fetch).mockResolvedValue(refusal(409, { code: 'bundle_edit_unavailable', wholeTotalMinor: 1 }));
    const refused = { ...input, domain: 'refused.test' };
    expect((await quoteEditedBundle(refused)).status).toBe('refused');
    expect((await quoteEditedBundle(refused)).status).toBe('refused');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects on a network failure so a caller can fail open', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    await expect(quoteEditedBundle({ apiBaseUrl: 'https://api.test', domain: 'net.test', bundleSlug: 'duo', items: [{ slug: 'a', quantity: 1 }] })).rejects.toThrow('offline');
  });
});
