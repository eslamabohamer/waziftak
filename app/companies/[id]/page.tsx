import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCompany } from '@/server/seo-data';
import { Badge, Card, DeveloperCredit, GhostLink, SectionHeading } from '@/components/ui';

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

  return (
    <main className="seo-page" style={{ maxWidth: 1100 }}>
      <p className="mb-4">
        <GhostLink href="/">← كل الوظائف</GhostLink>
      </p>
      <section className="seo-card">
        <div className="company-hero" style={{ margin: 0 }}>
          <span className="avatar big" style={{ background: company.hue || '#0c2b2e' }} aria-hidden="true">
            {String(company.name || 'و')[0]}
          </span>
          <div>
            <h1>
              <bdi>{company.name}</bdi>
            </h1>
            {company.tagline ? <p className="tag">{company.tagline}</p> : null}
            <p className="meta">
              {[company.industry, company.size ? `${company.size} people` : '', company.hq]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p className="mt-2">
              <Badge tone="lime">{fmt(company.openRoles)} وظيفة مفتوحة</Badge>
            </p>
          </div>
        </div>
        {company.about ? <p className="about mt-5">{company.about}</p> : null}
        {company.perks?.length ? (
          <ul className="chips" aria-label="المزايا">
            {company.perks.map((p: string) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="mt-10" aria-label="الوظائف المفتوحة">
        <SectionHeading
          title={`وظائف مفتوحة في ${company.name}`}
          sub="اضغط أي وظيفة لعرض تفاصيلها والتقديم من مصدرها."
        />
        {company.jobs.length === 0 ? (
          <div className="empty">
            <h2>لا وظائف مفتوحة حاليًا</h2>
            <p>تابع الشركة على وظيفتك ليصلك إشعار عند نشر وظيفة جديدة.</p>
          </div>
        ) : (
          <div className="grid">
            {company.jobs.map((job: any) => (
              <Card key={job.id}>
                <h3 className="text-xl font-extrabold leading-relaxed">
                  <Link href={`/jobs/${encodeURIComponent(job.id)}`}>
                    <bdi>{job.title}</bdi>
                  </Link>
                </h3>
                <p className="meta">
                  <bdi>{job.location}</bdi> · {job.type}
                  {job.remote ? ' · عن بُعد' : ''}
                </p>
                {job.salaryMin ? (
                  <p className="salary" dir="ltr">
                    ${fmt(job.salaryMin)}–${fmt(job.salaryMax)}
                    <span> / month</span>
                  </p>
                ) : null}
                {job.skills?.length ? (
                  <ul className="chips small">
                    {job.skills.slice(0, 6).map((s: string) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                ) : null}
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="about-platform" aria-label="عن وظيفتك">
        <h2>وظيفتك | Waziftak</h2>
        <DeveloperCredit />
      </section>
    </main>
  );
}
