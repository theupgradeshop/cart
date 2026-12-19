// Tool loaders, called only when the tool's category is allowed. Plain browser code, idempotent per page.

import { cookieDomainCandidates, type ConsentCategory } from './logic';

/** A Meta Pixel id is all digits; anything else is never put into the inline snippet. */
const PIXEL_ID = /^\d{1,20}$/;
/** A GA measurement id (G-XXXX, UA-..., AW-...) never contains anything outside these characters. */
const GA_ID = /^[A-Za-z0-9-]{3,40}$/;

// Pages whose address IS the capability, a language prefix allowed: /s/<id> and /g/<code> (Forms Pro result and group join),
// /d/<shortCode> (bearer download link), /book/(g|cancel|reschedule)/<token> (booking guest links) and /result (the emailed link
// carries its one-time secret in the #claim= fragment, which the address a tool reads can include).
const CAPABILITY_PATH = /^\/(?:[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?\/)?(?:(?:[sdg]|book\/(?:g|cancel|reschedule))\/[^/]|result(?:\/|$))/;
/** A one-time sign-in handoff parameter: portal_handoff (/api/auth/portal-callback), visit_handoff (/api/hub/visit-callback). */
const HANDOFF_KEY = /^[a-z_]*handoff$/;
const CAPABILITY_INSIDE = /\/(?:[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?\/)?[sg]\/[0-9a-f]{32}(?![0-9a-f])/;

function decodeAll(value: string): string[] {
  const out = [value];
  let current = value;
  for (let i = 0; i < 3; i++) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      break;
    }
    if (next === current) break;
    out.push(next);
    current = next;
  }
  return out;
}

export function isCapabilityPath(pathname: string | null | undefined): boolean {
  return typeof pathname === 'string' && decodeAll(pathname).some((d) => CAPABILITY_PATH.test(d));
}

/**
 * True when the query holds a capability. Named parameters (same names as the site's TOKEN_URL_PATTERNS, minus `orderId`):
 * `booking` (booking-resume token), `t` (guest-link token of /appointment?a=move|cancel&t=<token>, also the emailed order link),
 * `token` (/verify magic link, /set-password, /api/download), `p` (/pay/order/<id>?p=<pay token>), `code` (one-time / by-email lookup
 * code), `email` (by-email order lookup; personal data, never sent to tools) and any `*handoff` (portal_handoff, visit_handoff:
 * one-time sign-in codes). `orderId` is NOT one: the thank-you URL always carries it and the pixel must load there for Purchase.
 * Beyond the names, any decoded value that holds a capability address (/s/<32 hex>, /g/<32 hex>) counts.
 */
export function searchCarriesCapability(search: string | null | undefined): boolean {
  if (typeof search !== 'string' || search === '') return false;
  const values = [search.replace(/^\?/, '')];
  try {
    const params = new URLSearchParams(search);
    if (params.has('booking')) return true;
    if (params.has('t')) return true; // /appointment?a=move|cancel&t=<token>: the guest-link token names one booking and moves or cancels it
    if (params.has('token')) return true; // /verify?token=<single-use magic-link token>, /set-password?token=, /api/download?token=
    if (params.has('p')) return true; // /pay/order/<id>?p=<pay token>
    if (params.has('code')) return true; // one-time code (OTP / by-email order lookup)
    if (params.has('email')) return true; // by-email order lookup; personal data, never sent to tools
    let handoff = false as boolean;
    params.forEach((v, key) => {
      if (HANDOFF_KEY.test(key)) handoff = true; // portal_handoff / visit_handoff: one-time sign-in handoff codes
      values.push(v);
    });
    if (handoff) return true;
  } catch {
    // the raw string is still checked
  }
  return values.some((v) => decodeAll(v).some((d) => CAPABILITY_INSIDE.test(d)));
}

/** No pixel / analytics on a capability address, nor on a page whose query carries one. */
export function onCapabilityPage(): boolean {
  return isCapabilityPath(window.location.pathname) || searchCarriesCapability(window.location.search);
}

