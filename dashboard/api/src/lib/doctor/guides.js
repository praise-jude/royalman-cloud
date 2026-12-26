// AI Website Doctor — step-by-step fix guides, written for the platform the website runs on (found by the scan:
// WordPress, Shopify, Wix, Cloudflare in front, hosted with us, or any other host with cPanel). Plain steps a business
// owner can follow; nothing here runs by itself.

const HACK_CLEAN = {
  wordpress: [
    "Change your passwords first: WordPress admin users, hosting/cPanel, FTP/SFTP and the database. Delete admin users you don't recognise (Users → All users).",
    "Install the free \"Wordfence Security\" plugin and run a full scan (Wordfence → Scan). Let it repair changed WordPress files and delete the files it marks as malicious.",
    "Update WordPress, every plugin and every theme (Dashboard → Updates). Delete plugins and themes you don't use — old ones are how most sites get hacked.",
    "If the scan can't clean it, restore a backup from before the problem started, then update everything straight away.",
    "When it's clean, ask Google to look again: Search Console → Security issues → Request review.",
  ],
  shopify: [
    "Change your Shopify password and turn on two-step login (Settings → Users and permissions → your account). Remove staff and collaborators you don't recognise.",
    "Online Store → Themes → … → Edit code: look in theme.liquid and the snippets for scripts or links you didn't add, and remove them (or switch back to an earlier copy of the theme).",
    "Apps: remove apps you don't use or don't recognise.",
    "When it's clean, ask Google to look again: Search Console → Security issues → Request review.",
  ],
  wix: [
    "Change your Wix password and turn on two-step login (Account settings → Login & security). Remove site collaborators you don't recognise (Settings → Roles & permissions).",
    "Settings → Custom code: delete any code you didn't add. Check the Embed/HTML elements on your pages too.",
    "Site history (Editor → Site → Site history) can bring back an earlier clean version.",
    "When it's clean, ask Google to look again: Search Console → Security issues → Request review.",
  ],
  royalman: [
    "Change your passwords: your Royalman account, the website's admin, SFTP (Account → Hosting → Upload your website → Set SFTP password) and the database (Databases → Set database password).",
    "Account → Hosting → Backups: restore a backup from before the problem started (a safety copy of today is kept first).",
    "If your website is WordPress, update WordPress, plugins and themes straight after the restore and delete the ones you don't use.",
    "Run \"Scan website\" here again. If anything is still found, open a support ticket — our team will clean it with you.",
  ],
  any: [
    "Change every password: hosting/cPanel, the website's admin, FTP/SFTP and the database.",
    "Restore a backup from before the problem started (cPanel → Backup or JetBackup), or ask your host to scan and clean the files (many hosts use Imunify360 or ClamAV).",
    "Update the website software, plugins and themes; delete the ones you don't use.",
    "When it's clean, ask Google to look again: Search Console → Security issues → Request review.",
  ],
};

