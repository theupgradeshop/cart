import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';
import {
  CookieConsentProvider,
  useConsent,
  useCookieSettingsLink,
  useConsentScripts,
  injectConsentScripts,
  loadMetaPixel,
  loadGoogleAnalytics,
  consentToolsLoaded,
  regionGroupOf,
  resolveMode,
  pageActions,
  GEO_TIMEOUT_MS,
  type ConsentConfig,
  type ConsentState,
  type ConsentCategory,
} from '../src/consent';
import { trackLead } from '../src/tracking';
import { isCapabilityPath, isCapabilityUrl, onCapabilityPage, safeReferrer, searchCarriesCapability } from '../src/consent/loaders';

const KEY = 'test-cookie-consent';
const BOTH: ConsentCategory[] = ['analytics', 'marketing'];

function cfg(over: Partial<ConsentConfig> = {}): ConsentConfig {
  return {
    regions: { europe: 'ask', israel: 'notice', rest: 'notice' },
    privacyPath: '/privacy',
    categoriesInUse: BOTH,
    googleAnalyticsId: 'G-TEST123',
    metaPixelId: '123456789',
    ...over,
  };
}

let api: ConsentState;
let link: { visible: boolean; open: () => void; isUS: boolean };
function Probe() {
  api = useConsent();
  link = useCookieSettingsLink();
  return null;
}

function geo(country: string | null | 'fail' | 'hang') {
  const fn = vi.fn(async (_url: string, init?: RequestInit) => {
    if (country === 'fail') throw new Error('blocked');
    if (country === 'hang') {
      return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    }
    return { ok: true, json: async () => ({ country }) } as Response;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function mount(props: Partial<React.ComponentProps<typeof CookieConsentProvider>> = {}) {
  const { children: extra, ...rest } = props;
  const view = render(
    <CookieConsentProvider
      storageKey={KEY}
      legacyAcceptedMeans={['marketing']}
      config={cfg()}
      dashboardUrl="https://app.example.test"
      hasNoticeWords
      {...rest}
    >
      <Probe />
      {extra}
    </CookieConsentProvider>,
  );
  await act(async () => {});
  return view;
}

const gaScripts = () => document.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]').length;
const fbScripts = () => document.querySelectorAll('script[src*="connect.facebook.net"]').length;

function setCookie(name: string) {
  document.cookie = `${name}=1; path=/`;
}
const hasCookie = (name: string) => document.cookie.split(';').some((c) => c.trim().startsWith(name + '='));

function store(value: unknown) {
  window.localStorage.setItem(KEY, typeof value === 'string' ? value : JSON.stringify(value));
}

// the browser's own history methods, taken before any test mounts the provider (which wraps them once per page)
const NATIVE_PUSH = window.history.pushState;
const NATIVE_REPLACE = window.history.replaceState;

beforeEach(() => {
  window.history.pushState = NATIVE_PUSH;
  window.history.replaceState = NATIVE_REPLACE;
  delete (window as any).__tusConsentHistoryPatched;
  window.history.replaceState({}, '', '/');
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  for (const k of ['fbq', '_fbq', 'gtag', 'dataLayer', '__tusConsentGa', '__tusConsentScripts', '__tusConsentLoaded', '__tusConsentReferrerShielded']) delete (window as any)[k];
  vi.spyOn(pageActions, 'reload').mockImplementation(() => {});
  vi.spyOn(pageActions, 'assign').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const n of ['_ga', '_gid', '_ga_ABC', '_fbp', '_fbc']) document.cookie = `${n}=; path=/; max-age=0`;
  delete (navigator as any).globalPrivacyControl;
  delete (document as any).referrer;
});

function setGpc(value: unknown = true) {
  Object.defineProperty(navigator, 'globalPrivacyControl', { value, configurable: true });
}

describe('regions', () => {
  it('maps countries to groups', () => {
    expect(regionGroupOf('DE')).toBe('europe');
    expect(regionGroupOf('is')).toBe('europe');
    expect(regionGroupOf('NO')).toBe('europe');
    expect(regionGroupOf('LI')).toBe('europe');
    expect(regionGroupOf('GB')).toBe('europe');
    expect(regionGroupOf('CH')).toBe('europe');
    expect(regionGroupOf('IL')).toBe('israel');
    expect(regionGroupOf('US')).toBe('rest');
    expect(regionGroupOf(null)).toBeNull();
    expect(regionGroupOf('XX')).toBeNull();
    expect(regionGroupOf('T1')).toBeNull();
    expect(regionGroupOf('garbage')).toBeNull();
  });

  it('owner modes apply per group; unknown country is always ask', () => {
    const c = cfg({ regions: { europe: 'notice', israel: 'ask', rest: 'notice' } });
    expect(resolveMode('FR', c)).toBe('notice');
    expect(resolveMode('IL', c)).toBe('ask');
    expect(resolveMode(null, c)).toBe('ask');
  });
});

describe('ask mode (Europe)', () => {
  it('draws the banner, runs nothing until the visitor answers, then loads after Accept', async () => {
    geo('DE');
    await mount();
    expect(api.ready && api.active).toBe(true);
    expect(api.mode).toBe('ask');
    expect(api.bannerOpen).toBe(true);
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(gaScripts()).toBe(0);
    expect(fbScripts()).toBe(0);
    act(() => api.acceptAll());
    expect(api.bannerOpen).toBe(false);
    expect(api.choices).toEqual({ analytics: true, marketing: true });
    expect(gaScripts()).toBe(1);
    expect(fbScripts()).toBe(1);
    expect(typeof (window as any).fbq).toBe('function');
    const saved = JSON.parse(window.localStorage.getItem(KEY) as string);
    expect(saved.mode).toBe('ask');
    expect(saved.asked).toEqual(['analytics', 'marketing']);
    expect(saved.choices).toEqual({ analytics: true, marketing: true });
  });

  it('Decline loads nothing and is kept', async () => {
    geo('FR');
    await mount();
    act(() => api.declineAll());
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(gaScripts() + fbScripts()).toBe(0);
    expect(pageActions.reload).not.toHaveBeenCalled(); // off -> off is not a withdrawal
  });

  it('loads only the category that was allowed', async () => {
    geo('DE');
    await mount();
    act(() => api.save({ analytics: true, marketing: false }));
    expect(gaScripts()).toBe(1);
    expect(fbScripts()).toBe(0);
  });
});

describe('notice mode (Israel, rest of world)', () => {
  it('runs the tools from the first visit and still shows the notice', async () => {
    geo('IL');
    await mount();
    expect(api.mode).toBe('notice');
    expect(api.choices).toEqual({ analytics: true, marketing: true });
    expect(api.bannerOpen).toBe(true);
    expect(gaScripts()).toBe(1);
    expect(fbScripts()).toBe(1);
    act(() => api.acceptAll()); // the notice OK
    expect(api.bannerOpen).toBe(false);
    expect(api.choices).toEqual({ analytics: true, marketing: true });
    expect(pageActions.reload).not.toHaveBeenCalled();
  });

  it('rest of world is notice too, and a stored off keeps the tool off', async () => {
    geo('US');
    store({ mode: 'notice', asked: BOTH, choices: { analytics: true, marketing: false }, at: 1 });
    await mount();
    expect(api.mode).toBe('notice');
    expect(api.bannerOpen).toBe(false);
    expect(api.choices).toEqual({ analytics: true, marketing: false });
    expect(gaScripts()).toBe(1);
    expect(fbScripts()).toBe(0);
  });

  it('is refused without notice words: inactive, nothing loads, one console.error', async () => {
    geo('IL');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await mount({ hasNoticeWords: undefined });
    expect(api.active).toBe(false);
    expect(api.bannerOpen).toBe(false);
    expect(link.visible).toBe(false);
    expect(gaScripts() + fbScripts()).toBe(0);
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toContain('notice');
  });

  it('a notice region does not need notice words to still ask in Europe', async () => {
    geo('DE');
    await mount({ hasNoticeWords: undefined });
    expect(api.active).toBe(true);
    expect(api.bannerOpen).toBe(true);
  });
});

describe('unknown country, blocked or slow region call', () => {
  it('country null -> ask and active', async () => {
    geo(null);
    await mount();
    expect(api.mode).toBe('ask');
    expect(api.active && api.bannerOpen).toBe(true);
  });

  it('a blocked call (fetch throws) still draws the ask banner', async () => {
    geo('fail');
    await mount();
    expect(api.ready).toBe(true);
    expect(api.mode).toBe('ask');
    expect(api.active && api.bannerOpen).toBe(true);
    expect(api.choices).toEqual({ analytics: false, marketing: false });
  });

  it('a server error answer -> ask', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    await mount();
    expect(api.mode).toBe('ask');
    expect(api.bannerOpen).toBe(true);
  });

  it('a call that never answers is cut at 1.5 s and the banner still draws', async () => {
    vi.useFakeTimers();
    const fn = geo('hang');
    render(
      <CookieConsentProvider storageKey={KEY} legacyAcceptedMeans={['marketing']} config={cfg()} dashboardUrl="https://app.example.test" hasNoticeWords>
        <Probe />
      </CookieConsentProvider>,
    );
    await act(async () => {});
    expect(api.ready).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GEO_TIMEOUT_MS + 10);
    });
    expect(api.ready).toBe(true);
    expect(api.mode).toBe('ask');
    expect(api.bannerOpen).toBe(true);
    expect((fn.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
    // a failed call is not cached
    expect(window.sessionStorage.getItem(`${KEY}:geo`)).toBeNull();
  });

  it('no dashboardUrl -> no call, ask', async () => {
    const fn = geo('IL');
    await mount({ dashboardUrl: undefined });
    expect(fn).not.toHaveBeenCalled();
    expect(api.mode).toBe('ask');
  });

  it('calls the neutral visitor-geo path', async () => {
    const fn = geo('IL');
    await mount();
    expect(fn.mock.calls[0][0]).toBe('https://app.example.test/api/public/visitor-geo');
  });
});

