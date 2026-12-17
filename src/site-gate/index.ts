// Under-construction gate (`@upgradeshop/cart/site-gate`, since v1.7.4, `deployedHidden` v1.16.0; spec websites-o-p D5, council 2026-10-31).
// Server-safe entry: NO 'use client', no React. Runs first in a site's middleware/proxy.
//
// siteGate(req, opts) -> Response | null.  null = "not gated, carry on" (mode off, skipped path, no answer known yet
// on a site that was not deployed hidden, or ANY error inside such a site: the whole body is wrapped, a bug here never
// takes a site down). A site deployed hidden (`deployedHidden: true`) gets the coming-soon view instead of null whenever
// no answer is known yet, so a cold start with the dashboard down never opens it. Memory only, nothing is saved.
//
// UC mode is a presentation/search signal over already-public content, NOT access control.
import { NextResponse, type NextRequest } from 'next/server.js';
import {
  PASS_COOKIE,
  PREVIEW_COOKIE,
  PREVIEW_PARAM,
  VIEW_COOKIE,
  VIEW_PARAM,
  type SiteGateVariant,
  type SiteGateView,
} from './shared';

export type { SiteGateView, SiteGateVariant } from './shared';

export interface SiteGateOptions {
  /** The site's public host, as registered in the dashboard (e.g. `camoflash.co.il`). */
  domain: string;
  /** Dashboard base URL (e.g. `https://app.upgradeshop.ai`). */
  platformUrl: string;
  /** The site's own extra skip (its thank-you route). Build it with `thankYouSkip`. */
  extraSkip?: (pathname: string) => boolean;
  /** Test seam; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /**
   * Extra request headers for the visitor rewrite (e.g. the site's `x-tus-language`, which its own language
   * handling would have set after the gate). Applied after the gate strips `x-tus-site-*` / `x-tus-uc-*`; it can
   * never override `x-tus-uc-variant` / `x-tus-uc-business-name`. A throw is ignored (no extra headers).
   */
  rewriteRequestHeaders?: (req: NextRequest) => Record<string, string>;
  /**
   * The site was deployed hidden (its own env setting; only exactly `true` counts, the package reads no env).
   * Until the dashboard has given a KNOWN answer, such a site shows coming soon instead of opening: on a cold start
   * with the dashboard down or not knowing the address, and when an error or a missing setting stops the gate.
   * A known last answer always decides first. Without it (the default) a cold start opens the site.
   */
  deployedHidden?: boolean;
}

export interface SiteGateAnswer {
  on: boolean;
  view: SiteGateView;
  variant: SiteGateVariant;
  businessName: string;
  /** Ink for the banner variant; the dashboard may omit it (default "light"). */
  bannerInk: 'dark' | 'light';
}

// ---------------------------------------------------------------- skip list

const SKIP_PREFIXES = ['/api', '/_next', '/preview', '/brand-icon', '/d', '/l'];
/** The render route. NOT skipped: it is gated like any page (a direct request never renders it in public). */
const COMING_SOON_PATH = '/site-coming-soon';
/** `/site-coming-soon` with an optional language prefix (`/he/…`, `/pt-br/…`) and optional trailing slash. */
const COMING_SOON_RE = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?site-coming-soon\/?$/i;
const FILE_EXT_RE = /\.[A-Za-z0-9]+$/;
const SKIP_EXACT = ['/robots.txt', '/sitemap.xml'];

function underSegment(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + '/');
}

/** Paths the gate never touches. Segment-boundary matches only: `/api-docs` and `/preview-x` are gated. */
export function isSiteGateSkipped(pathname: string): boolean {
  if (SKIP_EXACT.includes(pathname)) return true;
  // Static files (favicon.ico, /x/file.ext): only when the LAST segment carries an extension.
  const last = pathname.slice(pathname.lastIndexOf('/') + 1);
  if (FILE_EXT_RE.test(last)) return true;
  return SKIP_PREFIXES.some((p) => underSegment(pathname, p));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');
}

/**
 * Build a site's `extraSkip` for its thank-you route(s). `path` is the site's own path (`/thank-you`,
 * `/checkout/thank-you`) or a list of them (add the `/checkout-thank-you` CMS slug where the site has it).
 * Matches at a segment boundary, with or without a trailing slash, optionally behind one language prefix
 * (codes taken from the site's enabled languages, regex-escaped). `<path>-x` does NOT match.
 */