const G = {
  hack_defaced: HACK_CLEAN, hack_spam_links: HACK_CLEAN, hack_spam_title: {
    ...HACK_CLEAN,
    wordpress: ["Settings → General and your SEO plugin (Yoast/Rank Math → the home page): put back your real title and description.", ...HACK_CLEAN.wordpress],
  },
  hack_hidden_code: HACK_CLEAN, hack_miner: HACK_CLEAN, google_dangerous: HACK_CLEAN,
  hack_phone_redirect: {
    ...HACK_CLEAN,
    any: ["Open the .htaccess file in your website folder (cPanel → File Manager, show hidden files). Remove RewriteRule lines that send visitors to other websites (often with \"iPhone|Android\" or \"google\" in them).", ...HACK_CLEAN.any],
    wordpress: ["Open .htaccess (cPanel → File Manager, show hidden files) and remove RewriteRule lines that send visitors to other websites; keep only the WordPress block between \"# BEGIN WordPress\" and \"# END WordPress\".", ...HACK_CLEAN.wordpress],
  },
  scripts_new: {
    wordpress: ["Look at the plugins added or updated lately (Plugins → Installed plugins). A chat, advert or analytics plugin usually explains a new script.", "If nobody added it: deactivate plugins one by one and scan again to find which one adds it, then follow the hack clean-up steps."],
    any: ["Ask whoever manages your website whether they added a chat widget, advert, analytics or payment tool.", "If they did, press \"These are mine\" and the Doctor will stop asking. If not, treat it as a hack: change your passwords and remove the code."],
  },
  content_changed: {
    royalman: ["Open your website and check it looks right.", "If it doesn't: Account → Hosting → Backups → restore the last backup from before the change."],
    wordpress: ["Open your website and check it looks right.", "If it doesn't, check Pages → the home page → Revisions, or Settings → Reading (which page is the home page), or restore a backup."],
    any: ["Open your website and check it looks right.", "If it doesn't, restore your last good backup, or ask your developer what changed."],
  },
  headers_missing: {
    cloudflare: ["Cloudflare → your domain → SSL/TLS → Edge Certificates: turn on \"Always Use HTTPS\" and enable HSTS.", "Rules → Transform Rules → Modify Response Header: add X-Content-Type-Options = nosniff, X-Frame-Options = SAMEORIGIN and Referrer-Policy = strict-origin-when-cross-origin."],
    wordpress: ["Install the free \"Headers Security Advanced & HSTS WP\" plugin and turn on its recommended settings.", "Or add the four headers to .htaccess (cPanel → File Manager) — ask your host if you're not sure."],
    royalman: ["Press \"Repair automatically\" — the Doctor adds the headers for you and checks the website after."],
    any: ["Add to the .htaccess file in your website folder:\nHeader always set Strict-Transport-Security \"max-age=31536000\"\nHeader set X-Content-Type-Options \"nosniff\"\nHeader set X-Frame-Options \"SAMEORIGIN\"\nHeader set Referrer-Policy \"strict-origin-when-cross-origin\"", "Save, then press \"Scan website\" to check."],
  },
  sensitive_exposed: {
    royalman: ["Press \"Repair automatically\" to block these files at once.", "Then change any password that was in them, and delete the files over SFTP (Account → Hosting → Upload your website)."],
    any: ["Delete the listed files from your website folder (cPanel → File Manager).", "Change every password that was inside them (database, email, API keys).", "Keep backups outside the website folder in future."],
  },
  no_https: {
    cloudflare: ["Cloudflare → SSL/TLS → Overview: choose \"Full\" (or \"Full (strict)\" if your server has its own certificate).", "SSL/TLS → Edge Certificates: turn on \"Always Use HTTPS\"."],
    royalman: ["Account → SSL, or the website's settings in Account → Hosting: the free certificate is issued once the domain points to us."],
    wordpress: ["Ask your host to install the free Let's Encrypt certificate (cPanel → SSL/TLS Status → Run AutoSSL).", "Then Settings → General: change both addresses to https://."],
    any: ["cPanel → SSL/TLS Status → Run AutoSSL (free certificate), or ask your host to install one.", "Then press \"Scan website\" to check."],
  },
  ssl_invalid: {
    cloudflare: ["Cloudflare → SSL/TLS → Overview: if it is \"Full (strict)\", your server's own certificate must be valid — renew it, or switch to \"Full\" for now."],
    any: ["cPanel → SSL/TLS Status → Run AutoSSL to get a fresh free certificate for this exact name (with and without www).", "If you bought a certificate, reissue it for this domain and install it."],
  },
  ssl_expiring: { any: ["Renew the certificate now (cPanel → SSL/TLS, or where you bought it). Free certificates renew themselves — if this one didn't, run AutoSSL."] },
  redirect_loop: {
    cloudflare: ["Cloudflare → SSL/TLS → Overview: change \"Flexible\" to \"Full\". (Flexible + a server that forces HTTPS causes this loop.)", "Check Rules → Redirect Rules / Page Rules for two rules that send www and non-www to each other."],
    wordpress: ["Settings → General: both addresses must be the same (https://, and www or no www — not mixed).", "If you can't log in, fix the siteurl and home values in the wp_options table (phpMyAdmin)."],
    any: ["Keep only one redirect rule (http→https and www→non-www, or the other way round). Look in .htaccess and your host's redirect settings."],
  },
  site_down: {
    royalman: ["Press \"Repair automatically\" — the Doctor restarts the app and checks it.", "If it keeps stopping: Account → Hosting → Logs → App output shows the error."],
    any: ["Check your hosting account is paid and active.", "Ask your host whether the server is running; check the error log in cPanel → Errors."],
  },
  slow_response: {
    cloudflare: ["Cloudflare → Caching → Configuration: make sure caching is on; Speed → Optimization: turn on the recommended options."],
    wordpress: ["Install a cache plugin (LiteSpeed Cache if your host uses LiteSpeed, otherwise WP Super Cache) and turn it on.", "Deactivate heavy plugins you don't need; slow sliders and page builders are common causes."],
    royalman: ["Account → Hosting → your website → Global CDN: turn it on (or press \"Repair automatically\")."],
    any: ["Turn on caching at your host, or put the website behind a CDN such as Cloudflare (free).", "Ask your host whether the server is overloaded."],
  },
  heavy_page: {
    wordpress: ["Install \"Smush\" or \"EWWW Image Optimizer\" and compress all images (Bulk Smush).", "Use images no wider than 1600 px; remove sliders with many large pictures."],
    shopify: ["Upload smaller images (under 500 KB); Shopify serves them in WebP by itself.", "Remove apps you don't use — each one adds scripts."],
    wix: ["Use smaller images and fewer videos on the home page; remove apps you don't use."],
    any: ["Compress your images (squoosh.app or tinypng.com) and keep each under about 200 KB.", "Remove scripts and fonts the page doesn't need."],
  },
  broken_links: { wordpress: ["Install \"Broken Link Checker\" to list and fix them, or edit the menu (Appearance → Menus)."], any: ["Fix each link in your page or menu to the right address, or bring the missing page back."] },
  missing_assets: { any: ["Upload the missing files, or fix the file names in the page — on Linux servers \"Logo.png\" and \"logo.png\" are different files."] },
  mixed_content: {
    cloudflare: ["Cloudflare → SSL/TLS → Edge Certificates: turn on \"Automatic HTTPS Rewrites\"."],
    wordpress: ["Install \"Better Search Replace\" and replace http://yourdomain with https://yourdomain in all tables (tick \"dry run\" first)."],
    any: ["Change every http:// address in your page to https://."],
  },
  robots_blocks_all: {
    wordpress: ["Settings → Reading: untick \"Discourage search engines from indexing this site\".", "Then check robots.txt no longer says \"Disallow: /\"."],
    shopify: ["Online Store → Preferences: remove the password page if the store is ready to open."],
    any: ["Edit robots.txt in your website folder and remove the line \"Disallow: /\" under \"User-agent: *\"."],
  },
  robots_missing: { wordpress: ["Yoast or Rank Math create robots.txt for you (Tools → File editor)."], royalman: ["Press \"Repair automatically\" to create one."], any: ["Create a file robots.txt in your website folder with:\nUser-agent: *\nAllow: /\nSitemap: https://yourdomain/sitemap.xml"] },
  sitemap_missing: { wordpress: ["Install Yoast SEO or Rank Math — they create /sitemap_index.xml by themselves. Add it in Google Search Console → Sitemaps."], royalman: ["Press \"Repair automatically\" to create one."], any: ["Create a sitemap (xml-sitemaps.com makes one for free), upload it as sitemap.xml and add it in Google Search Console."] },
  seo_title_missing: { wordpress: ["Yoast/Rank Math → the home page → SEO title: your business name and what you do."], shopify: ["Online Store → Preferences → Homepage title."], wix: ["Marketing & SEO → SEO settings → Home page."], any: ["Add <title>Your business — what you do, where</title> in the page's <head>."] },
  seo_description_missing: { wordpress: ["Yoast/Rank Math → the home page → Meta description (about 150 characters)."], shopify: ["Online Store → Preferences → Homepage meta description."], wix: ["Marketing & SEO → SEO settings → Home page → description."], any: ["Add <meta name=\"description\" content=\"…\"> with about 150 characters about your business."] },
  mobile_viewport_missing: { wordpress: ["Switch to a modern responsive theme; old themes miss this setting."], any: ["Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"> in the page's <head>."] },
  domain_expiring: { royalman: ["Account → Domains → Renew."], any: ["Renew the domain where you bought it, and turn on auto-renew."] },
  dns_missing: { cloudflare: ["Cloudflare → DNS: add an A record for the domain pointing to your server's address."], any: ["At your domain registrar, check the nameservers and add an A record pointing to your hosting server, and that the domain hasn't expired."] },
  server_errors: { royalman: ["Account → Hosting → Logs → Website errors / PHP errors shows the failing page.", "If it started after a deploy, roll back to the previous version (Deploys)."], wordpress: ["Deactivate the plugin added or updated last (rename its folder in wp-content/plugins if you can't log in)."], any: ["Check the error log (cPanel → Errors) for the failing file and line."] },
  php_errors: { royalman: ["Account → Hosting → Logs → PHP errors shows the file and line."], any: ["Check the error log (cPanel → Errors) for the file and line."] },
  disk_full: { royalman: ["Delete old backups and files you don't need over SFTP, or move up to a bigger plan."], any: ["Delete old backups, logs and unused files (cPanel → Disk Usage shows what's big)."] },
};

const LABEL = { wordpress: "WordPress", shopify: "Shopify", wix: "Wix", cloudflare: "Cloudflare", royalman: "Royalman Cloud hosting", any: "Any website (cPanel or your host)" };

/** The steps for one issue on this website: up to two guides, the most specific first. */
export function guidesFor(code, { cms = null, cloudflare = false, hosted = false } = {}) {
  const g = G[code];
  if (!g) return [];
  const order = [hosted && "royalman", cms, cloudflare && "cloudflare", "any"].filter(Boolean);
  const out = [];
  for (const k of order) if (g[k] && !out.some((o) => o.key === k)) out.push({ key: k, for: LABEL[k] ?? k, steps: g[k] });
  // A website builder's own guide replaces the generic one.
  return (out.length > 1 && out[out.length - 1].key === "any" && out.some((o) => o.key !== "any" && o.key !== "cloudflare") ? out.slice(0, -1) : out).slice(0, 2);
}
export const GUIDE_CODES = Object.keys(G);
