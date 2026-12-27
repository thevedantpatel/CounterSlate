import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/login'],
        disallow: [
          '/orders',
          '/new-order',
          '/money',
          '/history',
          '/parties',
          '/stock',
          '/returns',
          '/settings',
          '/profile',
        ],
      },
    ],
    sitemap: 'https://counterslate.in/sitemap.xml',
    host: 'https://counterslate.in',
  };
}
