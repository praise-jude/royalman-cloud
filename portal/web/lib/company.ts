// Public business details, shown in the footer, on the Contact page and in the Terms. One place to update.
export const COMPANY = {
  legalName: "Royalman Digital Concepts",
  // CAC registration (e.g. "BN 1234567" or "RC 1234567"); shown wherever the company is named once set.
  registration: "BN 8040965" as string | null,
  // The office. Also written out in the API (receipts.js, invoices-admin.js, support-ai.js, seo-engine.js).
  location: "Angwan Lamu Junction, Ado, Karu, Nasarawa State, Nigeria",
  email: "info@royalmancloud.com",
  // Customers reach us on WhatsApp (chat), not by phone call.
  whatsapp: "+234 803 630 5562",
  whatsappHref: "https://wa.me/2348036305562",
  // Our Telegram channel, e.g. "https://t.me/royalmancloud". Empty = not shown anywhere yet; once set it appears in the footer and in Google's company details.
  telegramHref: "https://t.me/royalmancloud" as string,
  // Our Discord server's invite link ("https://discord.gg/…", one that never expires). Empty = not shown anywhere yet; once
  // set it appears in the footer, on the Contact and /links pages, and in Google's company details.
  discordHref: "https://discord.gg/pFzY8fZCc5" as string,
  // Social media pages: shown under "Follow us" in the footer and on the Contact page, and given to Google as the company's
  // own profiles. An empty link is not shown. Add the Facebook page's link once known (facebook.com/<page>).
  social: [
    ["Instagram", "https://www.instagram.com/royalmandigital"],
    ["Facebook", "https://www.facebook.com/royalmandigitalconcepts"],
    ["Threads", "https://www.threads.com/@royalmandigital"],
    ["X", "https://x.com/royalmancloud"],
  ] as [string, string][],
};

// Every public profile of the company (Discord server, Telegram channel and social pages), for the footer and Google.
export const followLinks = (): [string, string][] => [
  ...(COMPANY.discordHref ? [["Discord community", COMPANY.discordHref] as [string, string]] : []),
  ...(COMPANY.telegramHref ? [["Telegram channel", COMPANY.telegramHref] as [string, string]] : []),
  ...COMPANY.social.filter(([, href]) => href),
];

export const companyLine = () => `${COMPANY.legalName}${COMPANY.registration ? ` (${COMPANY.registration})` : ""}, ${COMPANY.location}`;
