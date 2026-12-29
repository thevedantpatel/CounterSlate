import type { Metadata } from 'next';
import { AuthGate } from '@/components/AuthGate';
import { OfflineSyncBanner } from '@/components/pwa/OfflineSyncBanner';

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
      {children}
    </AuthGate>
  );
}