describe('ck_country staging override', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('forwards ck_country=DE and caches nothing', async () => {
    window.history.replaceState(null, '', '/?ck_country=DE');
    const fn = geo('DE');
    await mount();
    expect(fn.mock.calls[0][0]).toBe('https://app.example.test/api/public/visitor-geo?ck_country=DE');
    expect(window.sessionStorage.getItem(`${KEY}:geo`)).toBeNull();
  });

  it('ignores a cached answer while the override is present', async () => {
    window.sessionStorage.setItem(`${KEY}:geo`, JSON.stringify({ country: 'IL' }));
    window.history.replaceState(null, '', '/?ck_country=fr');
    const fn = geo('FR');
    await mount();
    expect(fn.mock.calls[0][0]).toBe('https://app.example.test/api/public/visitor-geo?ck_country=FR');
    expect(api.mode).toBe('ask');
  });

  it('no param keeps today behaviour (plain URL, cached)', async () => {
    const fn = geo('IL');
    await mount();
    expect(fn.mock.calls[0][0]).toBe('https://app.example.test/api/public/visitor-geo');
    expect(window.sessionStorage.getItem(`${KEY}:geo`)).not.toBeNull();
  });

  it('an invalid value is not forwarded', async () => {
    for (const bad of ['DEU', 'D1', '1', '']) {
      window.sessionStorage.clear();
      window.history.replaceState(null, '', `/?ck_country=${bad}`);
      const fn = geo('IL');
      const m = await mount();
      expect(fn.mock.calls[0][0]).toBe('https://app.example.test/api/public/visitor-geo');
      expect(window.sessionStorage.getItem(`${KEY}:geo`)).not.toBeNull();
      m.unmount();
    }
  });
});

describe('sessionStorage reuse', () => {
  it('one call per visit', async () => {
    const fn = geo('IL');
    const first = await mount();
    first.unmount();
    await mount();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(api.mode).toBe('notice');
  });
});

describe('re-ask rule (D5)', () => {
  it('banner again for a category not asked; an older off stays off; nothing new runs in ask', async () => {
    geo('DE');
    store({ mode: 'ask', asked: ['marketing'], choices: { analytics: false, marketing: false }, at: 1 });
    await mount();
    expect(api.bannerOpen).toBe(true); // analytics never asked
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(gaScripts() + fbScripts()).toBe(0);
  });

  it('a previous on stays on in ask while only the new category waits', async () => {
    geo('DE');
    store({ mode: 'ask', asked: ['marketing'], choices: { analytics: false, marketing: true }, at: 1 });
    await mount();
    expect(api.bannerOpen).toBe(true);
    expect(api.choices).toEqual({ analytics: false, marketing: true });
    expect(fbScripts()).toBe(1);
    expect(gaScripts()).toBe(0);
  });

  it('every category asked -> no banner', async () => {
    geo('DE');
    store({ mode: 'ask', asked: BOTH, choices: { analytics: true, marketing: false }, at: 1 });
    await mount();
    expect(api.bannerOpen).toBe(false);
    expect(api.choices).toEqual({ analytics: true, marketing: false });
  });

  it('stored notice and now ask -> banner again, nothing runs until answered', async () => {
    geo('DE');
    store({ mode: 'notice', asked: BOTH, choices: { analytics: true, marketing: true }, at: 1 });
    await mount();
    expect(api.bannerOpen).toBe(true);
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(gaScripts() + fbScripts()).toBe(0);
  });

  it('notice region: a new category runs at once, the older off stays off, banner shows for the new one', async () => {
    geo('IL');
    store({ mode: 'notice', asked: ['marketing'], choices: { analytics: false, marketing: false }, at: 1 });
    await mount();
    expect(api.bannerOpen).toBe(true);
    expect(api.choices).toEqual({ analytics: true, marketing: false });
  });

  it('a category no longer in use does not re-ask', async () => {
    geo('DE');
    store({ mode: 'ask', asked: ['marketing'], choices: { analytics: false, marketing: true }, at: 1 });
    await mount({ config: cfg({ categoriesInUse: ['marketing'] }) });
    expect(api.bannerOpen).toBe(false);
    expect(api.categories).toEqual(['marketing']);
  });
});

