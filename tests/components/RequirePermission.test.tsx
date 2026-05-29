// Behavioral test for the route-level gate. The gate sits BELOW
// ProtectedRoute in the tree, so by the time it runs the user is
// already authenticated; this test exercises (a) allowed -> renders
// children, (b) denied -> redirects to fallback.

import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockUseHasPermission = vi.fn<(key: string) => boolean>();

vi.mock('../../src/hooks/useHasPermission', () => ({
  useHasPermission: (key: string) => mockUseHasPermission(key),
}));

import RequirePermission from '../../src/components/RequirePermission';
import { PERMISSIONS } from '../../src/lib/permissions';

beforeEach(() => {
  mockUseHasPermission.mockReset();
});

function renderAt(path: string, element: React.ReactNode) {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/dashboard" element={<div>DASHBOARD_FALLBACK</div>} />
        <Route path="/custom-fallback" element={<div>CUSTOM_FALLBACK</div>} />
        <Route path="/gated" element={element} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RequirePermission', () => {
  it('renders children when the permission is granted', () => {
    mockUseHasPermission.mockReturnValue(true);
    renderAt(
      '/gated',
      <RequirePermission permission={PERMISSIONS.PaymentsViewRows}>
        <div>GATED_CONTENT</div>
      </RequirePermission>,
    );
    expect(screen.getByText('GATED_CONTENT')).toBeInTheDocument();
    expect(screen.queryByText('DASHBOARD_FALLBACK')).not.toBeInTheDocument();
    expect(mockUseHasPermission).toHaveBeenCalledWith('payments.viewRows');
  });

  it('redirects to /dashboard by default when denied', () => {
    mockUseHasPermission.mockReturnValue(false);
    renderAt(
      '/gated',
      <RequirePermission permission={PERMISSIONS.PaymentsViewRows}>
        <div>GATED_CONTENT</div>
      </RequirePermission>,
    );
    expect(screen.queryByText('GATED_CONTENT')).not.toBeInTheDocument();
    expect(screen.getByText('DASHBOARD_FALLBACK')).toBeInTheDocument();
  });

  it('redirects to a custom fallback when supplied', () => {
    mockUseHasPermission.mockReturnValue(false);
    renderAt(
      '/gated',
      <RequirePermission
        permission={PERMISSIONS.SettingsEditGym}
        fallback="/custom-fallback"
      >
        <div>GATED_CONTENT</div>
      </RequirePermission>,
    );
    expect(screen.queryByText('GATED_CONTENT')).not.toBeInTheDocument();
    expect(screen.getByText('CUSTOM_FALLBACK')).toBeInTheDocument();
  });

  it('passes the permission key straight to useHasPermission (no remapping)', () => {
    mockUseHasPermission.mockReturnValue(true);
    renderAt(
      '/gated',
      <RequirePermission permission={PERMISSIONS.SettingsEditGym}>
        <span>OK</span>
      </RequirePermission>,
    );
    expect(mockUseHasPermission).toHaveBeenCalledTimes(1);
    expect(mockUseHasPermission).toHaveBeenCalledWith('settings.editGym');
  });
});
