import type { Metadata } from 'next';
import { AuthGate } from '@/components/AuthGate';
import { OfflineSyncBanner } from '@/components/pwa/OfflineSyncBanner';
import { DesktopShortcuts } from '@/components/layout/DesktopShortcuts';

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export default function AppShellLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate>
      <OfflineSyncBanner />
      <DesktopShortcuts />
      {children}
    </AuthGate>
  );
}
