import { DeveloperCredit, PrimaryLink } from '@/components/ui';

export default function NotFound() {
  return (
    <main className="seo-page">
      <div className="empty">
        <h1>الصفحة دي مش موجودة</h1>
        <p>يمكن الوظيفة اتقفلت أو الرابط اتغير. ارجع للوحة وشوف أحدث الوظائف الحية.</p>
        <p className="mt-5"><PrimaryLink href="/">تصفح الوظائف</PrimaryLink></p>
      </div>
      <section className="about-platform" aria-label="عن وظيفتك">
        <h2>وظيفتك | Waziftak</h2>
        <DeveloperCredit />
      </section>
    </main>
  );
}