export function thankYouSkip(path: string | string[], enabledLanguages: string[]): (pathname: string) => boolean {
  const paths = (Array.isArray(path) ? path : [path])
    .map((p) => '/' + p.trim().replace(/^\/+|\/+$/g, ''))
    .filter((p) => p !== '/');
  if (paths.length === 0) return () => false;
  const langs = enabledLanguages.filter((l) => typeof l === 'string' && l.length > 0).map(escapeRegExp);
  const langPart = langs.length ? `(?:/(?:${langs.join('|')}))?` : '';
  const re = new RegExp(`^${langPart}(?:${paths.map(escapeRegExp).join('|')})(?:/.*)?$`);
  return (pathname: string) => re.test(pathname);
}

// ---------------------------------------------------------------- tokens

const MAX_TOKEN_LEN = 1024;
const PASS_RE = /^[A-Za-z0-9_-]{1,900}\.[A-Za-z0-9_-]{1,300}$/;
const PREVIEW_RE = /^[A-Za-z0-9_-]{16,128}$/;

function validPass(v: string | undefined): string | undefined {
  return v && v.length <= MAX_TOKEN_LEN && PASS_RE.test(v) ? v : undefined;
}
function validPreview(v: string | null | undefined): string | undefined {
  return v && v.length <= MAX_TOKEN_LEN && PREVIEW_RE.test(v) ? v : undefined;
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- fetch + cache

const TTL_MS = 5_000;
const BACKOFF_MS = 5_000;
const TIMEOUT_MS = 1_000;
const LRU_CAP = 64;
const FAILURE_LOG_INTERVAL_MS = 5 * 60_000;
const BUCKET_CAPACITY = 5;
const BUCKET_REFILL_PER_SEC = 5;
const MAX_NAME_LEN = 200;

interface Entry {
  answer: SiteGateAnswer | null;
  /** Last attempt (ok or failed): drives the tokenless revalidate/backoff clock. */
  at: number;
  /** Last SUCCESSFUL fetch: the only clock that makes an answer fresh. */
  okAt: number;
  lastOk: boolean;
  inflight: Promise<SiteGateAnswer | null> | null;
  lastFailureLogAt: number;
}

interface Tokens {
  pass?: string;
  preview?: string;
}

const VIEWS: readonly string[] = ['visitor', 'team', 'preview'];
const VARIANTS: readonly string[] = ['centered', 'split', 'banner'];

/** Lone surrogates -> U+FFFD (encodeURIComponent throws on them). */
function wellFormed(s: string): string {
  const w = (s as string & { toWellFormed?: () => string }).toWellFormed;
  if (typeof w === 'function') return w.call(s);
  return s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

/** At most MAX_NAME_LEN code points (never splits a surrogate pair), well-formed. */
function cleanName(s: string): string {
  try {
    return wellFormed(Array.from(s).slice(0, MAX_NAME_LEN).join(''));
  } catch {
    return '';
  }
}

function encodeName(s: string): string {
  try {
    return encodeURIComponent(wellFormed(s));
  } catch {
    return '';
  }
}

function parseAnswer(data: unknown): SiteGateAnswer | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.on !== 'boolean') return null;
  if (!d.on) return { on: false, view: 'visitor', variant: 'centered', businessName: '', bannerInk: 'light' };
  if (typeof d.view !== 'string' || !VIEWS.includes(d.view)) return null;
  if (typeof d.variant !== 'string' || !VARIANTS.includes(d.variant)) return null;
  if (typeof d.businessName !== 'string') return null;
  return {
    on: true,
    view: d.view as SiteGateView,
    variant: d.variant as SiteGateVariant,
    businessName: cleanName(d.businessName),
    bannerInk: d.bannerInk === 'dark' ? 'dark' : 'light',
  };
}

/** The dashboard answered 2xx but says no account has this address (`known: false`): NO answer, like an outage. */
const UNKNOWN = 'unknown' as const;

