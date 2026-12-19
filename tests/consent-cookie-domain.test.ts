import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadGoogleAnalytics, loadMetaPixel, seedHostOnlyFbp, expireSharedGaCookie } from '../src/consent/loaders';

type Win = Window & Record<string, unknown>;

let writes: string[] = [];
let jar = '';

function installCookieSpy(initial = ''): void {
  writes = [];
  jar = initial;
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => jar,
    set: (v: string) => {
      writes.push(v);
    },
  });
}

function restoreCookie(): void {
  // drop the own-property spy so jsdom's prototype accessor is visible again
  Reflect.deleteProperty(document, 'cookie');
}

/** jsdom cannot navigate to another host, so the host is faked by replacing window.location (restored after each test). */
function setHost(host: string, protocol = 'https:'): void {
  const fake = { ...window.location, hostname: host, protocol, host, href: `${protocol}//${host}/about`, pathname: '/about', search: '', hash: '', origin: `${protocol}//${host}` };
  Object.defineProperty(window, 'location', { configurable: true, value: fake });
}

const realLocation: Location = window.location;

function resetGlobals(): void {
  const w = window as unknown as Win;
  delete w.fbq;
  delete w._fbq;
  delete w.gtag;
  delete w.dataLayer;
  delete w.__tusConsentGa;
  delete w.__tusConsentPixel;
  document.head.querySelectorAll('script').forEach((el) => el.remove());
}

const dl = () => ((window as unknown as Win).dataLayer as unknown as ArrayLike<unknown>[]).map((a) => Array.from(a));

beforeEach(() => {
  resetGlobals();
});

afterEach(() => {
  restoreCookie();
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  resetGlobals();
});

describe('gtag cookie_domain', () => {
  it('config carries cookie_domain = hostname', () => {
    installCookieSpy();
    setHost('shop.upgradeshop.ai');
    expect(loadGoogleAnalytics('G-ABC123')).toBe(true);
    const cfg = dl().find((a) => a[0] === 'config') as unknown[];
    expect(cfg[1]).toBe('G-ABC123');
    expect(cfg[2]).toMatchObject({ send_page_view: false, cookie_domain: 'shop.upgradeshop.ai' });
  });
});

describe('_fbp seeding', () => {
  it('writes a host-only cookie with the subdomain index of the host and Meta format', () => {
    installCookieSpy();
    setHost('shop.upgradeshop.ai');
    const before = Date.now();
    expect(seedHostOnlyFbp()).toBe(true);
    expect(writes).toHaveLength(1);
    const m = /^_fbp=fb\.(\d+)\.(\d+)\.(\d{10}); path=\/; max-age=7776000; SameSite=Lax; Secure$/.exec(writes[0]);
    expect(m).not.toBeNull();
    expect(m?.[1]).toBe('2');
    expect(Number(m?.[2])).toBeGreaterThanOrEqual(before);
    expect(writes[0]).not.toMatch(/domain=/i);
  });

  it('index follows the label count and Secure is left out on http', () => {
    installCookieSpy();
    setHost('example.com', 'http:');
    expect(seedHostOnlyFbp()).toBe(true);
    expect(writes[0]).toMatch(/^_fbp=fb\.1\.\d+\.\d{10}; path=\/; max-age=7776000; SameSite=Lax$/);
  });

  it('does not overwrite an existing _fbp', () => {
    installCookieSpy('a=1; _fbp=fb.1.111.2222222222');
    setHost('shop.upgradeshop.ai');
    expect(seedHostOnlyFbp()).toBe(false);
    expect(writes).toHaveLength(0);
  });

  it('does not seed on an IP address, an IPv6 host or localhost', () => {
    for (const host of ['192.168.1.5', '[::1]', 'localhost']) {
      installCookieSpy();
      setHost(host);
      expect(seedHostOnlyFbp(), host).toBe(false);
      expect(writes, host).toHaveLength(0);
    }
  });

  it('the pixel loader seeds it before the fbevents.js script is appended', () => {
    installCookieSpy();
    setHost('shop.upgradeshop.ai');
    const order: string[] = [];
    const origAppend = document.head.appendChild.bind(document.head);
    document.head.appendChild = ((node: Node) => {
      order.push('script');
      return origAppend(node);
    }) as typeof document.head.appendChild;
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => jar,
      set: (v: string) => {
        writes.push(v);
        order.push('cookie');
      },
    });
    try {
      expect(loadMetaPixel('123456789')).toBe(true);
    } finally {
      document.head.appendChild = origAppend;
    }
    expect(order.slice(0, 2)).toEqual(['cookie', 'script']);
    expect(writes[0]).toMatch(/^_fbp=fb\.2\./);
  });
});

describe('own _ga_<id> cleanup on *.upgradeshop.ai', () => {
  it('expires only this measurement id at upgradeshop.ai and .upgradeshop.ai, before gtag.js is appended', () => {
    installCookieSpy();
    setHost('shop.upgradeshop.ai');
    expect(loadGoogleAnalytics('G-ABC123')).toBe(true);
    const expired = writes.filter((w) => w.includes('max-age=0'));
    expect(expired).toEqual([
      '_ga_ABC123=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/; domain=upgradeshop.ai',
      '_ga_ABC123=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/; domain=.upgradeshop.ai',
    ]);
  });

  it('never expires _ga, _gid, _fbp, _fbc or another id\'s _ga_<x>', () => {
    installCookieSpy('_ga=GA1.2.1; _gid=GA1.2.2; _fbp=fb.1.1.1; _fbc=fb.1.1.1; _ga_OTHER99=GS1');
    setHost('shop.upgradeshop.ai');
    expireSharedGaCookie('G-ABC123');
    loadGoogleAnalytics('G-ABC123');
    for (const w of writes) {
      expect(w.startsWith('_ga_ABC123=')).toBe(true);
      expect(w).not.toMatch(/^(_ga|_gid|_fbp|_fbc|_ga_OTHER99)=/);
    }
  });

  it('the pixel loader expires no cookie at all on a platform host when _fbp exists', () => {
    installCookieSpy('_fbp=fb.1.1.1');
    setHost('shop.upgradeshop.ai');
    expect(loadMetaPixel('123456789')).toBe(true);
    expect(writes).toHaveLength(0);
  });

  it('does nothing on another domain', () => {
    installCookieSpy();
    setHost('www.example.com');
    expect(expireSharedGaCookie('G-ABC123')).toBe(false);
    setHost('notupgradeshop.ai');
    expect(expireSharedGaCookie('G-ABC123')).toBe(false);
    expect(writes).toHaveLength(0);
  });

  it('does nothing on the dashboard hosts', () => {
    installCookieSpy();
    for (const host of ['app.upgradeshop.ai', 'app.staging.upgradeshop.ai']) {
      setHost(host);
      expect(expireSharedGaCookie('G-ABC123'), host).toBe(false);
    }
    expect(writes).toHaveLength(0);
  });

  it('does nothing for an id that is not a G- measurement id', () => {
    installCookieSpy();
    setHost('shop.upgradeshop.ai');
    expect(expireSharedGaCookie('AW-123456')).toBe(false);
    expect(writes).toHaveLength(0);
  });
});
