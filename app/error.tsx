'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="seo-page">
      <div className="empty" role="alert">
        <h1>حصلت مشكلة مؤقتة</h1>
        <p>الوظائف الحية ما اتحملتش دلوقتي. جرّب تاني بعد لحظات.</p>
        <p className="mt-5">
          <button type="button" className="btn solid big" onClick={reset}>
            إعادة المحاولة
          </button>
        </p>
      </div>
    </main>
  );
}
