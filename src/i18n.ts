// Arabic/English UI strings. Job titles/descriptions stay as published by
// their source; only the interface chrome is translated. Language choice
// is persisted and flips document direction (RTL/LTR) for real.
export type Lang = 'en' | 'ar';

export const STRINGS = {
  en: {
    jobs: 'Jobs', companies: 'Companies', docs: 'API docs', dashboard: 'Dashboard',
    signIn: 'Sign in / Register', signOut: 'Sign out', notifications: 'Notifications',
    brandName: 'Waziftak', brandAlt: 'وظيفتك', brandTag: 'وظيفتك · job board',
    kicker: '✦ Waziftak · Salary-transparent · Skill-matched · Real jobs from everywhere',
    heroTitleA: 'Jobs, woven', heroTitleB: 'to fit you.',
    heroLede: 'Waziftak (وظيفتك) aggregates real listings hourly from public job boards and company career pages — with salary bands, skill-match scores and application tracking, in Arabic and English.',
    openRoles: 'open roles', companiesCount: 'companies', sources: 'job sources',
    platformStats: 'Platform statistics',
    stickerNoVoid: 'no cover-letter void', stickerAlerts: 'alerts that match',
    ticketMatch: 'MATCH 92%', ticketStage: 'Stage: Interview → Offer next',
    categoriesHint: 'Sorted by open roles — tap a category to filter the board.',
    companiesHint: 'Sorted by open roles — tap a company to view it.',
    showMore: 'Show more', showLess: 'Show less',
    openRolesCount: (n: string) => `${n} open roles`,
    recommended: 'Recommended for you', recommendedHint: 'Ranked by your skills, behaviour, followed companies and preferences.',
    categories: 'Browse by category', latest: 'Latest jobs', topCompanies: 'Companies hiring now',
    searchLabel: 'Search title, company or skill', searchPlaceholder: 'e.g. React, Cairo, remote…',
    category: 'Category', location: 'Location', type: 'Type', all: 'All',
    remoteOnly: 'Remote only', minSalary: 'Min. salary (USD/mo)', minMatch: 'Min. match %',
    sort: 'Sort', newest: 'Newest', highestSalary: 'Highest salary', fewestApplicants: 'Fewest applicants',
    viewApply: 'View & apply', save: 'Save', saved: 'Saved', compare: 'Compare', comparing: 'Comparing ✓',
    applied: 'Applied ✓', postedToday: 'Posted today', postedAgo: (d: number) => `Posted ${d}d ago`,
    applicants: 'applicants', via: 'via', applyOn: (s: string) => `Apply on ${s} ↗`,
    whyRecommended: 'Why this job?', dismiss: 'Not interested',
    liveStrip: 'Live board — real aggregated jobs plus direct postings, stored on the server and following you across devices.',
    noJobs: 'No jobs match those filters', noJobsHint: 'Loosen the filters — or set a job alert in your dashboard and we will watch for you.',
    results: (n: number, total: number) => `Showing ${n} of ${total} jobs`,
    loadMore: 'Load more jobs',
    filters: 'Filters', clearAll: 'Clear all', activeFilters: (n: number) => `${n} active`,
    source: 'Source', company: 'Company', companyPlaceholder: 'Search company…',
    locationPlaceholder: 'City or country…', workMode: 'Work mode',
    country: 'Country', city: 'City / governorate', allCountries: 'All countries',
    allCities: 'All cities', subcategory: 'Subcategory', placeGroup: 'Place',
    jobGroup: 'Job', moreGroup: 'More filters', quickPlaces: 'Quick places',
    regionEgypt: 'Egypt', regionGulf: 'Gulf', regionEurope: 'Europe',
    regionAsia: 'Asia', regionAmericas: 'Americas', regionRemote: 'Remote worldwide',
    remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site',
    level: 'Experience level', intern: 'Intern', junior: 'Junior', mid: 'Mid-level',
    senior: 'Senior', lead: 'Lead', manager: 'Manager',
    language: 'Listing language', langAr: 'Arabic', langEn: 'English',
    postedWithin: 'Date posted', anyTime: 'Any time', today: 'Today',
    pastWeek: 'Past week', pastMonth: 'Past month', skills: 'Skills',
    maxSalary: 'Max. salary (USD/mo)', hasSalary: 'Salary published',
    bestMatch: 'Best match', searching: 'Searching…',
    jobsFound: (n: number) => `${n.toLocaleString()} job${n === 1 ? '' : 's'} found`,
    prevPage: '← Previous', nextPage: 'Next →',
    pageOf: (p: number, pages: number) => `Page ${p} of ${pages}`,
    saveSearch: '★ Save search', allSources: 'All sources',
    salaryOrderHint: 'Min. salary is above max. — swapped for the search.',
    aboutTitle: 'About Waziftak | وظيفتك',
    aboutBody: 'Waziftak (وظيفتك) is a bilingual job platform that aggregates real, continuously refreshed listings from public job boards and company career pages, with published salary bands, skill-match scoring, smart recommendations, job alerts and end-to-end application tracking — in Arabic and English.',
    footerTagline: 'Real jobs, refreshed around the clock — React + TypeScript + Node.js serverless API + PostgreSQL.',
    footerStored: 'Jobs, accounts and applications are stored in PostgreSQL.',
    apiDocsLink: 'API documentation',
    companiesTitle: 'Companies hiring now',
    companiesLede: 'Research before you apply — search the directory, then open a company for its open roles.',
    companySearchLabel: 'Search companies', companySearchPlaceholder: 'Company, industry or city…',
    search: 'Search', clear: 'Clear', loadMoreCompanies: 'Load more companies',
    companiesShowing: (n: number, total: number) => `Showing ${n} of ${total} companies`,
    noCompanies: 'No companies match that search.',
    viewCompany: 'View company', allCompanies: '← All companies',
    people: 'people', followers: (n: number) => `${n} follower${n === 1 ? '' : 's'}`,
    medianSalary: 'median salary', perks: 'Perks', openRolesAt: (name: string) => `Open roles at ${name}`,
    follow: '+ Follow', following: '✓ Following', yourCompany: 'Your company',
    salaryNotPublished: 'Salary not published', backToJobs: '← Back to jobs',
    aboutRole: 'About the role', skillsHeading: 'Skills', similarJobs: 'Similar jobs',
  },
  ar: {
    jobs: 'الوظائف', companies: 'الشركات', docs: 'توثيق API', dashboard: 'لوحة التحكم',
    signIn: 'تسجيل الدخول / إنشاء حساب', signOut: 'تسجيل الخروج', notifications: 'الإشعارات',
    brandName: 'وظيفتك', brandAlt: 'Waziftak', brandTag: 'WAZIFTAK · منصة وظائف',
    kicker: '✦ وظيفتك · رواتب معلنة · تطابق مهارات · وظائف حقيقية من كل مكان',
    heroTitleA: 'وظائف مصممة', heroTitleB: 'على مقاسك.',
    heroLede: '«وظيفتك» (Waziftak) تجمع وظائف حقيقية كل ساعة من لوحات وظائف عامة وصفحات شركات — مع نطاقات رواتب ودرجة تطابق مهارات وتتبع طلبات، بالعربية والإنجليزية.',
    openRoles: 'وظيفة مفتوحة', companiesCount: 'شركة', sources: 'مصدر وظائف',
    platformStats: 'إحصائيات المنصة',
    stickerNoVoid: 'لا طلبات تضيع في الفراغ', stickerAlerts: 'تنبيهات على مقاسك',
    ticketMatch: 'تطابق ٩٢٪', ticketStage: 'المرحلة: مقابلة ← العرض التالي',
    categoriesHint: 'مرتبة بعدد الوظائف المفتوحة — اضغط تصنيفًا لتصفية اللوحة.',
    companiesHint: 'مرتبة بعدد الوظائف المفتوحة — اضغط شركة لعرضها.',
    showMore: 'إظهار المزيد', showLess: 'إظهار أقل',
    openRolesCount: (n: string) => `${n} وظيفة مفتوحة`,
    recommended: 'مقترح لك', recommendedHint: 'مرتبة حسب مهاراتك وتصرفاتك والشركات التي تتابعها وتفضيلاتك.',
    categories: 'تصفح حسب التصنيف', latest: 'أحدث الوظائف', topCompanies: 'شركات توظّف الآن',
    searchLabel: 'ابحث بالعنوان أو الشركة أو المهارة', searchPlaceholder: 'مثال: React، القاهرة، عن بُعد…',
    category: 'التصنيف', location: 'الموقع', type: 'النوع', all: 'الكل',
    remoteOnly: 'عن بُعد فقط', minSalary: 'الحد الأدنى للراتب (دولار/شهر)', minMatch: 'الحد الأدنى للتطابق %',
    sort: 'الترتيب', newest: 'الأحدث', highestSalary: 'الأعلى راتبًا', fewestApplicants: 'الأقل متقدمين',
    viewApply: 'عرض وتقديم', save: 'حفظ', saved: 'محفوظة', compare: 'مقارنة', comparing: 'تُقارن ✓',
    applied: 'تم التقديم ✓', postedToday: 'نُشرت اليوم', postedAgo: (d: number) => `نُشرت قبل ${d} يوم`,
    applicants: 'متقدم', via: 'عبر', applyOn: (s: string) => `قدّم على ${s} ↗`,
    whyRecommended: 'لماذا هذه الوظيفة؟', dismiss: 'غير مهتم',
    liveStrip: 'لوحة حية — وظائف حقيقية مجمّعة ووظائف مباشرة، محفوظة على الخادم وتتبعك عبر أجهزتك.',
    noJobs: 'لا وظائف تطابق هذه الفلاتر', noJobsHint: 'خفف الفلاتر — أو فعّل تنبيه وظائف من لوحة التحكم وسنراقب لك.',
    results: (n: number, total: number) => `عرض ${n} من ${total} وظيفة`,
    loadMore: 'تحميل المزيد من الوظائف',
    filters: 'الفلاتر', clearAll: 'مسح الكل', activeFilters: (n: number) => `${n} مفعّل`,
    source: 'المصدر', company: 'الشركة', companyPlaceholder: 'ابحث عن شركة…',
    locationPlaceholder: 'مدينة أو دولة…', workMode: 'نمط العمل',
    country: 'الدولة', city: 'المدينة / المحافظة', allCountries: 'كل الدول',
    allCities: 'كل المدن', subcategory: 'التصنيف الفرعي', placeGroup: 'المكان',
    jobGroup: 'الوظيفة', moreGroup: 'فلاتر إضافية', quickPlaces: 'أماكن سريعة',
    regionEgypt: 'مصر', regionGulf: 'الخليج', regionEurope: 'أوروبا',
    regionAsia: 'آسيا', regionAmericas: 'الأمريكتان', regionRemote: 'عن بُعد عالميًا',
    remote: 'عن بُعد', hybrid: 'هجين', onsite: 'من المكتب',
    level: 'مستوى الخبرة', intern: 'متدرب', junior: 'مبتدئ', mid: 'متوسط',
    senior: 'خبير', lead: 'قائد فريق', manager: 'مدير',
    language: 'لغة الإعلان', langAr: 'العربية', langEn: 'الإنجليزية',
    postedWithin: 'تاريخ النشر', anyTime: 'أي وقت', today: 'اليوم',
    pastWeek: 'آخر أسبوع', pastMonth: 'آخر شهر', skills: 'المهارات',
    maxSalary: 'الحد الأقصى للراتب (دولار/شهر)', hasSalary: 'الراتب معلن',
    bestMatch: 'الأفضل تطابقًا', searching: 'جارٍ البحث…',
    jobsFound: (n: number) => `وُجدت ${n.toLocaleString('ar-EG')} وظيفة`,
    prevPage: '→ السابق', nextPage: 'التالي ←',
    pageOf: (p: number, pages: number) => `صفحة ${p} من ${pages}`,
    saveSearch: '★ احفظ البحث', allSources: 'كل المصادر',
    salaryOrderHint: 'الحد الأدنى أعلى من الأقصى — تم تبديلهما في البحث.',
    aboutTitle: 'حول منصة وظيفتك | Waziftak',
    aboutBody: '«وظيفتك» (Waziftak) منصة وظائف ثنائية اللغة تجمع وظائف حقيقية متجددة باستمرار من لوحات وظائف عامة وصفحات شركات، مع رواتب معلنة ودرجة تطابق مهارات وتوصيات ذكية وتنبيهات وظائف وتتبع كامل لطلبات التقديم — بالعربية والإنجليزية.',
    footerTagline: 'وظائف حقيقية تتجدد على مدار اليوم — React + TypeScript + Node.js + PostgreSQL.',
    footerStored: 'الوظائف والحسابات وطلبات التقديم محفوظة في PostgreSQL.',
    apiDocsLink: 'توثيق API',
    companiesTitle: 'شركات توظّف الآن',
    companiesLede: 'ابحث في دليل الشركات قبل التقديم، ثم افتح الشركة لعرض وظائفها المفتوحة.',
    companySearchLabel: 'ابحث عن شركة', companySearchPlaceholder: 'اسم الشركة أو المجال أو المدينة…',
    search: 'بحث', clear: 'مسح', loadMoreCompanies: 'تحميل المزيد من الشركات',
    companiesShowing: (n: number, total: number) => `عرض ${n} من ${total} شركة`,
    noCompanies: 'لا توجد شركات تطابق هذا البحث.',
    viewCompany: 'عرض الشركة', allCompanies: 'كل الشركات ←',
    people: 'موظف', followers: (n: number) => `${n} متابع`,
    medianSalary: 'وسيط الراتب', perks: 'المزايا', openRolesAt: (name: string) => `الوظائف المفتوحة في ${name}`,
    follow: '+ متابعة', following: '✓ تتابعها', yourCompany: 'شركتك',
    salaryNotPublished: 'الراتب غير معلن', backToJobs: 'العودة إلى الوظائف ←',
    aboutRole: 'عن الوظيفة', skillsHeading: 'المهارات', similarJobs: 'وظائف مشابهة',
  },
} as const;

