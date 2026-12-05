import type { AffiliateLink, AffiliateLinks, Attribution, StartCartCheckoutInput, Touch, StartFunnelCheckoutInput } from './types';

/** Drops undefined values so optional fields are absent from the body, not `null`. */
function compact<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as T;
}

/** `couponCodes` only for 2 or more codes: one code keeps today's body bytes. */
function manyCodes(codes: string[] | undefined): string[] | undefined {
  return Array.isArray(codes) && codes.length >= 2 ? codes : undefined;
}

const TOUCH_KEYS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'fbclid', 'landing_path', 'referrer_host', 'at',
] as const;
const TOUCH_VALUE_MAX = 200;

function isPlain(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** A fresh Touch holding only the 10 known keys whose values are strings (each capped at 200 chars); anything else is null. */
function copyTouch(t: unknown): Touch | null {
  if (!isPlain(t)) return null;
  const out: Touch = {};
  for (const k of TOUCH_KEYS) {
    const v = t[k];
    if (typeof v === 'string') out[k] = v.slice(0, TOUCH_VALUE_MAX);
  }
  return out;
}

/**
 * `attribution` for the body: a fresh `{first, last}` built by key whitelist, never the caller's object, so a cyclic
 * object, a BigInt, a throwing getter or an extra/nested key can never reach JSON.stringify (a throw there would lose a
 * paid order). Not a plain object, or any error while reading it: undefined (the key is left out). The dashboard
 * sanitizes again on receipt.
 */
function safeAttribution(a: unknown): Attribution | undefined {
  try {
    if (!isPlain(a)) return undefined;
    return { first: copyTouch(a.first), last: copyTouch(a.last) };
  } catch {
    return undefined;
  }
}

const AFFILIATE_CODE = /^[A-Za-z0-9_-]{2,40}$/;
const AFFILIATE_TEXT_MAX = 80;
const AFFILIATE_MAX_KEYS = 8;
const AFFILIATE_FUTURE_SKEW_MS = 5 * 60 * 1000;
const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-](\d{2}):(\d{2}))$/;

/** Own, readable property of a plain object with at most 8 keys; a throwing getter or a foreign prototype reads as absent. */
function affiliateRec(v: unknown): Record<string, unknown> | null {
  if (!isPlain(v)) return null;
  try {
    return Object.keys(v).length > AFFILIATE_MAX_KEYS ? null : v;
  } catch {
    return null;
  }
}

function affiliateOwn(o: Record<string, unknown>, key: string): unknown {
  try {
    return Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined;
  } catch {
    return undefined;
  }
}

/** Strict ISO 8601 date-time text WITH a zone and real calendar parts, as the dashboard reads it; else null. */
function isoTime(text: string): Date | null {
  const m = ISO_TIME.exec(text);
  if (!m) return null;
  const [year, month, day, hour, minute] = [m[1], m[2], m[3], m[4], m[5]].map(Number);
  const second = m[6] === undefined ? 0 : Number(m[6]);
  const offsetHour = m[8] === undefined ? 0 : Number(m[8]);
  const offsetMinute = m[9] === undefined ? 0 : Number(m[9]);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) return null;
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}

function affiliateLink(v: unknown, now: number): AffiliateLink | null {
  const o = affiliateRec(v);
  if (!o) return null;
  const rawCode = affiliateOwn(o, 'code');
  const rawAt = affiliateOwn(o, 'at');
  if (typeof rawCode !== 'string' || rawCode.length > AFFILIATE_TEXT_MAX) return null;
  if (typeof rawAt !== 'string' || rawAt.length > AFFILIATE_TEXT_MAX) return null;
  const code = rawCode.trim();
  if (!AFFILIATE_CODE.test(code)) return null;
  const at = isoTime(rawAt.trim());
  if (!at || at.getTime() > now + AFFILIATE_FUTURE_SKEW_MS) return null;
  return { code: code.toUpperCase(), at: at.toISOString() };
}

/**
 * `affiliate` for the body: a fresh `{first?, last?}` built by the same rules as the dashboard's `sanitizeAffiliateLinks`
 * (own keys only, code shape and capitals, strict ISO `at`, one bad side dropped alone). Nothing usable, or any error while
 * reading it: undefined (the key is left out, body bytes unchanged). The dashboard sanitizes again on receipt.
 */
function safeAffiliate(a: unknown, now: number = Date.now()): AffiliateLinks | undefined {
  try {
    const o = affiliateRec(a);
    if (!o) return undefined;
    const first = affiliateLink(affiliateOwn(o, 'first'), now);
    const last = affiliateLink(affiliateOwn(o, 'last'), now);
    if (!first && !last) return undefined;
    return { ...(first ? { first } : {}), ...(last ? { last } : {}) };
  } catch {
    return undefined;
  }
}

/** POST body for the cart door (`/api/public/checkout`, contract 2). */
export function buildCartDoorBody(input: StartCartCheckoutInput) {
  const n = input.selectedInstallments;
  return compact({
    contract: 2,
    domain: input.domain,
    customer: compact({ ...input.customer }),
    items: input.items.map((i) => compact({ ...i })),
    storeBundles: Array.isArray(input.storeBundles) && input.storeBundles.length > 0 ? input.storeBundles : undefined,
    couponCode: input.couponCode,
    couponCodes: manyCodes(input.couponCodes),
    language: input.language,
    marketingConsent: input.marketingConsent,
    shipping_address: input.shippingAddress,
    selectedInstallments: typeof n === 'number' && Number.isInteger(n) && n > 1 ? n : undefined,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
    attribution: safeAttribution(input.attribution),
    affiliate: safeAffiliate(input.affiliate),
  });
}

/** POST body for the funnels door (`/api/public/funnels/checkout`, contract 2). */
export function buildFunnelDoorBody(input: StartFunnelCheckoutInput) {
  return compact({
    contract: 2,
    stepId: input.stepId,
    email: input.email,
    name: input.name,
    phone: input.phone,
    couponCode: input.couponCode,
    couponCodes: manyCodes(input.couponCodes),
    shipping_address: input.shippingAddress,
    utms: input.utms,
    session_id: input.sessionId,
    visitor_id: input.visitorId,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
    affiliate: safeAffiliate(input.affiliate),
  });
}