describe('storage key and legacy values', () => {
  it('"accepted" with legacy [marketing]: marketing on, analytics off, asked for exactly marketing', async () => {
    geo('DE');
    store('accepted');
    await mount({ legacyAcceptedMeans: ['marketing'] });
    expect(api.choices).toEqual({ analytics: false, marketing: true });
    expect(api.bannerOpen).toBe(true); // analytics was never asked
  });

  it('"accepted" with legacy both: both on, no banner', async () => {
    geo('DE');
    store('accepted');
    await mount({ legacyAcceptedMeans: BOTH });
    expect(api.choices).toEqual({ analytics: true, marketing: true });
    expect(api.bannerOpen).toBe(false);
  });

  it('"declined": all off, asked for the legacy categories only', async () => {
    geo('DE');
    store('declined');
    await mount({ legacyAcceptedMeans: ['marketing'] });
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(api.bannerOpen).toBe(true); // analytics not asked
    cleanup();
    await mount({ legacyAcceptedMeans: BOTH });
    expect(api.bannerOpen).toBe(false);
  });

  it('"declined" keeps analytics off in a notice region', async () => {
    geo('IL');
    store('declined');
    await mount({ legacyAcceptedMeans: ['marketing'] });
    // marketing was asked and declined; analytics (never asked) runs under the notice
    expect(api.choices).toEqual({ analytics: true, marketing: false });
  });

  it('honours storageKey: another key is ignored', async () => {
    geo('DE');
    window.localStorage.setItem('some-other-key', 'accepted');
    await mount({ legacyAcceptedMeans: BOTH });
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(api.bannerOpen).toBe(true);
    act(() => api.acceptAll());
    expect(window.localStorage.getItem(KEY)).not.toBeNull();
    expect(window.localStorage.getItem('some-other-key')).toBe('accepted');
  });
});

describe('withdrawal', () => {
  it('on -> off for marketing clears _fbp/_fbc only and reloads', async () => {
    geo('DE');
    store({ mode: 'ask', asked: BOTH, choices: { analytics: true, marketing: true }, at: 1 });
    await mount();
    setCookie('_fbp');
    setCookie('_fbc');
    setCookie('_ga');
    act(() => api.save({ marketing: false }));
    expect(hasCookie('_fbp')).toBe(false);
    expect(hasCookie('_fbc')).toBe(false);
    expect(hasCookie('_ga')).toBe(true);
    expect(pageActions.reload).toHaveBeenCalledTimes(1);
  });

  it('on -> off for analytics clears _ga, _ga_*, _gid and reloads', async () => {
    geo('DE');
    store({ mode: 'ask', asked: BOTH, choices: { analytics: true, marketing: true }, at: 1 });
    await mount();
    setCookie('_ga');
    setCookie('_gid');
    setCookie('_ga_ABC');
    setCookie('_fbp');
    act(() => api.save({ analytics: false }));
    expect(hasCookie('_ga')).toBe(false);
    expect(hasCookie('_gid')).toBe(false);
    expect(hasCookie('_ga_ABC')).toBe(false);
    expect(hasCookie('_fbp')).toBe(true);
    expect(pageActions.reload).toHaveBeenCalledTimes(1);
  });

  it('a notice visitor who switches a running tool off reloads', async () => {
    geo('IL');
    await mount();
    act(() => api.save({ marketing: false }));
    expect(pageActions.reload).toHaveBeenCalledTimes(1);
  });

  it('off -> on never reloads', async () => {
    geo('DE');
    await mount();
    act(() => api.acceptAll());
    expect(pageActions.reload).not.toHaveBeenCalled();
  });

  it('clears the cookies of a category already declined when the page loads', async () => {
    geo('DE');
    store({ mode: 'ask', asked: BOTH, choices: { analytics: false, marketing: true }, at: 1 });
    setCookie('_ga');
    setCookie('_fbp');
    await mount();
    expect(hasCookie('_ga')).toBe(false);
    expect(hasCookie('_fbp')).toBe(true);
  });
});

describe('cart events (tracking)', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('Lead waits while unanswered in ask mode and fires once marketing is on', async () => {
    geo('DE');
    await mount();
    const fbq = vi.fn();
    (window as any).fbq = fbq;
    const sent = trackLead('consent-test-1');
    await wait(700);
    expect(fbq).not.toHaveBeenCalled();
    act(() => api.save({ analytics: true, marketing: true }));
    await waitFor(() => expect(fbq).toHaveBeenCalledWith('track', 'Lead', {}, { eventID: 'lead_consent-test-1' }), { timeout: 2000 });
    expect(await sent).toBe(true);
  });

  it('analytics alone is not marketing: the Lead is dropped and never sent', async () => {
    geo('DE');
    await mount();
    const fbq = vi.fn();
    (window as any).fbq = fbq;
    const sent = trackLead('consent-test-4');
    act(() => api.save({ analytics: true, marketing: false }));
    expect(await sent).toBe(false);
    await wait(500);
    expect(fbq).not.toHaveBeenCalled();
  });

  it('notice region: marketing runs from the start, so Lead fires at once', async () => {
    geo('IL');
    await mount();
    const fbq = vi.fn();
    (window as any).fbq = fbq; // replaces the pixel stub so the call is observable
    await expect(trackLead('consent-test-2')).resolves.toBe(true);
    expect(fbq).toHaveBeenCalledWith('track', 'Lead', {}, { eventID: 'lead_consent-test-2' });
  });

  it('an explicit decline drops the event at once', async () => {
    geo('DE');
    await mount();
    act(() => api.declineAll());
    (window as any).fbq = vi.fn();
    await expect(trackLead('consent-test-3')).resolves.toBe(false);
  });
});

