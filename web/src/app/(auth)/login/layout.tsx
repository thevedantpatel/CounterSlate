import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Sign In or Start Free Trial',
  description:
    'Open your CounterSlate distribution counter in 30 seconds. 14-day free trial for Indian tiles, plywood, sanitaryware, hardware & building-material wholesalers.',
  alternates: {
    canonical: 'https://www.counterslate.in/login',
  },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
