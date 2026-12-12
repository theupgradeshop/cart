// Editable bundles (v1.15.0): the checkout fragment, the bytes of the bodies, and the refusals a site acts on.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { toStoreBundlesCheckoutFragment } from '../src/store-bundles-checkout';
import { buildCartDoorBody, startCheckout, describeBundleRefusal, CheckoutError, CHECKOUT_ERROR_KEYS, type StartCheckoutInput } from '../src/checkout';
import type { CartItem } from '../src/types';
import type { CartBundlePriceEntry } from '../src/use-cart-bundle-price';
import type { CartEditedBundlePriceEntry } from '../src/use-cart-edited-bundle-price';
import type { StartCartCheckoutInput } from '../src/checkout/types';

const rulePriced = (totalMinor: number): CartBundlePriceEntry => ({
  status: 'priced',
  result: { totalMinor, discountMinor: 0, appliedRuleId: null, appliedRuleName: null, basis: null, suppressionReason: null },
});
const editedPriced = (totalMinor: number, couponsApply = false): CartEditedBundlePriceEntry => ({
  status: 'priced',
  result: { kind: couponsApply ? 'whole' : 'edited', totalMinor, wholeTotalMinor: totalMinor + 500, couponsApply, removedProductIds: [], lines: [] },
});
const editedLine = (over: Partial<CartItem> = {}): CartItem => ({
  slug: 'duo',
  quantity: 1,
  composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 3 }], editedBundle: true, extraSlugs: ['gift-card'] },
  ...over,
});
const ruleLine: CartItem = {
  slug: 'set',
  quantity: 1,
  composition: { bundleSlug: 'set', includedItems: [{ slug: 'cap', quantity: 1 }, { slug: 'pin', quantity: 1 }] },
};
const plain: CartItem = { slug: 'tee', quantity: 2 };
const noEdited = (): CartEditedBundlePriceEntry => ({ status: 'not-edited' });