export type Strings = typeof STRINGS.en;

// Category values stay in English in the DB/API (they are filter values);
// only their display label is translated. The aggregator normalises to the
// first six; the rest cover direct postings and older rows. Unknown values
// fall back to the original text rather than disappearing.
const CATEGORY_LABELS_AR: Record<string, string> = {
  engineering: 'البرمجة والهندسة', design: 'التصميم', data: 'البيانات',
  product: 'المنتج', marketing: 'التسويق', operations: 'العمليات',
  sales: 'المبيعات', finance: 'المالية', accounting: 'المحاسبة',
  'human resources': 'الموارد البشرية', hr: 'الموارد البشرية',
  'customer support': 'دعم العملاء', 'customer service': 'خدمة العملاء',
  support: 'الدعم', healthcare: 'الرعاية الصحية', education: 'التعليم',
  legal: 'القانون', it: 'تقنية المعلومات',
  'information technology': 'تقنية المعلومات', software: 'البرمجيات',
  development: 'التطوير', qa: 'ضمان الجودة', security: 'الأمن',
  writing: 'الكتابة', content: 'المحتوى', business: 'الأعمال',
  'business development': 'تطوير الأعمال', administration: 'الإدارة',
  admin: 'الإدارة', management: 'الإدارة',
  'project management': 'إدارة المشاريع', recruiting: 'التوظيف',
  analytics: 'التحليلات', 'data science': 'علم البيانات',
  'machine learning': 'تعلم الآلة', 'artificial intelligence': 'الذكاء الاصطناعي',
  other: 'أخرى', general: 'عام',
};

export function categoryLabel(value: string, lang: Lang): string {
  if (lang !== 'ar' || !value) return value;
  return CATEGORY_LABELS_AR[value.trim().toLowerCase()] || value;
}

export function loadLang(): Lang {
  try {
    const saved = localStorage.getItem('hireloom-lang');
    if (saved === 'ar' || saved === 'en') return saved;
  } catch { /* storage unavailable */ }
  // Arabic-first audience: first visits open in Arabic/RTL; an explicit
  // saved choice always wins on later visits.
  return 'ar';
}

export function applyLang(lang: Lang) {
  try { localStorage.setItem('hireloom-lang', lang); } catch { /* ignore */ }
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}