describe('embedded and preview', () => {
  it('inactive on /preview*: no call, no banner, nothing loaded', async () => {
    window.history.replaceState({}, '', '/preview/page?slug=home');
    const fn = geo('IL');
    await mount();
    expect(api.active).toBe(false);
    expect(api.bannerOpen).toBe(false);
    expect(link.visible).toBe(false);
    expect(fn).not.toHaveBeenCalled();
    expect(gaScripts() + fbScripts()).toBe(0);
  });

  it('inactive inside an iframe', async () => {
    const fn = geo('IL');
    const desc = Object.getOwnPropertyDescriptor(window, 'top');
    Object.defineProperty(window, 'top', { configurable: true, value: {} });
    try {
      await mount();
      expect(api.active).toBe(false);
      expect(api.bannerOpen).toBe(false);
      expect(fn).not.toHaveBeenCalled();
      expect(gaScripts() + fbScripts()).toBe(0);
    } finally {
      if (desc) Object.defineProperty(window, 'top', desc);
      else delete (window as any).top;
    }
  });

  it('no tool in use -> not active, no footer link', async () => {
    geo('DE');
    await mount({ config: cfg({ categoriesInUse: [] }) });
    expect(api.active).toBe(false);
    expect(api.bannerOpen).toBe(false);
    expect(link.visible).toBe(false);
  });
});

describe('settings link and panel state', () => {
  it('the link is visible when active and opens/closes the panel', async () => {
    geo('DE');
    await mount();
    expect(link.visible).toBe(true);
    act(() => link.open());
    expect(api.settingsOpen).toBe(true);
    act(() => api.closeSettings());
    expect(api.settingsOpen).toBe(false);
  });

  it('useConsent outside the provider is inert', () => {
    render(<Probe />);
    expect(api.active).toBe(false);
    expect(api.bannerOpen).toBe(false);
    expect(link.visible).toBe(false);
  });
});

describe('site scripts by category', () => {
  const items = [
    { id: 'a', placement: 'head', content: '<meta name="a-analytics">', category: 'analytics' as const },
    { id: 'm', placement: 'head', content: '<meta name="m-marketing">', category: 'marketing' as const },
    { id: 'n', placement: 'bodyEnd', content: '<i id="n-null"></i>', category: null },
    { id: 'x', placement: 'bodyStart', content: '<i id="x-necessary"></i>', category: 'necessary' as const },
    { id: 'e', placement: 'bodyEnd', content: '   ', category: 'marketing' as const },
  ];

  it('injects only allowed categories; null counts as marketing; necessary always', () => {
    const done = injectConsentScripts(items, { analytics: true, marketing: false });
    expect(done.map((i) => i.id)).toEqual(['a', 'x']);
    expect(document.querySelector('meta[name="a-analytics"]')).not.toBeNull();
    expect(document.querySelector('meta[name="m-marketing"]')).toBeNull();
    expect(document.getElementById('n-null')).toBeNull();
    expect(document.getElementById('x-necessary')).not.toBeNull();
    // idempotent, and marketing (null included) joins when allowed
    injectConsentScripts(items, { analytics: true, marketing: true });
    expect(document.querySelectorAll('meta[name="a-analytics"]').length).toBe(1);
    expect(document.querySelector('meta[name="m-marketing"]')).not.toBeNull();
    expect(document.getElementById('n-null')).not.toBeNull();
  });

  it('puts bodyStart first and rebuilds <script> so it runs', () => {
    injectConsentScripts([{ id: 's', placement: 'bodyStart', content: '<script>window.__ran = 1</script>', category: 'necessary' }], {
      analytics: false,
      marketing: false,
    });
    // jsdom does not run inline scripts; the proof is a fresh <script> element carrying the code, first in <body>
    const first = document.body.firstElementChild as HTMLScriptElement;
    expect(first.tagName).toBe('SCRIPT');
    expect(first.text).toContain('__ran');
  });

  it('puts a snake_case body_start item first in the body, and body_end last', () => {
    document.body.innerHTML = '<p id="existing"></p>';
    injectConsentScripts(
      [
        { placement: 'body_end', content: '<meta name="end-snake">', category: 'necessary' },
        { placement: 'body_start', content: '<meta name="start-snake">', category: 'necessary' },
      ],
      { analytics: false, marketing: false },
    );
    expect((document.body.firstElementChild as HTMLElement).getAttribute('name')).toBe('start-snake');
    expect((document.body.lastElementChild as HTMLElement).getAttribute('name')).toBe('end-snake');
    injectConsentScripts([{ placement: 'bodyEnd', content: '<meta name="end-camel">', category: 'necessary' }], {
      analytics: false,
      marketing: false,
    });
    expect((document.body.lastElementChild as HTMLElement).getAttribute('name')).toBe('end-camel');
  });

  it('two different id-less items at the same index on different calls both inject', () => {
    const none = { analytics: false, marketing: false };
    injectConsentScripts([{ placement: 'head', content: '<meta name="page-a">', category: 'necessary' }], none);
    injectConsentScripts([{ placement: 'head', content: '<meta name="page-b">', category: 'necessary' }], none);
    expect(document.querySelectorAll('meta[name="page-a"]').length).toBe(1);
    expect(document.querySelectorAll('meta[name="page-b"]').length).toBe(1);
  });

  it('the same id-less content twice does not double-inject, whatever its index', () => {
    const none = { analytics: false, marketing: false };
    const dup = { placement: 'head', content: '<meta name="dup-once">', category: 'necessary' as const };
    injectConsentScripts([dup], none);
    injectConsentScripts([{ placement: 'head', content: '<meta name="other">', category: 'necessary' }, dup], none);
    expect(document.querySelectorAll('meta[name="dup-once"]').length).toBe(1);
  });

  function Scripts() {
    useConsentScripts(items);
    return null;
  }

  it('the hook waits for consent in ask mode', async () => {
    geo('DE');
    render(
      <CookieConsentProvider storageKey={KEY} legacyAcceptedMeans={['marketing']} config={cfg()} dashboardUrl="https://app.example.test" hasNoticeWords>
        <Probe />
        <Scripts />
      </CookieConsentProvider>,
    );
    await act(async () => {});
    expect(document.querySelector('meta[name="a-analytics"]')).toBeNull();
    expect(document.querySelector('meta[name="m-marketing"]')).toBeNull();
    expect(document.getElementById('x-necessary')).not.toBeNull();
    act(() => api.save({ analytics: true, marketing: false }));
    expect(document.querySelector('meta[name="a-analytics"]')).not.toBeNull();
    expect(document.querySelector('meta[name="m-marketing"]')).toBeNull();
  });
});