describe('toStoreBundlesCheckoutFragment: edited bundle', () => {
  it('sends bundleSlug, the kept items and the extras, with the figure the price route gave', () => {
    const r = toStoreBundlesCheckoutFragment([plain, editedLine()], () => ({ status: 'not-composed' }), (slug) => (slug === 'duo' ? editedPriced(4340) : noEdited()));
    expect(r).toEqual({
      ok: true,
      items: [plain],
      storeBundles: [{ items: [{ productSlug: 'mug', quantity: 3 }], expectedTotalMinor: 4340, bundleSlug: 'duo', extras: ['gift-card'] }],
    });
  });

  it('leaves `extras` out when the buyer added none', () => {
    const line = editedLine({ composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 1 }], editedBundle: true } });
    const r = toStoreBundlesCheckoutFragment([line], () => ({ status: 'not-composed' }), () => editedPriced(100));
    if (!r.ok) throw new Error('expected ok');
    expect(r.storeBundles).toEqual([{ items: [{ productSlug: 'mug', quantity: 1 }], expectedTotalMinor: 100, bundleSlug: 'duo' }]);
    expect(Object.keys(r.storeBundles![0])).not.toContain('extras');
  });

  it('L3: an extra named twice is sent once', () => {
    const line = editedLine({ composition: { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 1 }], editedBundle: true, extraSlugs: ['gift-card', 'gift-card'] } });
    const r = toStoreBundlesCheckoutFragment([line], () => ({ status: 'not-composed' }), () => editedPriced(100));
    if (!r.ok) throw new Error('expected ok');
    expect(r.storeBundles![0].extras).toEqual(['gift-card']);
  });

  it('a line whose price came back as an `unavailable` refusal is reported with it, never sent', () => {
    const refusal = { code: 'unavailable', status: 403, serverCode: 'module_not_enabled' } as const;
    const r = toStoreBundlesCheckoutFragment([editedLine()], () => ({ status: 'not-composed' }), () => ({ status: 'refused', refusal }));
    expect(r).toEqual({ ok: false, reason: 'edited_bundle_refused', slug: 'duo', refusal });
  });

  it('a rule line and an edited line in one cart each take their own price lookup', () => {
    const r = toStoreBundlesCheckoutFragment([ruleLine, editedLine()], (slug) => (slug === 'set' ? rulePriced(1750) : { status: 'not-composed' }), (slug) => (slug === 'duo' ? editedPriced(900) : noEdited()));
    if (!r.ok) throw new Error('expected ok');
    expect(r.storeBundles).toEqual([
      { items: [{ productSlug: 'cap', quantity: 1 }, { productSlug: 'pin', quantity: 1 }], expectedTotalMinor: 1750 },
      { items: [{ productSlug: 'mug', quantity: 3 }], expectedTotalMinor: 900, bundleSlug: 'duo', extras: ['gift-card'] },
    ]);
  });

  it('keeps the quantity-1 rule for an edited line', () => {
    expect(toStoreBundlesCheckoutFragment([editedLine({ quantity: 2 })], () => rulePriced(1), () => editedPriced(1))).toEqual({
      ok: false,
      reason: 'composed_quantity_unsupported',
    });
  });

  it('an edited line whose price is not loaded, or with no edited lookup at all, is price_not_loaded', () => {
    expect(toStoreBundlesCheckoutFragment([editedLine()], () => rulePriced(1), () => ({ status: 'not-loaded' }))).toEqual({ ok: false, reason: 'price_not_loaded' });
    expect(toStoreBundlesCheckoutFragment([editedLine()], () => rulePriced(1))).toEqual({ ok: false, reason: 'price_not_loaded' });
  });

  it('a refused edited line is surfaced with its refusal, never sent and never swapped for the whole bundle', () => {
    const refusal = { code: 'bundle_edit_unavailable' as const, wholeTotalMinor: 4671 };
    const r = toStoreBundlesCheckoutFragment([editedLine()], () => rulePriced(1), () => ({ status: 'refused', refusal }));
    expect(r).toEqual({ ok: false, reason: 'edited_bundle_refused', slug: 'duo', refusal });
  });

  it('the refused line carries its variantId when it has one', () => {
    const refusal = { code: 'bundle_selection_invalid' as const, reason: 'item_not_removable' };
    const r = toStoreBundlesCheckoutFragment([editedLine({ variantId: 'v9' })], () => rulePriced(1), () => ({ status: 'refused', refusal }));
    expect(r).toEqual({ ok: false, reason: 'edited_bundle_refused', slug: 'duo', variantId: 'v9', refusal });
  });

  it('the editedPriceFor lookup is never called when the cart holds no edited line', () => {
    const editedFor = vi.fn();
    toStoreBundlesCheckoutFragment([plain, ruleLine], () => rulePriced(1750), editedFor);
    expect(editedFor).not.toHaveBeenCalled();
  });
});

describe('a cart with no edited bundle sends the bytes it always sent', () => {
  const door = (over: Partial<StartCartCheckoutInput> = {}): StartCartCheckoutInput => ({
    door: 'cart', domain: 'shop.test', apiBaseUrl: 'https://api.test',
    customer: { email: 'a@example.test', firstName: 'A' }, items: [{ productSlug: 'tee', quantity: 2 }],
    successUrl: 'https://shop.test/ty', cancelUrl: 'https://shop.test/c', thankYouPath: '/ty', ...over,
  });

  it('no composed line: the body is the literal pre-1.15 string', () => {
    const frag = toStoreBundlesCheckoutFragment([plain], () => ({ status: 'not-composed' }), noEdited);
    if (!frag.ok) throw new Error('expected ok');
    const body = JSON.stringify(buildCartDoorBody(door({ storeBundles: frag.storeBundles })));
    expect(body).toBe(
      '{"contract":2,"domain":"shop.test","customer":{"email":"a@example.test","firstName":"A"},"items":[{"productSlug":"tee","quantity":2}],"successUrl":"https://shop.test/ty","cancelUrl":"https://shop.test/c"}',
    );
  });

  it('a rule-priced composed line only: the entry is exactly { items, expectedTotalMinor }', () => {
    const frag = toStoreBundlesCheckoutFragment([ruleLine], () => rulePriced(1750), noEdited);
    if (!frag.ok) throw new Error('expected ok');
    expect(JSON.stringify(frag.storeBundles)).toBe('[{"items":[{"productSlug":"cap","quantity":1},{"productSlug":"pin","quantity":1}],"expectedTotalMinor":1750}]');
    expect(JSON.stringify(buildCartDoorBody(door({ items: [], storeBundles: frag.storeBundles })).storeBundles)).toBe(JSON.stringify(frag.storeBundles));
  });

  it('an edited line reaches the body with bundleSlug and extras', () => {
    const frag = toStoreBundlesCheckoutFragment([editedLine()], () => rulePriced(1), () => editedPriced(4340));
    if (!frag.ok) throw new Error('expected ok');
    expect(JSON.stringify(buildCartDoorBody(door({ items: [], storeBundles: frag.storeBundles })).storeBundles)).toBe(
      '[{"items":[{"productSlug":"mug","quantity":3}],"expectedTotalMinor":4340,"bundleSlug":"duo","extras":["gift-card"]}]',
    );
  });
});

