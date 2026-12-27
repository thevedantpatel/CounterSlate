import type { Metadata } from 'next';
import { AuthGate } from '@/components/AuthGate';

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export default function AppShellLayout({ children }: { children: React.ReactNode }) {
  return <AuthGate>{children}</AuthGate>;
}