describe('site scripts on capability pages', () => {
  const necessary = { id: 'cap-n', placement: 'head', content: '<meta name="cap-necessary">', category: 'necessary' as const };
  const marketing = { id: 'cap-m', placement: 'bodyEnd', content: '<i id="cap-marketing"></i>', category: 'marketing' as const };
  const all = { analytics: true, marketing: true };

  for (const url of ['/s/abc', '/g/code', '/he/s/abc', '/page?booking=' + 'a'.repeat(32), '/page?booking=x', '/appointment?a=cancel&t=abc']) {
    it(`injects nothing on ${url}`, () => {
      window.history.replaceState({}, '', url);
      const done = injectConsentScripts([necessary, marketing], all);
      expect(done).toEqual([]);
      expect(document.querySelector('meta[name="cap-necessary"]')).toBeNull();
      expect(document.getElementById('cap-marketing')).toBeNull();
    });
  }

  it('the booking guest-link token t counts as a capability, the a hint alone and utm do not', () => {
    expect(searchCarriesCapability('?a=cancel&t=abc123')).toBe(true);
    expect(searchCarriesCapability('?a=move&t=x')).toBe(true);
    expect(searchCarriesCapability('?t=abc')).toBe(true);
    expect(searchCarriesCapability('?a=cancel')).toBe(false);
    expect(searchCarriesCapability('?utm_source=x')).toBe(false);
  });

  it('credential parameters count as a capability: token, p, code, email, *handoff', () => {
    for (const q of [
      '?token=abc', '?a=1&token=abc', '?token=', '?callbackUrl=%2Fcourses&token=abc', '?token=x',
      '?p=abc', '?code=123456', '?portal_handoff=h', '?visit_handoff=h', '?handoff=h',
      '?utm_source=x&token=abc', '?email=a%40b.c', '?orderId=1&email=a@b.c', '?orderId=1&t=abc'
    ]) {
      expect(searchCarriesCapability(q), q).toBe(true);
    }
    // an encoded name is the same parameter once parsed; an encoded address inside another value is still caught
    expect(searchCarriesCapability('?%74oken=abc')).toBe(true);
    expect(searchCarriesCapability('?next=' + encodeURIComponent('/verify?token=abc'))).toBe(false);
    expect(searchCarriesCapability('?next=' + encodeURIComponent('/s/' + 'a'.repeat(32)))).toBe(true);
  });

  it('ordinary pages and unrelated parameters stay non-capability', () => {
    for (const q of ['', '?', '?utm_source=x&utm_medium=y', '?callbackUrl=%2Fcourses', '?error=link-invalid', '?page=2', '?tokens=1', '?mytoken=1', '?handoffs=1', '?emails=a', '?my_email=a', '?ck_country=IL', '?orderId=ord_1']) {
      expect(searchCarriesCapability(q), q).toBe(false);
    }
    expect(isCapabilityPath('/verify')).toBe(false);
    expect(isCapabilityPath('/he/verify')).toBe(false);
    expect(isCapabilityPath('/about')).toBe(false);
    expect(isCapabilityPath('/book/my-service')).toBe(false);
    expect(isCapabilityPath('/d')).toBe(false);
    expect(isCapabilityPath('/s')).toBe(false);
    expect(isCapabilityPath('/results')).toBe(false);
    expect(isCapabilityPath('/thank-you')).toBe(false);
    expect(isCapabilityPath('/checkout/thank-you')).toBe(false);
  });

  it('secret-bearing paths: /s /g /d /book/(g|cancel|reschedule), language prefix allowed', () => {
    for (const p of ['/s/abc', '/g/code', '/he/s/abc', '/pt-BR/g/code', '/d/short', '/book/g/tok', '/book/cancel/ref', '/book/reschedule/ref', '/he/book/cancel/ref', '/result', '/he/result', '/result/x', '/%73/abc', '/%64/short']) {
      expect(isCapabilityPath(p), p).toBe(true);
    }
  });

  it('isCapabilityUrl covers token addresses given to pushState / replaceState', () => {
    expect(isCapabilityUrl('/verify?token=abc')).toBe(true);
    expect(isCapabilityUrl('/he/verify?token=abc')).toBe(true);
    expect(isCapabilityUrl('/verify?token=abc&callbackUrl=%2Fcourses')).toBe(true);
    expect(isCapabilityUrl(new URL('/verify?token=abc', window.location.href))).toBe(true);
    expect(isCapabilityUrl('/thank-you?orderId=1')).toBe(false);
    expect(isCapabilityUrl('/%73/abc')).toBe(true);
    expect(isCapabilityUrl('/he/result')).toBe(true);
    expect(isCapabilityUrl('/book/cancel/ref')).toBe(true);
    expect(isCapabilityUrl('/verify')).toBe(false);
    expect(isCapabilityUrl('/about?utm_source=x')).toBe(false);
    expect(isCapabilityUrl('https://other.example/verify?token=abc')).toBe(false);
  });

  it('nothing loads on /verify?token=abc, /he/verify?token=abc or after a client-side replaceState onto them', () => {
    for (const url of ['/verify?token=abc', '/he/verify?token=abc', '/verify?callbackUrl=%2Fx&token=abc%2B']) {
      window.history.replaceState({}, '', url);
      expect(onCapabilityPage(), url).toBe(true);
      expect(loadMetaPixel('123456789')).toBe(false);
      expect(loadGoogleAnalytics('G-ABC123')).toBe(false);
      expect(injectConsentScripts([necessary, marketing], all)).toEqual([]);
    }
    window.history.replaceState({}, '', '/verify');
    expect(onCapabilityPage()).toBe(false);
  });

  it('the thank-you pages are not capability pages: the pixel loads there (Purchase needs it)', () => {
    for (const url of ['/thank-you?orderId=x', '/checkout/thank-you?orderId=x', '/he/thank-you?orderId=x']) {
      window.history.replaceState({}, '', url);
      expect(onCapabilityPage(), url).toBe(false);
      expect(loadMetaPixel('123456789'), url).toBe(true);
      delete (window as any).fbq;
      delete (window as any)._fbq;
    }
  });

  it.each(['/p?token=abc', '/p?code=123', '/p?p=abc', '/p?email=a%40b.c', '/p?portal_handoff=h', '/d/x', '/result'])(
    'first load on %s: pixel and GA both refuse',
    (url) => {
      window.history.replaceState({}, '', url);
      expect(loadMetaPixel('123456789')).toBe(false);
      expect(loadGoogleAnalytics('G-ABC123')).toBe(false);
      expect((window as any).fbq).toBeUndefined();
      expect((window as any).gtag).toBeUndefined();
    }
  );

  it('no pixel and no GA on /appointment?a=cancel&t=abc', async () => {
    window.history.replaceState({}, '', '/appointment?a=cancel&t=abc');
    expect(loadMetaPixel('123456789')).toBe(false);
    expect(loadGoogleAnalytics('G-ABC123')).toBe(false);
    geo('IL');
    await mount();
    expect(fbScripts()).toBe(0);
    expect(gaScripts()).toBe(0);
  });

  it('still injects necessary scripts on a normal page', () => {
    window.history.replaceState({}, '', '/page');
    injectConsentScripts([necessary], { analytics: false, marketing: false });
    expect(document.querySelector('meta[name="cap-necessary"]')).not.toBeNull();
  });

  it('the hook injects after navigating from a capability page to a normal page', async () => {
    window.history.replaceState({}, '', '/s/abc');
    function S() {
      useConsentScripts([necessary]);
      return null;
    }
    geo('IL');
    render(
      <CookieConsentProvider storageKey={KEY} legacyAcceptedMeans={['marketing']} config={cfg()} dashboardUrl="https://app.example.test" hasNoticeWords>
        <S />
      </CookieConsentProvider>,
    );
    await act(async () => {});
    expect(document.querySelector('meta[name="cap-necessary"]')).toBeNull();
    act(() => window.history.pushState({}, '', '/page'));
    expect(document.querySelector('meta[name="cap-necessary"]')).not.toBeNull();
  });
});