/** True when a history target (as given to pushState / replaceState) is a capability address on this origin. */
export function isCapabilityUrl(target: string | URL | null | undefined): boolean {
  if (target === null || target === undefined) return false;
  try {
    const u = new URL(String(target), window.location.href);
    if (u.origin !== window.location.origin) return false;
    return isCapabilityPath(u.pathname) || searchCarriesCapability(u.search);
  } catch {
    return false;
  }
}

/** True once a pixel, GA or a site script was loaded in this page-life (only a full reload takes them away). */
export function consentToolsLoaded(): boolean {
  return (window as unknown as { __tusConsentLoaded?: boolean }).__tusConsentLoaded === true;
}
function markLoaded(): void {
  (window as unknown as { __tusConsentLoaded?: boolean }).__tusConsentLoaded = true;
}

type Win = Window & { __tusConsentPixel?: boolean; fbq?: unknown; dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void; __tusConsentGa?: string; __tusConsentReferrerShielded?: boolean };

/**
 * `document.referrer` for a tool: when the visitor arrived from a same-origin capability address (e.g. /verify?token=... then a
 * link or redirect to a normal page), the real referrer would carry the secret, so it becomes `origin + '/'`. Else as is.
 */
export function safeReferrer(): string {
  let ref = '';
  try {
    ref = document.referrer || '';
    if (ref === '') return '';
    const u = new URL(ref);
    if (u.origin === window.location.origin && isCapabilityUrl(ref)) return window.location.origin + '/';
  } catch {
    // an unparsable referrer is passed on unchanged
  }
  return ref;
}

/**
 * Idempotent. Shadows `document.referrer` with the sanitised value before a tool loads, so fbevents.js (`rl`) never reads a capability
 * address. Returns true when it redefined the referrer (now or on an earlier call in this page-life), false when the referrer was left alone.
 */
export function shieldCapabilityReferrer(): boolean {
  const w = window as Win;
  try {
    const safe = safeReferrer();
    if (safe !== (document.referrer || '')) {
      Object.defineProperty(document, 'referrer', { configurable: true, get: () => safe });
      w.__tusConsentReferrerShielded = true;
    }
  } catch {
    // never break loading
  }
  return w.__tusConsentReferrerShielded === true;
}

/** The sanitised referrer to hand to gtag as `page_referrer`, only when the shield changed it; else '' (gtag keeps its own referrer handling). */
function shieldedReferrer(): string {
  return (window as Win).__tusConsentReferrerShielded === true ? document.referrer || '' : '';
}

/**
 * Meta documents no cookie-domain option: fbevents.js writes `_fbp` on the highest domain that accepts a cookie (`.upgradeshop.ai` on a
 * platform subdomain), and only when no `_fbp` exists. So, when none exists, we write it first, host-only, in Meta's documented format
 * `fb.<subdomainIndex>.<creationTimeMs>.<random>` (subdomainIndex = dot-separated labels of the host minus 1). Call it only once
 * marketing consent is granted. Skipped on an IP address or a single-label host (localhost). Returns true when it wrote the cookie.
 */
export function seedHostOnlyFbp(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const host = window.location.hostname;
    if (cookieDomainCandidates(host).length === 0) return false;
    if (/(?:^|;\s*)_fbp=/.test(document.cookie)) return false;
    const index = host.split('.').filter(Boolean).length - 1;
    const random = String(Math.floor(Math.random() * 9e9) + 1e9);
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `_fbp=fb.${index}.${Date.now()}.${random}; path=/; max-age=7776000; SameSite=Lax${secure}`;
    return true;
  } catch {
    return false; // never break loading
  }
}

/** Dashboard hosts: their cookies are never touched. */
const DASHBOARD_HOSTS = ['app.upgradeshop.ai', 'app.staging.upgradeshop.ai'];

