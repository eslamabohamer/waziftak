import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getCompany } from '@/server/seo-data';
import App from '@/src/App';

export const runtime = 'nodejs';
export const revalidate = 900;

const fmt = (n: number) => new Intl.NumberFormat('en-US').format(n);

export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> },
): Promise<Metadata> {
  const { id } = await params;
  const company: any = await getCompany(decodeURIComponent(id));
  if (!company) return { title: 'شركة غير متاحة' };
  const description =
    company.tagline ||
    `${company.name} — ${fmt(company.openRoles)} وظيفة مفتوحة على وظيفتك | Waziftak`;
  return {
    title: `${company.name} — وظائف`,
    description,
    alternates: { canonical: `/companies/${encodeURIComponent(company.id)}` },
    openGraph: {
      title: `${company.name} | وظيفتك Waziftak`,
      description,
      images: [{ url: '/og-image.jpg', width: 1200, height: 630, alt: 'وظيفتك | Waziftak' }],
    },
  };
}

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const company: any = await getCompany(decodeURIComponent(id));
  if (!company) notFound();
  return <App initialCompanyId={company.id} />;
}
