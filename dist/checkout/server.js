"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/checkout/server.ts
var server_exports = {};
__export(server_exports, {
  CHECKOUT_ERROR_KEYS: () => CHECKOUT_ERROR_KEYS,
  CheckoutError: () => CheckoutError,
  buildCartDoorBody: () => buildCartDoorBody,
  buildFunnelDoorBody: () => buildFunnelDoorBody,
  checkoutErrorKey: () => checkoutErrorKey,
  getCheckoutCapabilities: () => getCheckoutCapabilities,
  isCheckoutError: () => isCheckoutError,
  maxInstallmentsFor: () => maxInstallmentsFor
});
module.exports = __toCommonJS(server_exports);

// src/checkout/capabilities.ts
function parseRules(x) {
  if (!Array.isArray(x)) return [];
  const out = [];
  for (const r of x) {
    if (!r || typeof r !== "object") continue;
    const { minAmount, maxPayments } = r;
    if (typeof minAmount === "number" && Number.isFinite(minAmount) && minAmount >= 0 && typeof maxPayments === "number" && Number.isInteger(maxPayments) && maxPayments >= 1) {
      out.push({ minAmount, maxPayments });
    }
  }
  return out;
}
async function getCheckoutCapabilities(domain, apiBaseUrl, timeoutMs = 5e3) {
  const none = { available: false, installmentsMax: 1, installmentRules: [] };
  try {
    const res = await fetch(
      `${apiBaseUrl.replace(/\/+$/, "")}/api/public/checkout-settings?domain=${encodeURIComponent(domain)}`,
      { signal: AbortSignal.timeout(timeoutMs) }
    );
    if (!res.ok) return none;
    const json = await res.json();
    const p = json?.payments;
    if (!p || p.available !== true) return none;
    const max = typeof p.installmentsMax === "number" && Number.isFinite(p.installmentsMax) ? Math.floor(p.installmentsMax) : 1;
    return { available: true, installmentsMax: Math.max(1, max), installmentRules: parseRules(p.installmentRules) };
  } catch {
    return none;
  }
}
function maxInstallmentsFor(total, capabilities) {
  const base = Number.isFinite(capabilities.installmentsMax) ? Math.max(1, Math.floor(capabilities.installmentsMax)) : 1;
  const rules = capabilities.installmentRules ?? [];
  if (rules.length === 0) return base;
  if (!Number.isFinite(total)) return 1;
  const t = Math.round(Math.max(0, total));
  const match = [...rules].sort((a, b) => b.minAmount - a.minAmount).find((r) => t >= r.minAmount);
  return match ? match.maxPayments : 1;
}

