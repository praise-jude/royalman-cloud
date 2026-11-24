// Public business details, shown in the footer, on the Contact page and in the Terms. One place to update.
export const COMPANY = {
  legalName: "Royalman Digital Concepts",
  // CAC registration (e.g. "BN 1234567" or "RC 1234567"); shown wherever the company is named once set.
  registration: "BN 8040965" as string | null,
  location: "Abuja, Nigeria",
  email: "info@royalmancloud.com",
  // Customers reach us on WhatsApp (chat), not by phone call.
  whatsapp: "+234 803 630 5562",
  whatsappHref: "https://wa.me/2348036305562",
  // Our own US text (SMS) number, shown as a test line while virtual numbers are new.
  usText: "+1 (380) 247-5850",
  usTextHref: "sms:+13802475850",
};

export const companyLine = () => `${COMPANY.legalName}${COMPANY.registration ? ` (${COMPANY.registration})` : ""}, ${COMPANY.location}`;
