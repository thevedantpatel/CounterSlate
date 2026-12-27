import type { Metadata, Viewport } from 'next';
import { ToastProvider } from '@/components/ui/ToastContext';
import { InstallAppBanner } from '@/components/pwa/InstallAppBanner';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://www.counterslate.in'),
  title: {
    default: 'CounterSlate — Billing, Stock & Khata Software for Indian Building-Material Distributors',
    template: '%s | CounterSlate',
  },
  description:
    'Turn Hinglish WhatsApp orders into 2-copy A4 delivery challans & GST invoices in 15 seconds. Shade/batch stock lock, Dual-Book Khata, evening galla closing, E-Way Bill JSON & Tally Prime XML v2 for tiles, plywood, sanitary & hardware counters.',
  applicationName: 'CounterSlate',
  keywords: [
    'CounterSlate',
    'building material billing software India',
    'tiles distributor billing software',
    'plywood laminate stock software',
    'hardware wholesale billing app',
    'sanitaryware distributor ERP',
    'delivery challan to GST invoice software',
    '2 copy A4 delivery challan software',
    'WhatsApp order billing software India',
    'dual book khata software',
    'galla cash closing app',
    'Tally Prime XML export billing software',
    'free E-Way bill JSON generator',
    'NIC E-Invoice JSON software India',
    'Indian wholesale distribution software',
  ],
  authors: [{ name: 'CounterSlate', url: 'https://www.counterslate.in' }],
  creator: 'CounterSlate',
  publisher: 'CounterSlate',
  category: 'business',
  alternates: {
    canonical: '/',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    title: 'CounterSlate — Orders, Stock & Khata for Indian Building-Material Counters',
    description:
      '15-sec Hinglish WhatsApp orders, 2-copy A4 delivery challans, shade/batch stock lock, Dual-Book Khata, evening galla closing & Tally Prime XML v2.',
    url: 'https://www.counterslate.in',
    siteName: 'CounterSlate',
    locale: 'en_IN',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'CounterSlate — Orders, Stock & Khata for Indian Distributors',
    description:
      '15-sec WhatsApp orders, 2-copy A4 challans, shade/batch stock lock, Dual-Book Khata & Tally Prime XML v2.',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'CounterSlate',
  },
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#111827',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-[100dvh] bg-[#FAF9F6] font-sans text-[#151921] antialiased">
        <ToastProvider>
          {children}
          <InstallAppBanner />
        </ToastProvider>
      </body>
    </html>
  );
}