describe('route changes after load', () => {
  const pageViews = () =>
    ((window as any).dataLayer as any[]).map((a) => Array.from(a)).filter((a) => a[0] === 'event' && a[1] === 'page_view');

  it('GA is configured without its own page_view and sends one manual page_view per normal route change', async () => {
    window.history.replaceState({}, '', '/about');
    geo('IL');
    await mount();
    const cfgCall = ((window as any).dataLayer as any[]).map((a) => Array.from(a)).find((a) => a[0] === 'config');
    expect(cfgCall[2]).toEqual({ send_page_view: false, cookie_domain: window.location.hostname });
    expect(pageViews()).toHaveLength(1);
    act(() => window.history.pushState({}, '', '/contact'));
    expect(pageViews()).toHaveLength(2);
    expect(pageViews()[1][2].page_path).toBe('/contact');
    expect(pageViews().every((p) => !p[2].page_location.includes('/s/'))).toBe(true);
    expect(pageActions.reload).not.toHaveBeenCalled();
  });

  it('pushState to a capability page after GA loaded: hard navigation, original pushState not called, no page_view with /s/', async () => {
    window.history.replaceState({}, '', '/about');
    const original = vi.spyOn(window.history, 'pushState');
    geo('IL');
    await mount();
    const before = pageViews().length;
    act(() => window.history.pushState({}, '', '/s/abc'));
    expect(pageActions.assign).toHaveBeenCalledTimes(1);
    expect(pageActions.assign).toHaveBeenCalledWith(window.location.origin + '/s/abc');
    expect(original).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/about');
    expect(pageViews()).toHaveLength(before);
    expect(JSON.stringify((window as any).dataLayer)).not.toContain('/s/');
    expect(((window as any).fbq.queue as unknown[][]).map((a) => Array.from(a as any[]).join('|')).join(';')).not.toContain('/s/');
    expect(pageActions.reload).not.toHaveBeenCalled();
  });

  it('pushState to /verify?token=abc after GA loaded is a hard navigation, and /verify alone is not', async () => {
    window.history.replaceState({}, '', '/about');
    geo('IL');
    await mount();
    act(() => window.history.pushState({}, '', '/verify?token=abc'));
    expect(pageActions.assign).toHaveBeenCalledTimes(1);
    expect(pageActions.assign).toHaveBeenCalledWith(window.location.origin + '/verify?token=abc');
    expect(window.location.pathname).toBe('/about');
    expect(JSON.stringify((window as any).dataLayer)).not.toContain('token=abc');
    act(() => window.history.pushState({}, '', '/verify'));
    expect(pageActions.assign).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/verify');
  });

  it('replaceState to a capability page after a tool loaded is also a hard navigation', async () => {
    window.history.replaceState({}, '', '/about');
    const original = vi.spyOn(window.history, 'replaceState');
    geo('IL');
    await mount();
    original.mockClear();
    act(() => window.history.replaceState({}, '', '/he/g/code'));
    expect(pageActions.assign).toHaveBeenCalledTimes(1);
    expect(original).not.toHaveBeenCalled();
  });

  it('pushState with a query that carries a capability is a hard navigation too', async () => {
    window.history.replaceState({}, '', '/about');
    geo('IL');
    await mount();
    act(() => window.history.pushState({}, '', '/page?booking=' + 'a'.repeat(32)));
    expect(pageActions.assign).toHaveBeenCalledTimes(1);
  });

  it('pushState to /appointment?a=move&t=abc after a tool loaded is a hard navigation', async () => {
    window.history.replaceState({}, '', '/about');
    geo('IL');
    await mount();
    act(() => window.history.pushState({}, '', '/appointment?a=move&t=abc'));
    expect(pageActions.assign).toHaveBeenCalledTimes(1);
  });

  it('pushState with only utm_source stays soft', async () => {
    window.history.replaceState({}, '', '/about');
    geo('IL');
    await mount();
    act(() => window.history.pushState({}, '', '/about?utm_source=x'));
    expect(pageActions.assign).not.toHaveBeenCalled();
  });

  it('pushState to a normal page calls the original', async () => {
    window.history.replaceState({}, '', '/about');
    const original = vi.spyOn(window.history, 'pushState');
    geo('IL');
    await mount();
    act(() => window.history.pushState({}, '', '/about'));
    expect(original).toHaveBeenCalledTimes(1);
    expect(pageActions.assign).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/about');
  });

  it('popstate into a capability page cannot be cancelled: it still reloads', async () => {
    window.history.replaceState({}, '', '/about');
    geo('IL');
    await mount();
    NATIVE_REPLACE.call(window.history, {}, '', '/s/abc');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(pageActions.reload).toHaveBeenCalledTimes(1);
    expect(pageActions.assign).not.toHaveBeenCalled();
  });

  it('popstate into /verify?token=abc reloads too', async () => {
    window.history.replaceState({}, '', '/about');
    geo('IL');
    await mount();
    NATIVE_REPLACE.call(window.history, {}, '', '/verify?token=abc');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(pageActions.reload).toHaveBeenCalledTimes(1);
    expect(pageActions.assign).not.toHaveBeenCalled();
  });

  it('with no tool loaded, pushState to a capability page stays a soft navigation', async () => {
    window.history.replaceState({}, '', '/about');
    const original = vi.spyOn(window.history, 'pushState');
    geo('DE');
    await mount();
    expect(consentToolsLoaded()).toBe(false);
    act(() => window.history.pushState({}, '', '/s/abc'));
    expect(original).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/s/abc');
    expect(pageActions.assign).not.toHaveBeenCalled();
    expect(pageActions.reload).not.toHaveBeenCalled();
  });

  it('GA page_location carries no hash', async () => {
    window.history.replaceState({}, '', '/about?x=1#secret-part');
    geo('IL');
    await mount();
    act(() => window.history.pushState({}, '', '/contact#frag'));
    const views = pageViews();
    expect(views).toHaveLength(2);
    for (const v of views) {
      expect(v[2].page_location).not.toContain('#');
      expect(JSON.stringify(v[2])).not.toContain('secret-part');
      expect(JSON.stringify(v[2])).not.toContain('frag');
    }
    expect(views[1][2].page_location).toBe(window.location.origin + '/contact');
  });

  it('Meta Pixel: its own history tracking is off, and the package sends PageView per normal route change only', async () => {
    window.history.replaceState({}, '', '/about');
    geo('IL');
    await mount();
    const calls = () => ((window as any).fbq.queue as unknown[][]).map((a) => Array.from(a as any[]).slice(0, 2).join('|'));
    expect(calls().filter((c) => c === 'track|PageView')).toHaveLength(1);
    act(() => window.history.pushState({}, '', '/contact'));
    expect(calls().filter((c) => c === 'track|PageView')).toHaveLength(2);
    act(() => window.history.pushState({}, '', '/s/abc'));
    expect(calls().filter((c) => c === 'track|PageView')).toHaveLength(2);
  });
});

