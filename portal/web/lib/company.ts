// Public business details, shown in the footer, on the Contact page and in the Terms. One place to update.
export const COMPANY = {
  legalName: "Royalman Digital Concepts",
  // CAC registration (e.g. "BN 1234567" or "RC 1234567"); shown wherever the company is named once set.
  registration: "BN 8040965" as string | null,
  // The office. Also written out in the API (receipts.js, invoices-admin.js, support-ai.js, seo-engine.js).
  location: "Angwan Lamu Junction, vi und Ado, Karu, Nasarawa State, Nigeria",
  email: "info@royalmancloud.com",
  // Customers reach us on WhatsApp (chat), not by phone call.
  whatsapp: "+234 803 630 5562",
  whatsappHref: "https://wa.me/2348036305562",
};

export const companyLine = () => `${COMPANY.legalName}${COMPANY.registration ? ` (${COMPANY.registration})` : ""}, ${COMPANY.location}`;