/**
 * One-time cleanup for sites served at a `*.upgradeshop.ai` host: an earlier version let gtag put this measurement id's `_ga_<id>` cookie
 * on `.upgradeshop.ai`, where it rode along on every request to the dashboard. Expires only that cookie, at `upgradeshop.ai` and
 * `.upgradeshop.ai` (a host-only cookie is never touched by a parent-domain expiry), before gtag.js loads. Never `_ga`, `_gid`, `_fbp`
 * or `_fbc` (other sites share them), never on the dashboard hosts. Returns true when it expired something.
 */
export function expireSharedGaCookie(gaId: string): boolean {
  try {
    const host = window.location.hostname.toLowerCase();
    if (!host.endsWith('.upgradeshop.ai') || DASHBOARD_HOSTS.includes(host)) return false;
    const m = /^G-([A-Za-z0-9]+)$/i.exec(gaId);
    if (!m) return false;
    const name = `_ga_${m[1]}`;
    const expire = 'expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/';
    document.cookie = `${name}=; ${expire}; domain=upgradeshop.ai`;
    document.cookie = `${name}=; ${expire}; domain=.upgradeshop.ai`;
    return true;
  } catch {
    return false;
  }
}

/** Meta Pixel: `autoConfig` off BEFORE init (no click hrefs / page metadata sent), then PageView. Returns true if started. */
export function loadMetaPixel(pixelId: string | null | undefined): boolean {
  if (!pixelId || !PIXEL_ID.test(pixelId) || onCapabilityPage()) return false;
  const w = window as Win;
  if (w.fbq) return false;
  shieldCapabilityReferrer();
  const f = w as unknown as Record<string, any>;
  const n: any = function (...args: unknown[]) {
    if (n.callMethod) n.callMethod.apply(n, args);
    else n.queue.push(args);
  };
  // the pixel must never track history changes itself (it would send the new address, even a capability one):
  // the package sends PageView on route changes (`sendMetaPageView`). Set before fbevents.js is added.
  n.disablePushState = true;
  f.fbq = n;
  if (!f._fbq) f._fbq = n;
  n.push = n;
  n.loaded = true;
  n.version = '2.0';
  n.queue = [];
  seedHostOnlyFbp(); // before fbevents.js, which would otherwise put _fbp on the shared parent domain
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://connect.facebook.net/en_US/fbevents.js';
  (document.head || document.documentElement).appendChild(s);
  n('set', 'autoConfig', false, pixelId);
  n('init', pixelId);
  n('track', 'PageView');
  w.__tusConsentPixel = true;
  markLoaded();
  return true;
}

/** One manual Meta PageView for the current address. No-op when the pixel is not ours or on a capability page. */
export function sendMetaPageView(): boolean {
  const w = window as Win;
  if (!w.__tusConsentPixel || typeof w.fbq !== 'function' || onCapabilityPage()) return false;
  (w.fbq as (...a: unknown[]) => void)('track', 'PageView');
  return true;
}