describe('refusals of a changed bundle at checkout', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const reply = (status: number, body: unknown) => vi.fn().mockResolvedValue({ ok: false, status, json: async () => body });
  const input = (): StartCheckoutInput => ({
    door: 'cart', domain: 'shop.test', apiBaseUrl: 'https://api.test',
    customer: { email: 'a@example.test', firstName: 'A' }, items: [],
    successUrl: 'https://shop.test/ty', cancelUrl: 'https://shop.test/c', thankYouPath: '/ty', navigate: vi.fn(),
  });

  it('both new keys are in CHECKOUT_ERROR_KEYS', () => {
    expect(CHECKOUT_ERROR_KEYS).toContain('bundle_edit_unavailable');
    expect(CHECKOUT_ERROR_KEYS).toContain('bundle_selection_invalid');
  });

  it('bundle_edit_unavailable (409) carries wholeTotalMinor and is typed as the two offers', async () => {
    vi.stubGlobal('fetch', reply(409, { error: 'x', code: 'bundle_edit_unavailable', wholeTotalMinor: 4671 }));
    const e = await startCheckout(input()).catch((x) => x);
    expect(e).toBeInstanceOf(CheckoutError);
    expect(e.key).toBe('bundle_edit_unavailable');
    expect(e.wholeTotalMinor).toBe(4671);
    expect(describeBundleRefusal(e)).toEqual({ kind: 'edit_unavailable', wholeTotalMinor: 4671, offers: ['buy_whole', 'take_out'] });
  });

  it('wholeTotalMinor is read only for bundle_edit_unavailable and only as a non-negative integer', async () => {
    for (const bad of ['5', -1, 1.5, null]) {
      vi.stubGlobal('fetch', reply(409, { error: 'x', code: 'bundle_edit_unavailable', wholeTotalMinor: bad }));
      const e = await startCheckout(input()).catch((x) => x);
      expect(e.wholeTotalMinor).toBeUndefined();
      expect(describeBundleRefusal(e)).toBeNull();
    }
    vi.stubGlobal('fetch', reply(409, { error: 'x', code: 'bundle_price_changed', totalMinor: 5, wholeTotalMinor: 9 }));
    expect((await startCheckout(input()).catch((x) => x)).wholeTotalMinor).toBeUndefined();
  });

  it('bundle_price_changed is typed with the new total', async () => {
    vi.stubGlobal('fetch', reply(409, { error: 'x', code: 'bundle_price_changed', totalMinor: 4500 }));
    expect(describeBundleRefusal(await startCheckout(input()).catch((x) => x))).toEqual({ kind: 'price_changed', totalMinor: 4500 });
  });

  it('bundle_selection_invalid from the closed v2 body has no reason; a body that carries one keeps it', async () => {
    vi.stubGlobal('fetch', reply(400, { error: 'x', code: 'bundle_selection_invalid' }));
    expect(describeBundleRefusal(await startCheckout(input()).catch((x) => x))).toEqual({ kind: 'selection_invalid' });
    vi.stubGlobal('fetch', reply(400, { error: 'x', code: 'bundle_selection_invalid', reason: 'item_not_removable', ids: ['p1'] }));
    expect(describeBundleRefusal(await startCheckout(input()).catch((x) => x))).toEqual({ kind: 'selection_invalid', reason: 'item_not_removable', ids: ['p1'] });
  });

  it('any other error, or a value that is not an error, is not a bundle refusal', async () => {
    vi.stubGlobal('fetch', reply(400, { error: 'x', code: 'invalid_request' }));
    expect(describeBundleRefusal(await startCheckout(input()).catch((x) => x))).toBeNull();
    expect(describeBundleRefusal(new Error('boom'))).toBeNull();
    expect(describeBundleRefusal(undefined)).toBeNull();
  });
});
