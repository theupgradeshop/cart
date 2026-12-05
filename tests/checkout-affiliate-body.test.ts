import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCartDoorBody, buildFunnelDoorBody } from '../src/checkout/bodies';
import type { AffiliateLinks, StartCartCheckoutInput, StartFunnelCheckoutInput } from '../src/checkout/types';

const cart = (over: Partial<StartCartCheckoutInput> = {}): StartCartCheckoutInput => ({
  door: 'cart', domain: 'shop.test', apiBaseUrl: 'https://api.test',
  customer: { email: 'a@example.test', firstName: 'A' }, items: [{ productSlug: 'p', quantity: 1 }],
  successUrl: 'https://shop.test/ty', cancelUrl: 'https://shop.test/c', thankYouPath: '/ty', ...over,
});

const SNAPSHOT =
  '{"contract":2,"domain":"shop.test","customer":{"email":"a@example.test","firstName":"A"},"items":[{"productSlug":"p","quantity":1}],"successUrl":"https://shop.test/ty","cancelUrl":"https://shop.test/c"}';

const affiliate: AffiliateLinks = {
  first: { code: 'ANN-10', at: '2026-12-01T08:30:00.000Z' },
  last: { code: 'BOB_2', at: '2026-12-02T08:30:00.000Z' },
};

afterEach(() => vi.useRealTimers());

describe('affiliate in the cart door body', () => {
  it('present: sent as a fresh copy', () => {
    const b = buildCartDoorBody(cart({ affiliate }));
    expect(b.affiliate).toEqual(affiliate);
    expect(b.affiliate).not.toBe(affiliate);
  });
  it('absent, undefined or nothing usable: body bytes unchanged', () => {
    expect(JSON.stringify(buildCartDoorBody(cart()))).toBe(SNAPSHOT);
    expect(JSON.stringify(buildCartDoorBody(cart({ affiliate: undefined })))).toBe(SNAPSHOT);
    expect(JSON.stringify(buildCartDoorBody(cart({ affiliate: {} })))).toBe(SNAPSHOT);
    expect(JSON.stringify(buildCartDoorBody(cart({ affiliate: { first: { code: 'x', at: 'nope' } } })))).toBe(SNAPSHOT);
  });
  it('garbage is dropped, never thrown', () => {
    for (const bad of [null, 'x', 5, true, [], [affiliate], new Date(), new Map()]) {
      const b = buildCartDoorBody(cart({ affiliate: bad as unknown as AffiliateLinks }));
      expect('affiliate' in b).toBe(false);
      expect(JSON.stringify(b)).toBe(SNAPSHOT);
    }
  });
  it('rides beside attribution without changing it', () => {
    const attribution = { first: { utm_source: 'g' }, last: null };
    const b = buildCartDoorBody(cart({ affiliate, attribution }));
    expect(b.attribution).toEqual(attribution);
    expect(b.affiliate).toEqual(affiliate);
  });
});

const funnel = (over: Partial<StartFunnelCheckoutInput> = {}): StartFunnelCheckoutInput => ({
  door: 'funnel', domain: 'shop.test', apiBaseUrl: 'https://api.test', stepId: 's', email: 'a@example.test',
  successUrl: 'https://shop.test/ty', cancelUrl: 'https://shop.test/c', thankYouPath: '/ty', ...over,
} as StartFunnelCheckoutInput);
const FUNNEL_SNAPSHOT = '{"contract":2,"stepId":"s","email":"a@example.test","successUrl":"https://shop.test/ty","cancelUrl":"https://shop.test/c"}';

describe('affiliate in the funnel door body', () => {
  it('present: sent as a fresh copy, through the same sanitiser', () => {
    const b = buildFunnelDoorBody(funnel({ affiliate }));
    expect(b.affiliate).toEqual(affiliate);
    expect(b.affiliate).not.toBe(affiliate);
    const messy = buildFunnelDoorBody(funnel({ affiliate: { first: { code: ' ann-10 ', at: '2026-12-01T10:30:00+02:00', evil: 1 }, last: { code: '!', at: affiliate.last!.at }, typed: 1 } as unknown as AffiliateLinks }));
    expect(messy.affiliate).toEqual({ first: { code: 'ANN-10', at: '2026-12-01T08:30:00.000Z' } });
  });
  it('absent, empty or garbage: body bytes unchanged', () => {
    expect(JSON.stringify(buildFunnelDoorBody(funnel()))).toBe(FUNNEL_SNAPSHOT);
    for (const bad of [undefined, null, {}, 'x', 5, [], { first: { code: 'a', at: 'nope' } }]) {
      const b = buildFunnelDoorBody(funnel({ affiliate: bad as unknown as AffiliateLinks }));
      expect('affiliate' in b).toBe(false);
      expect(JSON.stringify(b)).toBe(FUNNEL_SNAPSHOT);
    }
  });
  it('a throwing getter never breaks the body; utms stay beside it', () => {
    const bad = { get first(): never { throw new Error('boom'); } };
    expect(JSON.stringify(buildFunnelDoorBody(funnel({ affiliate: bad as unknown as AffiliateLinks })))).toBe(FUNNEL_SNAPSHOT);
    const b = buildFunnelDoorBody(funnel({ affiliate, utms: { utm_source: 'g' } }));
    expect(b.utms).toEqual({ utm_source: 'g' });
    expect(b.affiliate).toEqual(affiliate);
  });
});

