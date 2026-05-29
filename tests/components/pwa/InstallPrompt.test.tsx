import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstallPrompt from '../../../src/components/pwa/InstallPrompt';

type DeferredPrompt = {
  prompt: ReturnType<typeof vi.fn>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

function fireBeforeInstallPrompt(): DeferredPrompt {
  const prompt = vi.fn().mockResolvedValue(undefined);
  const userChoice = Promise.resolve({
    outcome: 'accepted' as const,
    platform: 'web',
  });
  const event = Object.assign(new Event('beforeinstallprompt'), {
    prompt,
    userChoice,
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return { prompt, userChoice };
}

describe('<InstallPrompt />', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    // jsdom matchMedia is undefined by default. Default to "not standalone"
    // so the component arms its listeners.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
  });

  afterEach(() => {
    window.sessionStorage.clear();
  });

  it('stays hidden until the browser fires beforeinstallprompt', () => {
    render(<InstallPrompt />);
    expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
  });

  it('surfaces the CTA after beforeinstallprompt and triggers prompt() on click', async () => {
    const user = userEvent.setup();
    render(<InstallPrompt />);

    const { prompt, userChoice } = fireBeforeInstallPrompt();

    expect(
      screen.getByRole('region', { name: /install memberMitra/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^install$/i }));

    expect(prompt).toHaveBeenCalledTimes(1);
    await act(async () => {
      await userChoice;
    });
    expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
  });

  // Step 12.2 mobile sweep: the dismiss button used to hard-code `h-8 w-8`,
  // overriding the Button `size="icon"` variant down to 32 px (well below the
  // CLAUDE.md §9 44 px floor). Lock the absence so a future PR can't
  // re-introduce the override.
  it('dismiss button inherits the responsive icon size (no hard-coded h-8 w-8)', () => {
    render(<InstallPrompt />);
    fireBeforeInstallPrompt();
    const dismiss = screen.getByRole('button', { name: /dismiss install prompt/i });
    expect(dismiss.className).toContain('h-11');
    expect(dismiss.className).toContain('w-11');
    expect(dismiss.className).toContain('lg:h-9');
    expect(dismiss.className).toContain('lg:w-9');
    expect(dismiss.className).not.toMatch(/(^|\s)h-8(\s|$)/);
  });

  // Same beat for the Install CTA: previously `size="sm"` (h-8 = 32 px),
  // which makes the most-visible install action hard to tap on a 375 px
  // screen. Default `md` now gives 44 px mobile / 40 px desktop.
  it('install button uses the default md size (44 px floor on mobile)', () => {
    render(<InstallPrompt />);
    fireBeforeInstallPrompt();
    const install = screen.getByRole('button', { name: /^install$/i });
    expect(install.className).toContain('h-11');
    expect(install.className).toContain('lg:h-10');
  });

  it('dismiss button hides the CTA and persists the choice for the session', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<InstallPrompt />);

    fireBeforeInstallPrompt();

    await user.click(screen.getByRole('button', { name: /dismiss install prompt/i }));
    expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
    expect(window.sessionStorage.getItem('mm.installPrompt.dismissed')).toBe('1');

    // Re-mount and re-fire to prove the dismissal sticks for the session.
    unmount();
    render(<InstallPrompt />);
    fireBeforeInstallPrompt();
    expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
  });

  it('stays hidden when the app already runs in display-mode: standalone', () => {
    (window.matchMedia as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    render(<InstallPrompt />);
    fireBeforeInstallPrompt();
    expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
  });
});