/** One dashboard call. Headers are built from scratch; req.headers is never copied. null = no answer, UNKNOWN = unknown address. */
async function fetchAnswer(
  domain: string,
  platformUrl: string,
  tokens: Tokens,
  fetchImpl: typeof fetch,
): Promise<SiteGateAnswer | null | typeof UNKNOWN> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, TIMEOUT_MS);
  });
  const work = (async () => {
    const headers = new Headers({ accept: 'application/json' });
    if (tokens.pass) headers.set('x-tus-site-pass', tokens.pass);
    if (tokens.preview) headers.set('x-tus-site-preview', tokens.preview);
    const url = `${platformUrl.replace(/\/+$/, '')}/api/public/site-gate?domain=${encodeURIComponent(domain)}`;
    const res = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal, cache: 'no-store', redirect: 'manual' });
    if (!res.ok) return null; // 3xx (manual), 404, 429, 5xx: unreachable
    const data: unknown = await res.json();
    if (data && typeof data === 'object' && (data as Record<string, unknown>).known === false) return UNKNOWN;
    return parseAnswer(data); // an older dashboard sends no `known` key: a plain { on: false } is a known "off"
  })().catch(() => null);
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function newEntry(): Entry {
  return { answer: null, at: 0, okAt: 0, lastOk: true, inflight: null, lastFailureLogAt: 0 };
}

/** Tokenless entries live outside the LRU so a flood of distinct tokens can never evict last-known. */
const tokenless = new Map<string, Entry>();
const tokened = new Map<string, Entry>(); // bounded LRU
let bucketTokens = BUCKET_CAPACITY;
let bucketAt = 0;

function takeBucket(now: number): boolean {
  if (bucketAt === 0) bucketAt = now;
  bucketTokens = Math.min(BUCKET_CAPACITY, bucketTokens + ((now - bucketAt) / 1000) * BUCKET_REFILL_PER_SEC);
  bucketAt = now;
  if (bucketTokens < 1) return false;
  bucketTokens -= 1;
  return true;
}

/** Test helper: forget every cache entry and refill the token bucket. */
export function __resetSiteGateForTests(): void {
  tokenless.clear();
  tokened.clear();
  bucketTokens = BUCKET_CAPACITY;
  bucketAt = 0;
}

/** Test helper: how many entries each cache holds (the token LRU is bounded). */
export function __siteGateCacheSizes(): { tokened: number; tokenless: number } {
  return { tokened: tokened.size, tokenless: tokenless.size };
}

function refresh(
  entry: Entry,
  domain: string,
  platformUrl: string,
  tokens: Tokens,
  fetchImpl: typeof fetch,
  logFailures: boolean,
  dropOnFailure = false,
  hidden = false,
): Promise<SiteGateAnswer | null> {
  if (!entry.inflight) {
    entry.inflight = (async () => {
      const result = await fetchAnswer(domain, platformUrl, tokens, fetchImpl);
      const answer = result === UNKNOWN ? null : result;
      const now = Date.now();
      if (answer) {
        entry.answer = answer; // only a 2xx with a valid body writes the cache
        entry.okAt = now;
        if (!entry.lastOk && logFailures) console.info(`[site-gate] the dashboard answers again for ${domain}`);
        entry.lastOk = true;
      } else {
        if (logFailures && (entry.lastOk || now - entry.lastFailureLogAt >= FAILURE_LOG_INTERVAL_MS)) {
          entry.lastFailureLogAt = now;
          console.error(
            (result === UNKNOWN
              ? `[site-gate] the dashboard answered, but no account has the address ${domain} - `
              : `[site-gate] no usable answer from the dashboard for ${domain} - `) +
              (entry.answer
                ? 'serving the last-known answer'
                : hidden
                  ? 'no answer known yet, the site was deployed hidden: coming soon is shown'
                  : 'no answer known yet, the site is served OPEN'),
          );
        }
        entry.lastOk = false;
        if (dropOnFailure) entry.answer = null; // a token answer is never served past its TTL
      }
      entry.at = now;
      return answer;
    })().finally(() => {
      entry.inflight = null;
    });
  }
  return entry.inflight;
}