describe('affiliate sanitiser (the dashboard sanitizeAffiliateLinks rules)', () => {
  const one = (link: unknown) => buildCartDoorBody(cart({ affiliate: { first: link } as unknown as AffiliateLinks })).affiliate;

  it('code: trimmed, shape ^[A-Za-z0-9_-]{2,40}$, sent in capitals', () => {
    expect(one({ code: '  ann-10 ', at: '2026-12-01T08:30:00Z' })).toEqual({ first: { code: 'ANN-10', at: '2026-12-01T08:30:00.000Z' } });
    expect(one({ code: 'ab', at: '2026-12-01T08:30:00Z' })).toBeDefined();
    for (const code of ['a', 'x'.repeat(41), 'a b', 'a.b', 'é1', '', 'x'.repeat(81), 5, null, ['AB']]) {
      expect(one({ code, at: '2026-12-01T08:30:00Z' })).toBeUndefined();
    }
    expect(one({ code: 'x'.repeat(40), at: '2026-12-01T08:30:00Z' })).toBeDefined();
  });
  it('at: strict ISO with a zone and real calendar parts, stored as toISOString()', () => {
    expect(one({ code: 'AB', at: '2026-12-01T10:30:00+02:00' })).toEqual({ first: { code: 'AB', at: '2026-12-01T08:30:00.000Z' } });
    expect(one({ code: 'AB', at: '2026-12-01T08:30:00.123Z' })?.first?.at).toBe('2026-12-01T08:30:00.123Z');
    for (const at of ['2026-12-01', '2026-12-01T08:30:00', 'Dec 1 2026', '2026-02-30T08:30:00Z', '2026-13-01T08:30:00Z', '2026-12-01T24:30:00Z', '2026-12-01T08:60:00Z', 1764577800000, null, undefined, '']) {
      expect(one({ code: 'AB', at })).toBeUndefined();
    }
  });
  it('at: 1 to 9 fractional digits like the server; 10 digits are dropped', () => {
    expect(one({ code: 'AB', at: '2026-12-01T08:30:00.123456789Z' })).toBeDefined();
    expect(one({ code: 'AB', at: '2026-12-01T08:30:00.1Z' })).toBeDefined();
    expect(one({ code: 'AB', at: '2026-12-01T08:30:00.1234567890Z' })).toBeUndefined();
    expect(one({ code: 'AB', at: '2026-12-01T08:30:00.Z' })).toBeUndefined();
  });
  it('at: at most 5 minutes ahead of now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T10:00:00.000Z'));
    expect(one({ code: 'AB', at: '2026-12-05T10:04:59.000Z' })).toBeDefined();
    expect(one({ code: 'AB', at: '2026-12-05T10:05:01.000Z' })).toBeUndefined();
  });
  it('one bad side is dropped alone', () => {
    const b = buildCartDoorBody(cart({ affiliate: { first: { code: '!', at: '2026-12-01T08:30:00Z' }, last: affiliate.last } as unknown as AffiliateLinks }));
    expect(b.affiliate).toEqual({ last: affiliate.last });
  });
  it('only first and last are read; extra keys, nested values and a `typed` key are dropped', () => {
    const b = buildCartDoorBody(cart({
      affiliate: { first: { code: 'AB', at: '2026-12-01T08:30:00Z', evil: 'x', nested: { a: 1 } }, typed: { code: 'ZZ' }, extra: 1 } as unknown as AffiliateLinks,
    }));
    expect(b.affiliate).toEqual({ first: { code: 'AB', at: '2026-12-01T08:30:00.000Z' } });
  });
  it('more than 8 keys on the object or on a link drops it', () => {
    const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, 1]));
    expect(buildCartDoorBody(cart({ affiliate: { ...many, first: affiliate.first } as unknown as AffiliateLinks })).affiliate).toBeUndefined();
    expect(one({ ...many, code: 'AB', at: '2026-12-01T08:30:00Z' })).toBeUndefined();
  });
  it('a foreign prototype, inherited keys, a throwing getter, a cycle and a BigInt never break the body', () => {
    class Link { code = 'AB'; at = '2026-12-01T08:30:00Z'; }
    expect(one(new Link())).toBeUndefined();
    const inherited = Object.create({ code: 'AB', at: '2026-12-01T08:30:00Z' });
    expect(one(inherited)).toBeUndefined();
    const bad = { get first(): never { throw new Error('boom'); } };
    const b1 = buildCartDoorBody(cart({ affiliate: bad as unknown as AffiliateLinks }));
    expect('affiliate' in b1).toBe(false);
    expect(JSON.stringify(b1)).toBe(SNAPSHOT);
    expect(one({ get code(): never { throw new Error('x'); }, at: '2026-12-01T08:30:00Z' })).toBeUndefined();
    const cyc: Record<string, unknown> = { code: 'AB', at: '2026-12-01T08:30:00Z' };
    cyc.self = cyc;
    const b2 = buildCartDoorBody(cart({ affiliate: { first: cyc } as unknown as AffiliateLinks }));
    expect(() => JSON.stringify(b2)).not.toThrow();
    expect(b2.affiliate).toEqual({ first: { code: 'AB', at: '2026-12-01T08:30:00.000Z' } });
    expect(one({ code: 10n, at: '2026-12-01T08:30:00Z' })).toBeUndefined();
  });
  it('a prototype-less object is read like a plain one', () => {
    const o = Object.assign(Object.create(null), { first: Object.assign(Object.create(null), { code: 'ab', at: '2026-12-01T08:30:00Z' }) });
    expect(buildCartDoorBody(cart({ affiliate: o })).affiliate).toEqual({ first: { code: 'AB', at: '2026-12-01T08:30:00.000Z' } });
  });
});
