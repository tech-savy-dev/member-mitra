import { afterEach, describe, expect, it, vi } from 'vitest';

const registerSWMock = vi.fn();

vi.mock('virtual:pwa-register', () => ({
  registerSW: (...args: unknown[]) => registerSWMock(...args),
}));

describe('registerServiceWorker', () => {
  afterEach(() => {
    registerSWMock.mockClear();
    // Restore navigator.serviceWorker between tests so each case starts
    // from a known baseline (jsdom omits it by default).
    Reflect.deleteProperty(window.navigator, 'serviceWorker');
  });

  it('forwards { immediate: true } to virtual:pwa-register when SW is supported', async () => {
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {},
    });

    const { registerServiceWorker } = await import('../src/pwa');
    registerServiceWorker();

    expect(registerSWMock).toHaveBeenCalledTimes(1);
    expect(registerSWMock).toHaveBeenCalledWith({ immediate: true });
  });

  it('no-ops when navigator.serviceWorker is unavailable', async () => {
    // navigator.serviceWorker is absent by default in jsdom; assert that
    // path stays quiet instead of throwing or calling registerSW.
    const { registerServiceWorker } = await import('../src/pwa');
    registerServiceWorker();

    expect(registerSWMock).not.toHaveBeenCalled();
  });
});