describe('loaders', () => {
  it('Meta Pixel: autoConfig off before init, PageView after; skipped on a capability page', async () => {
    window.history.replaceState({}, '', '/s/' + 'a'.repeat(32));
    geo('IL');
    await mount();
    expect(fbScripts()).toBe(0);
    expect(gaScripts()).toBe(0);
  });

  it('the pixel loader does not run on /s/abc', () => {
    window.history.replaceState({}, '', '/s/abc');
    expect(loadMetaPixel('123456789')).toBe(false);
    expect((window as any).fbq).toBeUndefined();
    expect(loadGoogleAnalytics('G-ABC123')).toBe(false);
  });

  it('fbq.disablePushState is true before the fbevents script tag is added', async () => {
    const seen: unknown[] = [];
    const add = Node.prototype.appendChild;
    vi.spyOn(document.head, 'appendChild').mockImplementation(function (this: Node, node: any) {
      if (node?.src?.includes('connect.facebook.net')) seen.push((window as any).fbq?.disablePushState);
      return add.call(this, node) as any;
    } as any);
    geo('IL');
    await mount();
    expect(seen).toEqual([true]);
  });

  it('Meta Pixel call order', async () => {
    geo('IL');
    await mount();
    const q = ((window as any).fbq.queue as unknown[][]).map((a) => Array.from(a as any[]).slice(0, 2));
    expect(q).toEqual([['set', 'autoConfig'], ['init', '123456789'], ['track', 'PageView']]);
  });

  it('rejects malformed ids', async () => {
    geo('IL');
    await mount({ config: cfg({ metaPixelId: "1');alert(1)//", googleAnalyticsId: 'x"><script>' }) });
    expect(fbScripts() + gaScripts()).toBe(0);
  });
});

describe('Global Privacy Control', () => {
  it('Ask region: no banner, no loader, analytics and marketing off, link still visible', async () => {
    setGpc();
    geo('DE');
    await mount();
    expect(api.gpc).toBe(true);
    expect(api.bannerOpen).toBe(false);
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(gaScripts()).toBe(0);
    expect(fbScripts()).toBe(0);
    expect(link.visible).toBe(true);
  });

  it('Notice region: nothing loads even though notice would run the tools', async () => {
    setGpc();
    geo('IL');
    await mount();
    expect(api.bannerOpen).toBe(false);
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(gaScripts()).toBe(0);
    expect(fbScripts()).toBe(0);
  });

  it('site scripts of analytics, marketing and null category do not run; necessary does', async () => {
    setGpc();
    geo('IL');
    window.history.replaceState({}, '', '/');
    function Scripts() {
      useConsentScripts([
        { id: 'a', placement: 'head', content: '<meta name="gpc-a">', category: 'analytics' },
        { id: 'm', placement: 'head', content: '<meta name="gpc-m">', category: 'marketing' },
        { id: 'n', placement: 'head', content: '<meta name="gpc-n">', category: null },
        { id: 'x', placement: 'head', content: '<meta name="gpc-x">', category: 'necessary' },
      ]);
      return null;
    }
    await mount({ children: <Scripts /> });
    expect(document.querySelector('meta[name="gpc-a"]')).toBeNull();
    expect(document.querySelector('meta[name="gpc-m"]')).toBeNull();
    expect(document.querySelector('meta[name="gpc-n"]')).toBeNull();
    expect(document.querySelector('meta[name="gpc-x"]')).not.toBeNull();
  });

  it('a stored accepted choice is off, its cookies are cleared once, and the page is not reloaded', async () => {
    setGpc();
    geo('DE');
    store({ mode: 'ask', asked: BOTH, choices: { analytics: true, marketing: true }, at: 1 });
    setCookie('_ga');
    setCookie('_fbp');
    await mount();
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(hasCookie('_ga')).toBe(false);
    expect(hasCookie('_fbp')).toBe(false);
    expect(gaScripts()).toBe(0);
    expect(pageActions.reload).not.toHaveBeenCalled();
    act(() => api.acceptAll());
    expect(api.choices).toEqual({ analytics: false, marketing: false });
    expect(pageActions.reload).not.toHaveBeenCalled();
  });

  it('marketing is off in a Notice region, which is what the cart events read', async () => {
    setGpc();
    geo('IL');
    await mount();
    expect(api.choices.marketing).toBe(false);
  });

  it.each([
    ['save', () => api.save({ analytics: true })],
    ['acceptAll', () => api.acceptAll()],
    ['declineAll', () => api.declineAll()],
  ])('%s under GPC writes nothing, reloads nothing and only closes the panel (empty store)', async (_n, act1) => {
    setGpc();
    geo('DE');
    await mount();
    act(() => api.openSettings());
    expect(api.settingsOpen).toBe(true);
    act(act1);
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(api.settingsOpen).toBe(false);
    expect(pageActions.reload).not.toHaveBeenCalled();
  });

  it.each([
    ['save', () => api.save({ analytics: false })],
    ['acceptAll', () => api.acceptAll()],
    ['declineAll', () => api.declineAll()],
  ])('%s under GPC leaves a stored "on" byte-for-byte, and GPC off applies it again', async (_n, act1) => {
    setGpc();
    geo('DE');
    const on = { mode: 'ask', asked: BOTH, choices: { analytics: true, marketing: true }, at: 1 };
    store(on);
    const before = window.localStorage.getItem(KEY);
    const view = await mount();
    act(() => api.openSettings());
    act(act1);
    expect(window.localStorage.getItem(KEY)).toBe(before);
    expect(api.settingsOpen).toBe(false);
    expect(pageActions.reload).not.toHaveBeenCalled();
    view.unmount();
    delete (navigator as any).globalPrivacyControl;
    window.sessionStorage.clear();
    await mount();
    expect(api.gpc).toBe(false);
    expect(api.choices).toEqual({ analytics: true, marketing: true });
    expect(api.bannerOpen).toBe(false);
  });

  it('only a literal true counts', async () => {
    setGpc('true');
    geo('DE');
    await mount();
    expect(api.gpc).toBe(false);
    expect(api.bannerOpen).toBe(true);
  });

  it('without GPC nothing changes', async () => {
    geo('DE');
    await mount();
    expect(api.gpc).toBe(false);
    expect(api.bannerOpen).toBe(true);
  });
});

