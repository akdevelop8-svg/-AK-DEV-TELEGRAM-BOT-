export type PackageId = "basic" | "growth" | "pro" | "premium" | "elite";

export interface WebsitePackage {
  id: PackageId;
  name: string;
  price: number;
  audienceEn: string;
  audienceAm: string;
  featuresEn: string[];
  featuresAm: string[];
  revisions: number;
}

export const websitePackages: WebsitePackage[] = [
  {
    id: "basic", name: "BASIC", price: 5500,
    audienceEn: "Personal portfolios and quick online presence",
    audienceAm: "ለግል ፖርትፎሊዮዎች እና በፍጥነት በኢንተርኔት ላይ መታየት ለሚፈልጉ",
    featuresEn: ["Simple landing page", "Mobile-friendly design", "Contact form"],
    featuresAm: ["ቀላል Landing page", "ለሞባይል የተስማማ ዲዛይን", "Contact form"],
    revisions: 1,
  },
  {
    id: "growth", name: "GROWTH", price: 8500,
    audienceEn: "Freelancers and small service providers",
    audienceAm: "ለFreelancer-ዎች እና ለትንንሽ አገልግሎት ሰጪዎች",
    featuresEn: ["Custom design and branding", "Basic SEO setup", "Contact form and map integration"],
    featuresAm: ["ብጁ ዲዛይን እና የብራንድ አቀራረብ", "መሠረታዊ SEO ማዋቀር", "Contact form እና የካርታ ግንኙነት"],
    revisions: 2,
  },
  {
    id: "pro", name: "PRO", price: 11500,
    audienceEn: "Established small businesses",
    audienceAm: "ለተመሰረቱ ትንንሽ ንግዶች",
    featuresEn: ["Custom design with brand guidelines", "Full SEO setup and fast-loading optimization", "Blog or news section"],
    featuresAm: ["ከብራንድ መመሪያ ጋር ብጁ ዲዛይን", "ሙሉ SEO ማዋቀር እና የፍጥነት ማሻሻያ", "የBlog ወይም News ክፍል"],
    revisions: 3,
  },
  {
    id: "premium", name: "PREMIUM", price: 15000,
    audienceEn: "Companies needing tailored business tools",
    audienceAm: "ብጁ የንግድ መሣሪያዎችን ለሚፈልጉ ኩባንያዎች",
    featuresEn: ["Custom web app or advanced functionality", "Booking, membership, or client portal features", "Admin dashboard and content management", "Analytics and performance tracking", "Priority support for 1 to 3 months"],
    featuresAm: ["ብጁ Web app ወይም የላቁ ተግባራት", "Booking፣ Membership ወይም Client portal", "Admin dashboard እና የይዘት አስተዳደር", "Analytics እና የአፈጻጸም ክትትል", "ለ1 እስከ 3 ወራት ቅድሚያ ያለው Support"],
    revisions: 4,
  },
  {
    id: "elite", name: "ELITE", price: 20000,
    audienceEn: "Growing e-commerce brands and larger organizations",
    audienceAm: "ለሚያድጉ E-commerce ብራንዶች እና ትላልቅ ድርጅቶች",
    featuresEn: ["Online store with payment integration", "Multi-language support", "Advanced security and backups", "CRM, email marketing and other API integrations", "Ongoing maintenance and dedicated support"],
    featuresAm: ["ከክፍያ ግንኙነት ጋር Online store", "ብዙ ቋንቋዎችን መደገፍ", "የላቀ Security እና Backups", "CRM፣ Email marketing እና ሌሎች API integrations", "ቀጣይ ጥገና እና የተለየ Support"],
    revisions: 5,
  },
];

export function getWebsitePackage(id: string): WebsitePackage | undefined {
  return websitePackages.find((item) => item.id === id);
}

export function formatWebsitePricing(language: "am" | "en"): string {
  const amharic = language === "am";
  const intro = amharic
    ? "🌐 AK DEVELOP — የድረ-ገጽ ፓኬጆች\nዋጋዎቹ በETB ናቸው። ፓኬጅ ይምረጡና የፕሮጀክት ጥያቄ ይጀምሩ።"
    : "🌐 AK DEVELOP — WEBSITE DEVELOPMENT PACKAGES\nAll prices are in ETB. Choose a package to start a project request.";
  const blocks = websitePackages.map((item) => {
    const audience = amharic ? item.audienceAm : item.audienceEn;
    const features = amharic ? item.featuresAm : item.featuresEn;
    const revision = amharic
      ? item.revisions + " ዙር ማሻሻያ ተካትቷል"
      : item.revisions + " revision " + (item.revisions === 1 ? "round" : "rounds") + " included";
    const displayName = item.id === "pro"
      ? (amharic ? "⭐ PRO — በብዙ የተመረጠ" : "⭐ PRO — POPULAR")
      : item.name;
    return [
      displayName + " — " + item.price.toLocaleString("en-US") + " ETB",
      audience,
      amharic ? "የሚካተቱት፦" : "Includes:",
      ...features.map((feature) => "• " + feature),
      "• " + revision,
    ].join("\n");
  });
  return [intro, ...blocks].join("\n\n");
}
