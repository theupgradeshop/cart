// Editable bundles (v1.15.0): stored carts. Every earlier shape still loads, the new fields are validated, the declined
// list reads out of the envelope, and the reducer's new actions behave.
import { describe, it, expect } from 'vitest';
import { migrateCartStorage, readDeclinedRequirements, readRequirementState } from '../src/migrate-storage';
import { cartReducer, initialCartState } from '../src/cart-reducer';
import type { CartItemComposition } from '../src/types';

const edited: CartItemComposition = {
  bundleSlug: 'duo',
  includedItems: [{ slug: 'mug', quantity: 3 }],
  editedBundle: true,
  extraSlugs: ['gift-card'],
};

describe('every earlier stored-cart shape still loads, with an empty declined list', () => {
  const shapes: Array<[string, string, ReturnType<typeof migrateCartStorage>]> = [
    [
      'Bomdia/HealthisCreation array',
      JSON.stringify([{ product: { slug: 'tour-a', price: 200, variantId: 'v1' }, quantity: 1, itemKey: 'tour-a::v1' }]),
      { items: [{ slug: 'tour-a', quantity: 1, variantId: 'v1' }], composedBundle: null },
    ],
    [
      'Camoflash array',
      JSON.stringify([{ slug: 'necklace', name: 'n', price: 250, image: '/i.jpg', quantity: 2 }]),
      { items: [{ slug: 'necklace', quantity: 2 }], composedBundle: null },
    ],
    [
      'bare current-format array with a rule composition',
      JSON.stringify([{ slug: 'starter', quantity: 1, composition: { bundleSlug: 'starter', includedItems: [{ slug: 'a', quantity: 1 }] } }]),
      {
        items: [{ slug: 'starter', quantity: 1, composition: { bundleSlug: 'starter', includedItems: [{ slug: 'a', quantity: 1 }] } }],
        composedBundle: null,
      },
    ],
    [
      'envelope written before the declined list existed',
      JSON.stringify({ items: [{ slug: 'p', quantity: 1 }], composedBundle: null }),
      { items: [{ slug: 'p', quantity: 1 }], composedBundle: null },
    ],
  ];

  it.each(shapes)('%s', (_name, raw, expected) => {
    expect(migrateCartStorage(raw)).toEqual(expected);
    expect(readDeclinedRequirements(raw)).toEqual([]);
  });

  it('null, garbage and an empty array read as an empty list', () => {
    for (const raw of [null, '', 'not-json', '[]', '"x"', '42']) expect(readDeclinedRequirements(raw)).toEqual([]);
  });
});

describe('edited composition in a stored cart', () => {
  it('round-trips an edited composition unchanged', () => {
    const raw = JSON.stringify({ items: [{ slug: 'duo', quantity: 1, composition: edited }], composedBundle: null });
    expect(migrateCartStorage(raw).items).toEqual([{ slug: 'duo', quantity: 1, composition: edited }]);
  });

  it('an edited composition with no extraSlugs is valid (no extras)', () => {
    const c = { bundleSlug: 'duo', includedItems: [{ slug: 'mug', quantity: 1 }], editedBundle: true };
    const raw = JSON.stringify({ items: [{ slug: 'duo', quantity: 1, composition: c }], composedBundle: null });
    expect(migrateCartStorage(raw).items[0].composition).toEqual(c);
  });

  it.each([
    ['editedBundle false', { bundleSlug: 'duo', includedItems: [], editedBundle: false }],
    ['editedBundle a string', { bundleSlug: 'duo', includedItems: [], editedBundle: 'yes' }],
    ['extraSlugs without editedBundle', { bundleSlug: 'duo', includedItems: [], extraSlugs: ['x'] }],
    ['extraSlugs not an array', { bundleSlug: 'duo', includedItems: [], editedBundle: true, extraSlugs: 'x' }],
    ['extraSlugs holding a number', { bundleSlug: 'duo', includedItems: [], editedBundle: true, extraSlugs: [1] }],
    ['extraSlugs holding an empty slug', { bundleSlug: 'duo', includedItems: [], editedBundle: true, extraSlugs: [''] }],
  ])('L1: a line with a malformed edit (%s) is dropped, never read as the whole bundle at its own price', (_n, composition) => {
    const raw = JSON.stringify({ items: [{ slug: 'duo', quantity: 1, composition }, { slug: 'tee', quantity: 1 }], composedBundle: null });
    expect(migrateCartStorage(raw).items).toEqual([{ slug: 'tee', quantity: 1 }]);
  });

  it('a malformed composition that never claimed an edit still loads as a plain line (the earlier behaviour)', () => {
    const raw = JSON.stringify({ items: [{ slug: 'set', quantity: 1, composition: { bundleSlug: 'set', includedItems: 'nope' } }], composedBundle: null });
    expect(migrateCartStorage(raw).items).toEqual([{ slug: 'set', quantity: 1 }]);
  });
});