/** Tokenless: refresh awaited once the TTL is up (backoff after a failure), last-known kept through any outage. null = no known answer yet. */
async function getTokenless(
  domain: string,
  platformUrl: string,
  fetchImpl: typeof fetch,
  hidden: boolean,
): Promise<SiteGateAnswer | null> {
  let e = tokenless.get(domain);
  if (!e) {
    e = newEntry();
    tokenless.set(domain, e);
  }
  const now = Date.now();
  const stale = now - e.at >= (e.lastOk ? TTL_MS : BACKOFF_MS);
  if (!stale) return e.answer; // fresh, or backing off after a failure: last-known without waiting
  // Older than the TTL: wait for the refresh (1 s timeout, in-flight shared), never serve the old answer first.
  await refresh(e, domain, platformUrl, {}, fetchImpl, true, false, hidden);
  return e.answer; // on failure this is the last-known answer (null on a cold start)
}

/** Token-bearing: answer valid for one TTL only (never served stale); null = unreachable / over the cap. */
async function getTokened(
  key: string,
  domain: string,
  platformUrl: string,
  tokens: Tokens,
  fetchImpl: typeof fetch,
): Promise<SiteGateAnswer | null> {
  const now = Date.now();
  let e = tokened.get(key);
  if (e) {
    tokened.delete(key);
    tokened.set(key, e); // LRU touch
    if (e.answer && now - e.okAt < TTL_MS) return e.answer;
    if (e.inflight) return e.inflight;
    if (!e.lastOk && now - e.at < BACKOFF_MS) return null;
  }
  if (!takeBucket(now)) return null;
  if (!e) {
    e = newEntry();
    tokened.set(key, e);
    while (tokened.size > LRU_CAP) {
      const oldest = tokened.keys().next().value;
      if (oldest === undefined) break;
      tokened.delete(oldest);
    }
  }
  return refresh(e, domain, platformUrl, tokens, fetchImpl, false, true);
}

// ---------------------------------------------------------------- responses

const SECURE_HOST_COOKIE = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' };

/** Copy of `headers` without any `x-tus-site-*` / `x-tus-uc-*` entry (for a site's own pass-through headers). */
export function cleanGateRequestHeaders(headers: Headers): Headers {
  const h = new Headers(headers);
  const drop: string[] = [];
  h.forEach((_v, k) => {
    if (k.startsWith('x-tus-site-') || k.startsWith('x-tus-uc-')) drop.push(k);
  });
  for (const k of drop) h.delete(k);
  return h;
}

function cleanRequestHeaders(req: NextRequest): Headers {
  return cleanGateRequestHeaders(req.headers);
}