/** Google Analytics (gtag.js). Returns true if started. */
export function loadGoogleAnalytics(gaId: string | null | undefined): boolean {
  if (!gaId || !GA_ID.test(gaId) || onCapabilityPage()) return false;
  const w = window as Win;
  if (w.__tusConsentGa === gaId) return false;
  w.__tusConsentGa = gaId;
  shieldCapabilityReferrer();
  w.dataLayer = w.dataLayer || [];
  w.gtag =
    w.gtag ||
    function gtag(...args: unknown[]) {
      // gtag.js reads the `arguments` object, not an array
      (w.dataLayer as unknown[]).push(arguments.length ? arguments : args);
    };
  expireSharedGaCookie(gaId); // before gtag.js, so it creates a fresh host cookie
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`;
  (document.head || document.documentElement).appendChild(s);
  w.gtag('js', new Date());
  // page views are sent by us, only off capability pages (gtag's own history page views would send the address)
  const referrer = shieldedReferrer();
  // cookie_domain = this host: without it gtag writes _ga cookies on the highest parent domain (.upgradeshop.ai on a platform site)
  const cookieDomain = window.location.hostname;
  w.gtag(
    'config',
    gaId,
    referrer
      ? { send_page_view: false, cookie_domain: cookieDomain, page_referrer: referrer }
      : { send_page_view: false, cookie_domain: cookieDomain },
  );
  markLoaded();
  sendGaPageView();
  return true;
}

/** One manual GA page_view for the current address. No-op when GA is not running or on a capability page. */
export function sendGaPageView(): boolean {
  const w = window as Win;
  if (!w.__tusConsentGa || typeof w.gtag !== 'function' || onCapabilityPage()) return false;
  const referrer = shieldedReferrer();
  w.gtag('event', 'page_view', {
    page_location: window.location.href.split('#')[0], // never the hash
    page_path: window.location.pathname + window.location.search,
    page_title: document.title,
    ...(referrer ? { page_referrer: referrer } : {}),
    send_to: w.__tusConsentGa,
  });
  return true;
}

export interface ConsentScriptItem {
  /** Stable id of the script (a hash of placement + content is used when absent). */
  id?: string | number;
  /** `head`, `body_start`/`bodyStart`, `body_end`/`bodyEnd` (any other value lands at the body end). */
  placement: 'head' | 'body_start' | 'bodyStart' | 'body_end' | 'bodyEnd' | string;
  content: string;
  /** necessary | analytics | marketing | null (null counts as marketing). */
  category?: 'necessary' | ConsentCategory | null;
}

export function scriptCategory(item: ConsentScriptItem): 'necessary' | ConsentCategory {
  return item.category === 'necessary' || item.category === 'analytics' ? item.category : 'marketing';
}

function normalizePlacement(placement: string): 'head' | 'bodyStart' | 'bodyEnd' {
  if (placement === 'head') return 'head';
  if (placement === 'body_start' || placement === 'bodyStart') return 'bodyStart';
  return 'bodyEnd';
}

/** FNV-1a 32-bit hash, base 36: a stable key for an item that has no id. */
function hashScript(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/**
 * Injects the site scripts whose category is allowed (`necessary` always), and nothing at all on a capability page. `allowed` is the effective choice map.
 * Each item is injected once per page. Returns the items injected by this call.
 */
export function injectConsentScripts(
  items: ConsentScriptItem[] | null | undefined,
  allowed: Record<ConsentCategory, boolean>,
): ConsentScriptItem[] {
  const done: ConsentScriptItem[] = [];
  if (!Array.isArray(items) || typeof document === 'undefined') return done;
  // Site scripts are third-party code that can read location.href: on a capability address nothing runs, not even `necessary`.
  if (onCapabilityPage()) return done;
  shieldCapabilityReferrer();
  items.forEach((item) => {
    if (!item || typeof item.content !== 'string' || !item.content.trim()) return;
    const cat = scriptCategory(item);
    if (cat !== 'necessary' && !allowed[cat]) return;
    const placement = normalizePlacement(item.placement);
    const key = `${placement}:${item.id ?? hashScript(`${placement}\n${item.content}`)}`;
    const marks = ((window as unknown as { __tusConsentScripts?: Set<string> }).__tusConsentScripts ??= new Set());
    if (marks.has(key)) return;
    marks.add(key);
    const host = placement === 'head' ? document.head : document.body;
    if (!host) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = item.content;
    const nodes = Array.from(tpl.content.childNodes).map((node) => {
      if (node.nodeName !== 'SCRIPT') return node;
      // a parsed <script> never runs: rebuild it
      const old = node as HTMLScriptElement;
      const fresh = document.createElement('script');
      for (const a of Array.from(old.attributes)) fresh.setAttribute(a.name, a.value);
      fresh.text = old.text;
      return fresh;
    });
    if (placement === 'bodyStart') {
      for (const n of nodes.reverse()) host.insertBefore(n, host.firstChild);
    } else {
      for (const n of nodes) host.appendChild(n);
    }
    done.push(item);
    markLoaded();
  });
  return done;
}