describe('declinedRequirements in the stored envelope', () => {
  it('reads the list, drops non-strings, empty strings and duplicates', () => {
    const raw = JSON.stringify({ items: [], composedBundle: null, declinedRequirements: ['a', 7, '', 'b', 'a', null] });
    expect(readDeclinedRequirements(raw)).toEqual(['a', 'b']);
  });

  it('a value that is not an array reads as empty', () => {
    expect(readDeclinedRequirements(JSON.stringify({ items: [], declinedRequirements: 'a' }))).toEqual([]);
  });

  it('migrateCartStorage keeps its return shape (no declined key leaks into it)', () => {
    const raw = JSON.stringify({ items: [{ slug: 'p', quantity: 1 }], composedBundle: null, declinedRequirements: ['x'] });
    expect(migrateCartStorage(raw)).toEqual({ items: [{ slug: 'p', quantity: 1 }], composedBundle: null });
  });
});

describe('requirement bookkeeping in the stored envelope', () => {
  it('reads the auto-added list and the links, dropping anything malformed', () => {
    const raw = JSON.stringify({
      items: [],
      autoAddedRequirements: ['a', 3, 'a'],
      declinedRequirements: ['b'],
      requirementLinks: { a: ['p', 4, ''], b: 'x', c: [], '': ['q'] },
    });
    expect(readRequirementState(raw)).toEqual({ declined: ['b'], autoAdded: ['a'], links: { a: ['p'] } });
  });

  it('every earlier shape answers an empty state', () => {
    for (const raw of [null, 'x', '[]', JSON.stringify([{ slug: 'p', quantity: 1 }]), JSON.stringify({ items: [] })]) {
      expect(readRequirementState(raw)).toEqual({ declined: [], autoAdded: [], links: {} });
    }
  });
});

describe('reducer: auto-added requirements (M1) and their lifetime (M2)', () => {
  const base = {
    ...initialCartState,
    items: [{ slug: 'a', quantity: 1 }, { slug: 'x', quantity: 1 }],
    autoAddedRequirements: ['x'],
    requirementLinks: { x: ['a'] },
  };

  it('ADD_REQUIRED_ITEM adds quantity 1, remembers who asked, and leaves a line the buyer already holds alone', () => {
    let s = cartReducer({ ...initialCartState, items: [{ slug: 'a', quantity: 1 }] }, { type: 'ADD_REQUIRED_ITEM', slug: 'x', requiredBy: ['a'] });
    expect(s.items).toEqual([{ slug: 'a', quantity: 1 }, { slug: 'x', quantity: 1 }]);
    expect(s.autoAddedRequirements).toEqual(['x']);
    expect(s.requirementLinks).toEqual({ x: ['a'] });
    const again = cartReducer(s, { type: 'ADD_REQUIRED_ITEM', slug: 'x', requiredBy: ['b'] });
    expect(again).toBe(s);
    s = cartReducer({ ...initialCartState, items: [{ slug: 'x', quantity: 3 }] }, { type: 'ADD_REQUIRED_ITEM', slug: 'x', requiredBy: ['a'] });
    expect(s.items).toEqual([{ slug: 'x', quantity: 3 }]);
    expect(s.autoAddedRequirements).toEqual([]);
  });

  it('REMOVE_ITEM of an auto-added slug declines it while its requiring product is in the cart', () => {
    const s = cartReducer(base, { type: 'REMOVE_ITEM', slug: 'x' });
    expect(s.declinedRequirements).toEqual(['x']);
    expect(s.autoAddedRequirements).toEqual([]);
    expect(s.requirementLinks).toEqual({ x: ['a'] });
  });

  it('UPDATE_QUANTITY to 0 declines it the same way', () => {
    expect(cartReducer(base, { type: 'UPDATE_QUANTITY', slug: 'x', quantity: 0 }).declinedRequirements).toEqual(['x']);
    expect(cartReducer(base, { type: 'UPDATE_QUANTITY', slug: 'x', quantity: 2 }).declinedRequirements).toEqual([]);
  });

  it('the requiring product inside a bundle counts as present', () => {
    const s0 = {
      ...base,
      items: [{ slug: 'duo', quantity: 1, composition: { bundleSlug: 'duo', includedItems: [{ slug: 'a', quantity: 1 }] } }, { slug: 'x', quantity: 1 }],
    };
    expect(cartReducer(s0, { type: 'REMOVE_ITEM', slug: 'x' }).declinedRequirements).toEqual(['x']);
  });

  it('removing the requiring product first, then the auto-added one, declines nothing', () => {
    let s = cartReducer({ ...base, items: [...base.items, { slug: 'tee', quantity: 1 }] }, { type: 'REMOVE_ITEM', slug: 'a' });
    s = cartReducer(s, { type: 'REMOVE_ITEM', slug: 'x' });
    expect(s.declinedRequirements).toEqual([]);
    expect(s.autoAddedRequirements).toEqual([]);
  });

  it('removing an auto-added slug that has no recorded requirer (stored by an older build of this release) declines it', () => {
    const s0 = { ...base, requirementLinks: {} };
    expect(cartReducer(s0, { type: 'REMOVE_ITEM', slug: 'x' }).declinedRequirements).toEqual(['x']);
  });

  it('DECLINE_REQUIREMENT with requiredBy records the link; an auto-added entry leaves that list', () => {
    const s = cartReducer(base, { type: 'DECLINE_REQUIREMENT', slug: 'x', requiredBy: 'b' });
    expect(s.declinedRequirements).toEqual(['x']);
    expect(s.autoAddedRequirements).toEqual([]);
    expect(s.requirementLinks).toEqual({ x: ['a', 'b'] });
  });

  it('SET_COMPOSITION that takes the requiring product out of the cart lets the declined entry lapse', () => {
    const s0 = {
      ...initialCartState,
      items: [{ slug: 'duo', quantity: 1, composition: { bundleSlug: 'duo', includedItems: [{ slug: 'a', quantity: 1 }, { slug: 'b', quantity: 1 }], editedBundle: true as const } }],
      declinedRequirements: ['x'],
      requirementLinks: { x: ['a'] },
    };
    const s = cartReducer(s0, {
      type: 'SET_COMPOSITION',
      slug: 'duo',
      composition: { bundleSlug: 'duo', includedItems: [{ slug: 'b', quantity: 1 }], editedBundle: true },
    });
    expect(s.declinedRequirements).toEqual([]);
  });

  it('CLEAR_CART forgets all of it', () => {
    const s = cartReducer(base, { type: 'CLEAR_CART' });
    expect([s.declinedRequirements, s.autoAddedRequirements, s.requirementLinks]).toEqual([[], [], {}]);
  });
});