function visitorResponse(
  req: NextRequest,
  info: { variant: SiteGateVariant; businessName: string; bannerInk?: 'dark' | 'light' },
  deleteCookies: string[],
  extraHeaders?: (req: NextRequest) => Record<string, string>,
): NextResponse {
  const headers = cleanRequestHeaders(req);
  if (extraHeaders) {
    try {
      for (const [k, v] of Object.entries(extraHeaders(req) ?? {})) {
        const name = k.toLowerCase();
        if (name === 'x-tus-uc-variant' || name === 'x-tus-uc-business-name' || name === 'x-tus-uc-banner-ink') continue;
        headers.set(k, String(v));
      }
    } catch {
      // a broken hook never fails the rewrite
    }
  }
  headers.set('x-tus-uc-variant', info.variant);
  headers.set('x-tus-uc-banner-ink', info.bannerInk === 'dark' ? 'dark' : 'light');
  headers.set('x-tus-uc-business-name', encodeName(info.businessName));
  const res = NextResponse.rewrite(new URL('/site-coming-soon', req.url), {
    status: 503,
    headers: { 'Retry-After': '3600', 'Cache-Control': 'no-store' },
    request: { headers },
  });
  for (const name of deleteCookies) res.cookies.set(name, '', { ...SECURE_HOST_COOKIE, maxAge: 0 });
  if (req.cookies.get(VIEW_COOKIE)) res.cookies.set(VIEW_COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}

const VIEW_COOKIE_MAX_AGE = 30;

/**
 * Public origin of the request. The protocol comes from nginx's x-forwarded-proto when well-formed, else nextUrl.
 * The host is pinned: x-forwarded-host / host is used only when it equals the site's `domain` (case-insensitive,
 * port stripped); anything else, including a forged header, yields `domain` itself.
 */
function requestOrigin(req: NextRequest, domain: string): { proto: 'http' | 'https'; host: string } {
  const first = (v: string | null) => (v ? v.split(',')[0].trim() : '');
  const claimed = (first(req.headers.get('x-forwarded-host')) || first(req.headers.get('host'))).replace(/:\d{1,5}$/, '').toLowerCase();
  const host = claimed !== '' && claimed === domain.toLowerCase() ? claimed : domain;
  const fProto = first(req.headers.get('x-forwarded-proto')).toLowerCase();
  const proto = fProto === 'http' || fProto === 'https' ? fProto : req.nextUrl.protocol === 'https:' ? 'https' : 'http';
  return { proto, host };
}

/** Mode off: open (null), but expire a leftover team/preview bar cookie. */
function offResponse(req: NextRequest, pathname: string): Response | null {
  if (COMING_SOON_RE.test(pathname)) return null;
  if (!req.cookies.get(VIEW_COOKIE)) return null;
  const res = NextResponse.next();
  res.cookies.set(VIEW_COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}

function insideResponse(req: NextRequest, view: 'team' | 'preview', domain: string): NextResponse {
  const res = NextResponse.next({ request: { headers: cleanRequestHeaders(req) } });
  res.headers.set('Cache-Control', 'private, no-store');
  // Readable by the bar. Short and refreshed on every gated request, so it cannot outlive the mode for long.
  res.cookies.set(VIEW_COOKIE, view, {
    httpOnly: false,
    secure: requestOrigin(req, domain).proto === 'https',
    sameSite: 'lax',
    path: '/',
    maxAge: VIEW_COOKIE_MAX_AGE,
  });
  return res;
}

// ---------------------------------------------------------------- the gate

export async function siteGate(req: NextRequest, opts: SiteGateOptions): Promise<Response | null> {
  let result: Response | null = null;
  try {
    result = await gateInner(req, opts);
  } catch {
    result = null;
  }
  if (result === null && isComingSoonRequest(req)) {
    // The render route never renders in public unless the gate has put the visitor/team view in front of it.
    return new NextResponse('Not found', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return result;
}

function isComingSoonRequest(req: NextRequest): boolean {
  try {
    return COMING_SOON_RE.test(req.nextUrl.pathname);
  } catch {
    return false;
  }
}

async function gateInner(req: NextRequest, opts: SiteGateOptions): Promise<Response | null> {
  const hidden = opts.deployedHidden === true;
  try {
    const { domain, platformUrl } = opts;
    const hook = opts.rewriteRequestHeaders;
    const pathname = req.nextUrl.pathname;
    if (isSiteGateSkipped(pathname)) return null;
    try {
      if (opts.extraSkip && opts.extraSkip(pathname)) return null;
    } catch {
      if (!hidden) return null; // a throwing extraSkip on a hidden site counts as "not skipped"
    }
    if (!domain || !platformUrl) return hidden ? fallbackView(req, opts) : null;
    const fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

    const forceVisitor = req.nextUrl.searchParams.get(VIEW_PARAM) === 'visitor';
    const previewParamRaw = forceVisitor ? null : req.nextUrl.searchParams.get(PREVIEW_PARAM);

    // 1. A preview link click: verify the token alone, then cookie + 302 without the param.
    if (previewParamRaw !== null) {
      const candidate = validPreview(previewParamRaw);
      if (candidate) {
        const tokens: Tokens = { preview: candidate };
        const answer = await getTokened(await sha256Hex(`${domain}\n\n${candidate}`), domain, platformUrl, tokens, fetchImpl);
        if (answer && !answer.on) return offResponse(req, pathname);
        if (answer && answer.view !== 'visitor') {
          const target = req.nextUrl.clone();
          target.searchParams.delete(PREVIEW_PARAM);
          const o = requestOrigin(req, domain);
          const res = NextResponse.redirect(`${o.proto}://${o.host}${target.pathname}${target.search}`, 302);
          res.headers.set('Cache-Control', 'no-store');
          res.headers.set('Referrer-Policy', 'no-referrer');
          res.cookies.set(PREVIEW_COOKIE, candidate, SECURE_HOST_COOKIE); // session cookie: no maxAge
          return res;
        }
        if (answer) return visitorResponse(req, answer, [], hook); // invalid/turned-off link: visitor view, no cookie
        return await noTokenAnswer(req, domain, platformUrl, fetchImpl, hidden, pathname, hook);
      }
      // malformed value: nothing is forwarded; fall through as an ordinary request
    }

    // 2. Ordinary request: cookies decide which tokens (if any) go to the dashboard.
    const tokens: Tokens = {};
    if (!forceVisitor) {
      tokens.pass = validPass(req.cookies.get(PASS_COOKIE)?.value);
      tokens.preview = validPreview(req.cookies.get(PREVIEW_COOKIE)?.value);
    }
    const hasTokens = Boolean(tokens.pass || tokens.preview);

    if (!hasTokens) {
      const answer = await getTokenless(domain, platformUrl, fetchImpl, hidden);
      if (!answer) return noAnswerView(req, hidden, hook); // no known answer yet: open, or coming soon when deployed hidden
      if (!answer.on) return offResponse(req, pathname);
      return visitorResponse(req, answer, [], hook);
    }

    const key = await sha256Hex(`${domain}\n${tokens.pass ?? ''}\n${tokens.preview ?? ''}`);
    const answer = await getTokened(key, domain, platformUrl, tokens, fetchImpl);
    if (!answer) return await noTokenAnswer(req, domain, platformUrl, fetchImpl, hidden, pathname, hook);
    if (!answer.on) return offResponse(req, pathname);
    if (answer.view === 'visitor') {
      // A definitive 2xx "invalid" answer: the only time a cookie is deleted.
      const del: string[] = [];
      if (tokens.pass) del.push(PASS_COOKIE);
      if (tokens.preview) del.push(PREVIEW_COOKIE);
      return visitorResponse(req, answer, del, hook);
    }
    return insideResponse(req, answer.view, domain);
  } catch {
    // Any error: open, except a site deployed hidden (the last known answer decides, else coming soon).
    return hidden ? fallbackView(req, opts) : null;
  }
}

/** No known answer at all: open (null), or the coming-soon visitor view when the site was deployed hidden. */
function noAnswerView(req: NextRequest, hidden: boolean, hook?: SiteGateOptions['rewriteRequestHeaders']): Response | null {
  return hidden ? visitorResponse(req, { variant: 'centered', businessName: '' }, [], hook) : null;
}

/**
 * A token-bearing request got no answer of its own (down, slow, 429, malformed, unknown address, over the cap). It takes
 * the TOKENLESS answer for the domain instead (fetched through getTokenless when not known yet): known on = visitor
 * view, known off = open, still none = noAnswerView. The cookie is kept. Time: the token call and then this tokenless
 * call may each wait up to the 1 s timeout, so 2 s is the worst case. Each of the two waits at most once per 5 s backoff
 * window: the tokenless one per domain (shared by every request), the token one per token.
 */
async function noTokenAnswer(
  req: NextRequest,
  domain: string,
  platformUrl: string,
  fetchImpl: typeof fetch,
  hidden: boolean,
  pathname: string,
  hook?: SiteGateOptions['rewriteRequestHeaders'],
): Promise<Response | null> {
  const last = await getTokenless(domain, platformUrl, fetchImpl, hidden);
  if (!last) return noAnswerView(req, hidden, hook);
  if (!last.on) return offResponse(req, pathname);
  return visitorResponse(req, last, [], hook);
}

/**
 * Hidden site only, when the gate cannot run (an error, a missing domain or platformUrl): the skip list and `extraSkip`
 * still come first (a throwing `extraSkip` counts as "not skipped"), then the last known tokenless answer decides when
 * there is one (off = open), else coming soon. Never throws: when even the rewrite cannot be built, a plain 503 (a hidden
 * site is never opened by a fault); null only when the request has no readable path.
 */
function fallbackView(req: NextRequest, opts: SiteGateOptions): Response | null {
  let pathname: string;
  try {
    pathname = req.nextUrl.pathname;
    if (isSiteGateSkipped(pathname)) return null;
  } catch {
    return null;
  }
  try {
    try {
      if (opts.extraSkip && opts.extraSkip(pathname)) return null;
    } catch {
      // not skipped
    }
    const last = (typeof opts.domain === 'string' ? tokenless.get(opts.domain)?.answer : null) ?? null;
    if (last && !last.on) return offResponse(req, pathname);
    return visitorResponse(req, last ?? { variant: 'centered', businessName: '' }, [], opts.rewriteRequestHeaders);
  } catch {
    return new Response('Service Unavailable', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'Retry-After': '3600', 'Cache-Control': 'no-store' },
    });
  }
}