// src/checkout/bodies.ts
function compact(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== void 0) out[k] = v;
  return out;
}
function manyCodes(codes) {
  return Array.isArray(codes) && codes.length >= 2 ? codes : void 0;
}
var TOUCH_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gclid",
  "fbclid",
  "landing_path",
  "referrer_host",
  "at"
];
var TOUCH_VALUE_MAX = 200;
function isPlain(v) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}
function copyTouch(t) {
  if (!isPlain(t)) return null;
  const out = {};
  for (const k of TOUCH_KEYS) {
    const v = t[k];
    if (typeof v === "string") out[k] = v.slice(0, TOUCH_VALUE_MAX);
  }
  return out;
}
function safeAttribution(a) {
  try {
    if (!isPlain(a)) return void 0;
    return { first: copyTouch(a.first), last: copyTouch(a.last) };
  } catch {
    return void 0;
  }
}
var AFFILIATE_CODE = /^[A-Za-z0-9_-]{2,40}$/;
var AFFILIATE_TEXT_MAX = 80;
var AFFILIATE_MAX_KEYS = 8;
var AFFILIATE_FUTURE_SKEW_MS = 5 * 60 * 1e3;
var ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-](\d{2}):(\d{2}))$/;
function affiliateRec(v) {
  if (!isPlain(v)) return null;
  try {
    return Object.keys(v).length > AFFILIATE_MAX_KEYS ? null : v;
  } catch {
    return null;
  }
}
function affiliateOwn(o, key) {
  try {
    return Object.prototype.hasOwnProperty.call(o, key) ? o[key] : void 0;
  } catch {
    return void 0;
  }
}
function isoTime(text) {
  const m = ISO_TIME.exec(text);
  if (!m) return null;
  const [year, month, day, hour, minute] = [m[1], m[2], m[3], m[4], m[5]].map(Number);
  const second = m[6] === void 0 ? 0 : Number(m[6]);
  const offsetHour = m[8] === void 0 ? 0 : Number(m[8]);
  const offsetMinute = m[9] === void 0 ? 0 : Number(m[9]);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) return null;
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}
function affiliateLink(v, now) {
  const o = affiliateRec(v);
  if (!o) return null;
  const rawCode = affiliateOwn(o, "code");
  const rawAt = affiliateOwn(o, "at");
  if (typeof rawCode !== "string" || rawCode.length > AFFILIATE_TEXT_MAX) return null;
  if (typeof rawAt !== "string" || rawAt.length > AFFILIATE_TEXT_MAX) return null;
  const code = rawCode.trim();
  if (!AFFILIATE_CODE.test(code)) return null;
  const at = isoTime(rawAt.trim());
  if (!at || at.getTime() > now + AFFILIATE_FUTURE_SKEW_MS) return null;
  return { code: code.toUpperCase(), at: at.toISOString() };
}
function safeAffiliate(a, now = Date.now()) {
  try {
    const o = affiliateRec(a);
    if (!o) return void 0;
    const first = affiliateLink(affiliateOwn(o, "first"), now);
    const last = affiliateLink(affiliateOwn(o, "last"), now);
    if (!first && !last) return void 0;
    return { ...first ? { first } : {}, ...last ? { last } : {} };
  } catch {
    return void 0;
  }
}
function buildCartDoorBody(input) {
  const n = input.selectedInstallments;
  return compact({
    contract: 2,
    domain: input.domain,
    customer: compact({ ...input.customer }),
    items: input.items.map((i) => compact({ ...i })),
    storeBundles: Array.isArray(input.storeBundles) && input.storeBundles.length > 0 ? input.storeBundles : void 0,
    couponCode: input.couponCode,
    couponCodes: manyCodes(input.couponCodes),
    language: input.language,
    marketingConsent: input.marketingConsent,
    shipping_address: input.shippingAddress,
    selectedInstallments: typeof n === "number" && Number.isInteger(n) && n > 1 ? n : void 0,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
    attribution: safeAttribution(input.attribution),
    affiliate: safeAffiliate(input.affiliate)
  });
}
function buildFunnelDoorBody(input) {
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
    affiliate: safeAffiliate(input.affiliate)
  });
}

// src/checkout/errors.ts
var KNOWN = /* @__PURE__ */ new Set([
  "generic",
  "invalid_request",
  "order_not_found",
  "module_disabled",
  "gateway_not_configured",
  "unsupported_provider",
  "prerequisite_missing",
  "cohort_unavailable",
  "cohort_dates_unavailable",
  "cohort_identity_registered",
  "coupon_limit_reached",
  "coupon_invalid",
  "coupon_not_combinable",
  "too_many_coupons",
  "product_unavailable",
  "subscription_unavailable",
  "invalid_return_url",
  "payment_unavailable",
  "upsell_unavailable",
  "installments_unavailable",
  "shipping_address_required",
  "bundle_price_changed",
  "bundle_item_unsupported",
  "bundle_edit_unavailable",
  "bundle_selection_invalid"
]);
var CHECKOUT_ERROR_KEYS = [...KNOWN, "rate_limited", "network"];
var BRAND = /* @__PURE__ */ Symbol.for("upgradeshop.checkout.error");
function isCheckoutError(e) {
  return typeof e === "object" && e !== null && e[BRAND] === true;
}
var _a, _b;
var CheckoutError = class extends (_b = Error, _a = BRAND, _b) {
  constructor(key, status, items, coupon, totalMinor, bundle) {
    super(key);
    this[_a] = true;
    if (items) this.items = items;
    if (coupon?.couponCode !== void 0) this.couponCode = coupon.couponCode;
    if (coupon?.conflictsWith !== void 0) this.conflictsWith = coupon.conflictsWith;
    if (coupon?.coupons !== void 0) this.coupons = coupon.coupons;
    if (totalMinor !== void 0) this.totalMinor = totalMinor;
    if (bundle?.wholeTotalMinor !== void 0) this.wholeTotalMinor = bundle.wholeTotalMinor;
    if (bundle?.reason !== void 0) this.reason = bundle.reason;
    if (bundle?.ids !== void 0) this.ids = bundle.ids;
    this.name = "CheckoutError";
    this.key = key;
    this.status = status;
  }
};
function checkoutErrorKey(status, code) {
  if (status === 429) return "rate_limited";
  if (typeof code === "string" && KNOWN.has(code)) return code;
  return "generic";
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  CHECKOUT_ERROR_KEYS,
  CheckoutError,
  buildCartDoorBody,
  buildFunnelDoorBody,
  checkoutErrorKey,
  getCheckoutCapabilities,
  isCheckoutError,
  maxInstallmentsFor
});