describe('reducer: declined requirements and compositions', () => {
  it('starts with an empty declined list', () => {
    expect(initialCartState.declinedRequirements).toEqual([]);
  });

  it('DECLINE_REQUIREMENT adds once; ALLOW_REQUIREMENT removes', () => {
    let s = cartReducer(initialCartState, { type: 'DECLINE_REQUIREMENT', slug: 'x' });
    s = cartReducer(s, { type: 'DECLINE_REQUIREMENT', slug: 'x' });
    expect(s.declinedRequirements).toEqual(['x']);
    s = cartReducer(s, { type: 'ALLOW_REQUIREMENT', slug: 'x' });
    expect(s.declinedRequirements).toEqual([]);
  });

  it('adding a declined product by hand takes it off the list', () => {
    const s0 = { ...initialCartState, declinedRequirements: ['x', 'y'] };
    expect(cartReducer(s0, { type: 'ADD_ITEM', slug: 'x', quantity: 1 }).declinedRequirements).toEqual(['y']);
  });

  it('adding an undeclined product keeps the same list object (no churn)', () => {
    const s0 = { ...initialCartState, declinedRequirements: ['y'] };
    expect(cartReducer(s0, { type: 'ADD_ITEM', slug: 'z', quantity: 1 }).declinedRequirements).toBe(s0.declinedRequirements);
  });

  it('CLEAR_CART empties the declined list', () => {
    const s0 = { ...initialCartState, items: [{ slug: 'a', quantity: 1 }], declinedRequirements: ['x'] };
    expect(cartReducer(s0, { type: 'CLEAR_CART' }).declinedRequirements).toEqual([]);
  });

  it('SET_COMPOSITION adds a missing line with quantity 1 and the composition', () => {
    const s = cartReducer(initialCartState, { type: 'SET_COMPOSITION', slug: 'duo', composition: edited });
    expect(s.items).toEqual([{ slug: 'duo', quantity: 1, composition: edited }]);
  });

  it('SET_COMPOSITION on an existing line keeps its quantity and replaces the composition', () => {
    const s0 = { ...initialCartState, items: [{ slug: 'duo', quantity: 2 }] };
    const s = cartReducer(s0, { type: 'SET_COMPOSITION', slug: 'duo', composition: edited });
    expect(s.items).toEqual([{ slug: 'duo', quantity: 2, composition: edited }]);
  });

  it('SET_COMPOSITION with undefined clears the composition and never adds a line', () => {
    const s0 = { ...initialCartState, items: [{ slug: 'duo', quantity: 1, composition: edited }] };
    expect(cartReducer(s0, { type: 'SET_COMPOSITION', slug: 'duo', composition: undefined }).items).toEqual([{ slug: 'duo', quantity: 1 }]);
    expect(cartReducer(initialCartState, { type: 'SET_COMPOSITION', slug: 'duo', composition: undefined })).toBe(initialCartState);
  });
});
