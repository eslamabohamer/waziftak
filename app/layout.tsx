import type { Metadata, Viewport } from 'next';
import { Cairo } from 'next/font/google';
import './globals.css';

const cairo = Cairo({
  subsets: ['arabic', 'latin'],
  weight: ['400', '600', '700', '800', '900'],
  variable: '--font-cairo',
  display: 'swap',
});

const SITE = 'https://waziftak-jobs.vercel.app';

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: {
    default: 'وظيفتك | Waziftak — وظائف حقيقية على مقاسك',
    template: '%s | وظيفتك Waziftak',
  },
  description:
    'وظيفتك | Waziftak — منصة وظائف حقيقية تُجمَع على مدار اليوم: رواتب معلنة، درجة تطابق مهارات، تنبيهات وظائف وتتبع طلبات، بالعربية والإنجليزية. تطوير: إسلام أبو حمر · Developed by Eslam Abuhamer.',
  authors: [{ name: 'Eslam Abuhamer — إسلام أبو حمر', url: 'https://github.com/eslamabohamer' }],
  creator: 'Eslam Abuhamer',
  alternates: { canonical: '/' },
  manifest: '/manifest.webmanifest',
  icons: { icon: '/favicon.svg', apple: '/og-image.jpg' },
  openGraph: {
    type: 'website',
    url: SITE,
    siteName: 'وظيفتك | Waziftak',
    title: 'وظيفتك | Waziftak — وظيفتك الجاية تبدأ هنا',
    description:
      'وظائف حقيقية متجددة على مدار اليوم، رواتب معلنة وتطابق مهارات وتتبع طلبات — بالعربية والإنجليزية. تطوير: إسلام أبو حمر.',
    locale: 'ar_EG',
    alternateLocale: ['en_US'],
    images: [{ url: '/og-image.jpg', width: 1200, height: 630, alt: 'وظيفتك | Waziftak' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'وظيفتك | Waziftak',
    description: 'وظيفتك الجاية تبدأ هنا — وظائف حقيقية، رواتب معلنة، تطابق مهارات. Developed by Eslam Abuhamer.',
    images: ['/og-image.jpg'],
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0c2b2e',
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'وظيفتك | Waziftak',
  url: `${SITE}/`,
  inLanguage: ['ar', 'en'],
  author: {
    '@type': 'Person',
    name: 'Eslam Abuhamer',
    alternateName: 'إسلام أبو حمر',
    url: 'https://github.com/eslamabohamer',
  },
  potentialAction: {
    '@type': 'SearchAction',
    target: `${SITE}/?q={search_term_string}`,
    'query-input': 'required name=search_term_string',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={cairo.variable} suppressHydrationWarning>
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        {children}
      </body>
    </html>
  );
}