describe('US label flag', () => {
  it('is true for US only', async () => {
    geo('US');
    await mount();
    expect(api.country).toBe('US');
    expect(api.isUS).toBe(true);
    expect(link.isUS).toBe(true);
  });

  it.each(['IL', 'DE', null])('is false for %s', async (c) => {
    geo(c as string | null);
    await mount();
    expect(api.isUS).toBe(false);
    expect(link.isUS).toBe(false);
  });

  it('is false while the region is unknown (call failed)', async () => {
    geo('fail');
    await mount();
    expect(api.isUS).toBe(false);
  });
});

describe('referrer from a capability address', () => {
  const setReferrer = (v: string) => Object.defineProperty(document, 'referrer', { configurable: true, get: () => v });
  const dl = () => ((window as any).dataLayer as any[]).map((a) => Array.from(a));

  it('safeReferrer: same-origin capability becomes origin + /, anything else is unchanged', () => {
    const o = window.location.origin;
    setReferrer(o + '/verify?token=abc');
    expect(safeReferrer()).toBe(o + '/');
    setReferrer(o + '/s/abc');
    expect(safeReferrer()).toBe(o + '/');
    setReferrer(o + '/about?utm_source=x');
    expect(safeReferrer()).toBe(o + '/about?utm_source=x');
    setReferrer('https://other.example/verify?token=abc');
    expect(safeReferrer()).toBe('https://other.example/verify?token=abc');
    setReferrer('');
    expect(safeReferrer()).toBe('');
  });

  it('GA: a capability referrer is shadowed and config + page_view carry origin + /', () => {
    const o = window.location.origin;
    setReferrer(o + '/verify?token=abc');
    window.history.replaceState({}, '', '/about');
    expect(loadGoogleAnalytics('G-ABC123')).toBe(true);
    expect(document.referrer).toBe(o + '/');
    expect(dl().find((a) => a[0] === 'config')[2]).toEqual({ send_page_view: false, cookie_domain: window.location.hostname, page_referrer: o + '/' });
    expect(dl().find((a) => a[0] === 'event' && a[1] === 'page_view')[2].page_referrer).toBe(o + '/');
    expect(JSON.stringify(dl())).not.toContain('token=abc');
  });

  it('GA: a normal referrer is not shadowed and no page_referrer key is sent', () => {
    setReferrer('https://www.google.com/search?q=x');
    window.history.replaceState({}, '', '/about');
    expect(loadGoogleAnalytics('G-ABC123')).toBe(true);
    expect(document.referrer).toBe('https://www.google.com/search?q=x');
    expect(dl().find((a) => a[0] === 'config')[2]).toEqual({ send_page_view: false, cookie_domain: window.location.hostname });
    expect('page_referrer' in dl().find((a) => a[0] === 'event' && a[1] === 'page_view')[2]).toBe(false);
  });

  it('pixel: a capability referrer is shadowed before fbevents loads; a normal one is left alone', () => {
    const o = window.location.origin;
    setReferrer(o + '/he/verify?token=abc');
    window.history.replaceState({}, '', '/about');
    expect(loadMetaPixel('123456789')).toBe(true);
    expect(document.referrer).toBe(o + '/');
    delete (window as any).fbq;
    delete (window as any)._fbq;
    setReferrer('https://www.google.com/');
    expect(loadMetaPixel('123456789')).toBe(true);
    expect(document.referrer).toBe('https://www.google.com/');
  });

  it('no referrer: GA config keeps its old shape', () => {
    window.history.replaceState({}, '', '/about');
    loadGoogleAnalytics('G-ABC123');
    expect(dl().find((a) => a[0] === 'config')[2]).toEqual({ send_page_view: false, cookie_domain: window.location.hostname });
  });

  it('injectConsentScripts shields a capability referrer before any site script runs', () => {
    const o = window.location.origin;
    setReferrer(o + '/verify?token=abc');
    window.history.replaceState({}, '', '/about');
    const script = { id: 'ref-n', placement: 'head', content: '<meta name="ref-necessary">', category: 'necessary' as const };
    injectConsentScripts([script], { analytics: true, marketing: true });
    expect(document.querySelector('meta[name="ref-necessary"]')).not.toBeNull();
    expect(document.referrer).toBe(o + '/');
  });

  it('injectConsentScripts leaves a normal referrer alone', () => {
    setReferrer('https://www.google.com/');
    window.history.replaceState({}, '', '/about');
    injectConsentScripts([{ id: 'ref-n2', placement: 'head', content: '<meta name="ref-necessary2">', category: 'necessary' as const }], { analytics: true, marketing: true });
    expect(document.referrer).toBe('https://www.google.com/');
  });

  it('a /pay/order/x?p=tok referrer (thank-you flow) is shielded for GA and the pixel', () => {
    const o = window.location.origin;
    for (const ref of [o + '/pay/order/x?p=tok', o + '/he/pay/order/x?p=tok']) {
      setReferrer(ref);
      delete (window as any).__tusConsentReferrerShielded;
      window.history.replaceState({}, '', '/thank-you?orderId=x');
      expect(loadGoogleAnalytics('G-ABC123')).toBe(true);
      expect(document.referrer).toBe(o + '/');
      expect(dl().find((a) => a[0] === 'config')[2]).toEqual({ send_page_view: false, cookie_domain: window.location.hostname, page_referrer: o + '/' });
      expect(JSON.stringify(dl())).not.toContain('p=tok');
      delete (window as any).__tusConsentGa;
      delete (window as any).dataLayer;
      delete (window as any).gtag;
      setReferrer(ref);
      delete (window as any).__tusConsentReferrerShielded;
      expect(loadMetaPixel('123456789')).toBe(true);
      expect(document.referrer).toBe(o + '/');
      delete (window as any).fbq;
      delete (window as any)._fbq;
    }
  });
});
