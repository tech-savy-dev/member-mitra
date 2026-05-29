// Step 12.2 mobile-viewport sweep: lock in the 44 px touch-target floor
// (CLAUDE.md §9 / DESIGN.md §9 "Mobile primary CTAs"). These tests assert
// the Tailwind classes on every Button + Input + Select size so a future
// refactor that drops the responsive bump will fail loudly, instead of
// quietly regressing mobile tap accuracy.
//
// We do NOT measure pixels (jsdom has no layout). The contract under test
// is: the primitive emits `h-11` (44 px) on `<lg` and `h-10`/`h-9` on `lg+`
// for the bumped sizes. The Tailwind class compiles to the right rule;
// catching the class is equivalent to catching the pixel value.

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from '../../../src/components/ui/Button';
import { Input } from '../../../src/components/ui/Input';
import { Select } from '../../../src/components/ui/Select';

describe('mobile touch-target floor (Step 12.2)', () => {
  describe('Button', () => {
    it('size="md" is 44 px on mobile (<lg) and 40 px on desktop (lg+)', () => {
      render(<Button data-testid="btn">Save</Button>);
      const btn = screen.getByTestId('btn');
      expect(btn.className).toContain('h-11');
      expect(btn.className).toContain('lg:h-10');
    });

    it('size="icon" is 44 × 44 on mobile and 36 × 36 on desktop', () => {
      render(
        <Button size="icon" aria-label="actions">
          <span aria-hidden>·</span>
        </Button>,
      );
      const btn = screen.getByRole('button', { name: /actions/i });
      expect(btn.className).toContain('h-11');
      expect(btn.className).toContain('w-11');
      expect(btn.className).toContain('lg:h-9');
      expect(btn.className).toContain('lg:w-9');
    });

    it('size="lg" stays at 48 px across all viewports', () => {
      render(
        <Button size="lg" data-testid="btn">
          Submit
        </Button>,
      );
      const btn = screen.getByTestId('btn');
      expect(btn.className).toContain('h-12');
      // Defensive: lg should NOT carry the mobile→desktop bump classes,
      // otherwise the dialog footer CTAs would shrink on desktop.
      expect(btn.className).not.toContain('lg:h-10');
      expect(btn.className).not.toContain('lg:h-9');
    });

    it('size="sm" stays at 32 px -- documented compact secondary action', () => {
      render(
        <Button size="sm" data-testid="btn">
          Copy
        </Button>,
      );
      const btn = screen.getByTestId('btn');
      expect(btn.className).toContain('h-8');
    });
  });

  describe('Input', () => {
    it('sz="md" is 44 px on mobile and 40 px on desktop', () => {
      render(<Input data-testid="in" />);
      const input = screen.getByTestId('in');
      expect(input.className).toContain('h-11');
      expect(input.className).toContain('lg:h-10');
    });

    it('sz="lg" stays at 48 px across viewports', () => {
      render(<Input sz="lg" data-testid="in" />);
      const input = screen.getByTestId('in');
      expect(input.className).toContain('h-12');
      expect(input.className).not.toContain('lg:h-10');
    });
  });

  describe('Select', () => {
    it('is 44 px on mobile and 40 px on desktop', () => {
      render(
        <Select data-testid="sel">
          <option value="a">A</option>
        </Select>,
      );
      const sel = screen.getByTestId('sel');
      expect(sel.className).toContain('h-11');
      expect(sel.className).toContain('lg:h-10');
    });
  });
});
