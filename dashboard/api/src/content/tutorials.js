// The team's step-by-step tutorials, one or more per service, shown on the blog under "Tutorials" (lib/tutorials.js).
// Written from the real screens: button and menu names must match the website. Prices must be on the price list
// (the SEO engine flags any that aren't). Markdown: ## / ### headings, paragraphs, "- " and "1. " lists, **bold**,
// [links](/our-page). The order here is the order on the blog; `service` groups them.
export const TUTORIALS = [
  {
    service: "Getting started",
    slug: "how-to-create-your-royalman-cloud-account",
    keyword: "royalman cloud sign up",
    title: "How to create your Royalman Cloud account and keep it safe",
    description: "Sign up in two minutes, confirm your email, add your registrant details, turn on 2-step sign-in and get alerts on WhatsApp or Telegram.",
    page: "/register",
    body: `
## Quick answer
Open [royalmancloud.com/register](/register), enter your full name, email, phone and a password of at least 10 characters, and press **Create account**. Confirm your email from the message we send. Then, in **My account → Settings**, turn on **Two-step sign-in** to keep your account safe.

## What you need
- An email address you check (we send receipts, renewals and alerts there).
- Your phone number (optional, but it helps us recover your account and is used as a domain contact).
- A phone with an authenticator app, such as Google Authenticator or Authy, for 2-step sign-in.

## Step 1: Create your account
1. Open [Create your account](/register).
2. Enter your **Full name**, **Email**, phone and a **Password** of at least 10 characters.
3. Tick that you agree to the terms of service, acceptable use policy and privacy policy.
4. Press **Create account**.

Already have an account? Press **Sign in** instead.

## Step 2: Confirm your email
Open the email we send and press the link. Until you do, checkout and some tools (payment links, bookings, the shop assistant) stay closed. No email? Check your spam folder.

## Step 3: Add your registrant details (for domains)
In **My account → Settings → Registrant contacts**, add the name, email, phone and address of the person or company who will own your domains. You need one before you register a domain, and NiRA requires accurate details for .ng domains.

## Step 4: Turn on 2-step sign-in
1. Open **My account → Settings** and find **Two-step sign-in**.
2. Press **Turn on** and scan the code with your authenticator app.
3. Type the 6-digit code from the app and press **Confirm**.

From now on, you are asked for a code from the app each time you sign in. Even someone who learns your password can't get in without your phone.

## Step 5 (optional): Alerts on WhatsApp or Telegram
In **My account → Settings**, press **Link WhatsApp** or **Link Telegram** and follow the steps on the screen. You then get instant alerts (website down, renewals, money received) and can check your account by sending **STATUS**.

## Change your password or emails
- **Change password:** enter your current and new password. Every other device is signed out.
- **Emails from us:** choose whether you want news and offers. Emails about your own orders, payments, domains and services are always sent.

## What next?
- [Register a domain](/blog/how-to-register-a-ng-domain-name-in-nigeria)
- [Make a free business website](/blog/how-to-make-a-free-business-website)
- [Check your website for free](/blog/how-to-check-your-website-with-the-free-website-report)
`,
    faq: [
      { q: "Is it free to create a Royalman Cloud account?", a: "Yes. You only pay for what you order, such as a domain, hosting or a service." },
      { q: "I didn't get the confirmation email. What do I do?", a: "Check your spam or promotions folder. If it isn't there, contact support and we will help." },
      { q: "What is 2-step sign-in?", a: "After your password, you type a 6-digit code from an authenticator app on your phone. Someone who learns your password still can't get in." },
    ],
  },
  {
    service: "Domain names",
    slug: "how-to-register-a-ng-domain-name-in-nigeria",
    keyword: "how to register a .ng domain name",
    title: "How to register a .ng or .com.ng domain in Nigeria (step by step)",
    description: "Register a .ng or .com.ng domain in about 10 minutes: search, add your details, pay in naira. Prices, NiRA rules and what happens after you pay.",
    page: "/domains",
    body: `
## Quick answer
Go to [royalmancloud.com/domains](/domains), type the name you want, press **Add to cart**, sign in, fill in your registrant details and pay with Korapay (card, bank transfer or USSD). A .ng or .com.ng domain costs **₦16,000** for the first year. It is usually active within minutes.

## Before you start
- **Choose the name.** Short, easy to spell, and the same as your business name if you can. Avoid hyphens.
- **Choose the ending.** **.com.ng** is the classic choice for Nigerian businesses. **.ng** is shorter. Both are run by NiRA (the Nigeria Internet Registration Association) and both cost ₦16,000 for the first year with us. Not sure? Read [.com vs .com.ng: which suits your business](/blog/com-vs-comng-which-domain-suits-a-nigerian-business).
- **Have your details ready:** your full name (or your business name), email, phone number and address. NiRA requires these to be accurate.

## Step 1: Search for your name
1. Open [royalmancloud.com/domains](/domains).
2. Type the name you want, for example *adashop.com.ng*, and search.
3. We check with the registrar live. You see **Available** with the price for the first year and the renewal price, or a message that it is taken.
4. If your first choice is taken, try another ending (.ng, .com.ng, .com) or a small change such as adding your city.

## Step 2: Add it to your cart
Press **Add to cart**. In the cart, choose how many years (1 to 10); paying for more years now means fewer renewals to remember.

## Step 3: Sign in or create an account
In the cart, sign in, or press **Create account** and fill in your name, email and a password. We send you an email: **confirm your email address first**, because checkout stays closed until you do.

## Step 4: Fill in your registrant details
The registrant is the legal owner of the domain, so use your real details (or your company's):
- **Registrant name**
- **Email** and **Phone**
- **Company** (optional)
- **Street address**, **City**, **State** and **Postal code** (optional)

NiRA may suspend a .ng domain registered with false details, so take a minute to get them right.

## Step 5: Pay in naira
Press **Place order & pay with Korapay** and pay by card, bank transfer or USSD. If you have money in your Royalman wallet, you can pay the invoice with **Pay from wallet** instead. We mark the order paid as soon as Korapay confirms the payment to us, usually within seconds.

## Step 6: Wait for "Active"
Open **My account → Domains**. Your new domain shows **Registration pending** until the registrar confirms it, usually within minutes, then **Active**. If anything goes wrong at the registrar, the page tells you, our team is notified and your refund is requested.

## What to do next
- **Point it to your website:** follow [how to point your domain to your website](/blog/how-to-point-your-domain-to-your-website).
- **Get a website:** build one yourself with the [website builder](/website-builder), or let us build it with the [done-for-you services](/services).
- **Get business email** such as info@yourbusiness.com.ng: see [our services](/services).

## Renewal
A .ng domain renews at **₦24,500 a year** and a .com.ng domain at **₦25,000 a year**. We email you 30, 14, 7 and 1 day before it expires, with a link to pay. We never charge your card by ourselves. All prices are on the [domain price list](/domains/pricing).
`,
    faq: [
      { q: "How much does a .ng domain cost in Nigeria?", a: "With Royalman Cloud, a .ng or .com.ng domain costs ₦16,000 for the first year. After that, .ng renews at ₦24,500 a year and .com.ng at ₦25,000 a year." },
      { q: "How long does it take to register a .ng domain?", a: "The steps take about 10 minutes. After you pay, the domain is usually active within minutes; it shows \"Registration pending\" in My account → Domains until the registrar confirms it." },
      { q: "What documents do I need?", a: "No documents are uploaded when you register. You give the registrant's name, email, phone and address, and they must be accurate: NiRA may suspend a .ng domain with false details." },
      { q: "Can I pay by bank transfer?", a: "Yes. Korapay lets you pay by card, bank transfer or USSD. You can also pay from your Royalman wallet." },
      { q: "Can I move my domain to another company later?", a: "Yes. In My account → Domains → your domain, unlock it and press \"Email me the transfer code\". The code is sent to your account email." },
    ],
  },
  {
    service: "Domain names",
    slug: "how-to-point-your-domain-to-your-website",
    keyword: "how to point domain to website",
    title: "How to point your domain to your website (nameservers)",
    description: "Connect your Royalman Cloud domain to your website by changing its nameservers. Plus how to lock your domain and move it in or out.",
    page: "/domains",
    body: `
## Quick answer
Open **My account → Domains**, choose your domain, enter the nameservers your website host gave you under **Nameservers** (at least two) and press **Save nameservers**. The change can take up to 24 hours to reach every network.

## What are nameservers?
Nameservers tell the internet where your domain's settings live: which computer shows your website and which one receives your email. Your website host (or email provider) gives you their nameservers, usually two to four addresses that look like *ns1.somehost.com*.

## Step by step
1. Sign in and open **My account → Domains**.
2. Choose the domain.
3. Under **Nameservers**, replace the old ones with the ones your host gave you. Put each one in its own box, at least two.
4. Press **Save nameservers**. You see "Nameservers updated at the registrar" when it is done.
5. Wait. Most people see the change within an hour, but it can take up to 24 hours.

## Hosting your website with us?
If your website is on [Royalman Cloud hosting](/hosting), open **My account → Hosting**, press **Add your domain** next to your website and follow the steps on that screen.

## Before you change nameservers: email
Changing nameservers moves your email settings too. If you already receive email on this domain (for example info@yourbusiness.com.ng), ask your new host to copy your email records (MX, SPF and DKIM) before you switch, or your email may stop for a while.

## Keep your domain safe: the transfer lock
In **My account → Domains → your domain → Transfer lock & transfer out**, keep the domain **locked**. A locked domain can't be moved to another company, even by someone who gets hold of your details. Unlock it only when you want to move it.

## Moving a domain to us
Unlock it at your current registrar and ask them for the transfer code. Then go to [Transfer a domain to us](/domains/transfer), enter the domain and the code, and pay. A transfer adds one year to the domain.

## Moving a domain away from us
Press **Unlock domain**, then **Email me the transfer code**. We send the code to your account's email address; give it to your new registrar.
`,
    faq: [
      { q: "How long do nameserver changes take?", a: "Usually less than an hour, but up to 24 hours for every network in the world to see the change." },
      { q: "Will changing nameservers stop my email?", a: "It can, if your email records are not copied to the new nameservers first. Ask your new host to add your MX, SPF and DKIM records before you switch." },
      { q: "Where do I get the transfer code for my domain?", a: "In My account → Domains → your domain, unlock it and press \"Email me the transfer code\". It goes to your account's email address." },
    ],
  },
  {
    service: "Websites & hosting",
    slug: "how-to-make-a-free-business-website",
    keyword: "free business website nigeria",
    title: "How to make a free business website in 10 minutes (no code)",
    description: "Build your business website yourself with the Royalman Cloud website builder: pick a design, add photos, prices and WhatsApp, publish. Free to start.",
    page: "/website-builder",
    body: `
## Quick answer
Open **My account → My website**, type your business name, pick a design and press **Create my website**. Add your photos, products and WhatsApp number in the editor, then press **Publish now**. Your website is live at a free address such as *yourname.royalmancloud.com*, and it works on every phone.

## What you need
- Your business name and a short description of what you do.
- A few good photos (products, your shop, your team).
- Your prices, WhatsApp number, address and opening hours.

## Step 1: Create your website
1. Sign in (or create an account) and open **My account → My website**.
2. Under **Make your free website**, type your **Business name**.
3. Choose your free address. You see "✓ yourname.royalmancloud.com is free" when the name can be used.
4. **Pick a design**. You can change it later. Want to see them first? Press **See the designs**.
5. Press **Create my website**.

## Step 2: Fill it in
Press **Edit website** and add:
- your photos (up to 8 on the free plan),
- your products or services with prices (up to 20 on the free plan),
- your WhatsApp number, so visitors can message you in one tap,
- your address for the map, and your contact details for the contact form.

Your website shows **Draft: not public yet** until you publish it, so take your time.

## Step 3: Publish
When you are happy, press **Publish now**. Press **View live site** to see it as your customers will. Each time you change something later, open the editor and press **Publish** again: until you do, the page shows "You have changes that aren't live yet".

## Free or Website Pro?
- **Free:** all 3 designs, WhatsApp, map and contact form, 8 photos and 20 products or services, with a small "Made with Royalman Cloud" link.
- **Website Pro (₦2,500 a month or ₦25,000 a year):** everything in Free, up to 4 extra pages, 24 photos, 60 items each with its own photo, no badge, and **your own domain** such as www.yourbusiness.com.ng.

## Use your own domain (Website Pro)
1. In **My website**, under **Your own domain**, type the www. version of your domain (for example *www.yourbusiness.com.ng*) and press **Connect domain**.
2. At the company where you bought the domain (DNS settings), add the one record shown on the screen (Name / Host and Value / Points to).
3. It usually works within 15 minutes, sometimes a few hours. We check by ourselves and email you when it is live.

Domain bought from us? Press **Ask us** on that screen and we add the record for you. No domain yet? [Register one](/blog/how-to-register-a-ng-domain-name-in-nigeria).

## How many visitors?
**My website** shows your visitors for the last 7 and 30 days.

## Rather have us build it?
Our team can design it for you, with your own .com.ng domain and business email: a **one-page business website** is ₦35,000. See [done-for-you websites](/services).
`,
    faq: [
      { q: "Is the website builder really free?", a: "Yes. The free plan includes all 3 designs, WhatsApp, a map and a contact form, 8 photos and 20 products or services, at a free address like yourname.royalmancloud.com." },
      { q: "Can I use my own .com.ng domain?", a: "Yes, with Website Pro (₦2,500 a month or ₦25,000 a year). Connect it in My account → My website and add one DNS record; if you bought the domain from us, we add the record for you." },
      { q: "Does my website work on phones?", a: "Yes. Every design is made for phones first and works on every screen size." },
    ],
  },
  {
    service: "Websites & hosting",
    slug: "how-to-host-a-website-or-wordpress-on-royalman-cloud",
    keyword: "web hosting nigeria wordpress",
    title: "How to host your website or WordPress on Royalman Cloud",
    description: "Choose a hosting plan, install WordPress in one click or upload your files, connect your domain with one DNS record. Free SSL and backups included.",
    page: "/hosting",
    body: `
## Quick answer
Choose a plan on [royalmancloud.com/hosting](/hosting) and pay. Your hosting is ready in about a minute in **My account → Hosting**, with a free temporary address. Press **Install WordPress** (or upload your own files by SFTP), then press **Add your domain** and add the one DNS record shown.

## Choose a plan
- **Starter: ₦2,500 a month or ₦25,000 a year.** 1 website, 10 GB, weekly backups.
- **Business: ₦6,000 a month or ₦60,000 a year.** Up to 5 websites, 30 GB, daily backups.
- **Professional: ₦12,000 a month or ₦120,000 a year.** Up to 15 websites, 80 GB, daily backups kept 14 days, uptime monitoring.

Every plan has free HTTPS (SSL), each website in its own container, and a free global CDN. If your websites are down longer than we promise in a month, part of your hosting price goes back into your wallet by itself.

## Step 1: Order your hosting
1. Open [the hosting page](/hosting), choose a plan and monthly or yearly, and press **Add to cart**.
2. Pay with Korapay or from your wallet.
3. Open **My account → Hosting**. You see "We're setting up your hosting", usually for about a minute; we email you when it is ready.

## Step 2a: Install WordPress in one click
1. In **My account → Hosting**, press **Install WordPress**.
2. Enter the **Website name** (for example *Ada's Kitchen*) and an **Admin username**.
3. WordPress is installed in about a minute. **Copy the password shown straight away**: we don't show it again.
4. Press **Open WordPress admin** to log in and start building.

The WordPress login page is protected: repeated wrong attempts are slowed down by themselves.

## Step 2b: Or upload your own website (SFTP)
1. Under **Upload your website (SFTP)**, press **Set SFTP password** and copy it.
2. Open FileZilla (or any SFTP app) and connect with the host, username and password shown, using the SFTP protocol.
3. Put your files in **sites/your-domain/public_html**.

Need a database for your website? Under **Databases (MySQL / MariaDB)**, enter a **Database name** and press **Create database**.

Building with React, Next.js, Node.js or Python? Read [how to deploy your website from GitHub](/blog/how-to-deploy-your-website-from-github).

## Step 3: Connect your domain
1. Under **Your websites**, type your domain (the www. version, such as *www.yourbusiness.com.ng*) and press **Add your domain**.
2. At the company where you bought the domain (DNS settings), add the one record shown: **Type CNAME**, **Name / Host** and **Points to**.
3. The website shows **Waiting for your DNS record** until the record is found, then **Live**. Press **Check now** to check again. Free HTTPS is added by itself.

Domain bought from us? Open **My account → Support** and we help you add the record. No domain yet? [Register one](/blog/how-to-register-a-ng-domain-name-in-nigeria).

## Useful tools in your hosting panel
- **Back up now**, and restore files, databases or both from any backup.
- **Global CDN**: one switch serves your website from servers near your visitors. **Clear cache** after big changes.
- **Mobile data**: **Test on 3G** to see how heavy your home page is, and **Shrink images** to make it lighter.
- **Website errors**: see what your website is doing when a page shows an error.

## Renewing
The panel shows **Paid until** with the days left. Press **Renew** to pay for another month or year. If hosting isn't renewed, your websites are paused but your files and databases are kept safe; renewing brings everything back at once.
`,
    faq: [
      { q: "How much is web hosting in Nigeria with Royalman Cloud?", a: "Starter is ₦2,500 a month or ₦25,000 a year for one website. Business is ₦6,000 a month for up to 5 websites, and Professional ₦12,000 a month for up to 15." },
      { q: "Can I install WordPress?", a: "Yes. In My account → Hosting, press Install WordPress, enter a website name and admin username, and it is ready in about a minute." },
      { q: "Is SSL free?", a: "Yes. Free HTTPS is included on your temporary address and on your own domain, on every plan." },
      { q: "What happens if my hosting expires?", a: "Your websites are paused, but your files and databases are kept. Renew and everything comes back at once." },
    ],
  },
  {
    service: "Websites & hosting",
    slug: "how-to-deploy-your-website-from-github",
    keyword: "deploy from github nigeria hosting",
    title: "How to deploy your website or app from GitHub",
    description: "Connect a GitHub repository to your Royalman Cloud hosting: we build React, Vue, Next.js, Node.js and Python apps, and every push goes live by itself.",
    page: "/hosting/github",
    body: `
## Quick answer
In **My account → Hosting**, press **Deploy from GitHub** next to your website, enter your repository (for example *ada/my-shop*) and branch, and press **Connect and deploy**. We build it and put it live, usually in 1 to 5 minutes. After that, every push to that branch goes live within about 3 minutes.

## What you need
- A [Royalman Cloud hosting plan](/hosting) (see [how to host your website](/blog/how-to-host-a-website-or-wordpress-on-royalman-cloud)).
- Your code on GitHub. Push your source code, not a built folder: we build it on our servers.

## What we can run
- **Served as files:** plain HTML and PHP, React, Vue, Vite, Astro, Angular and other built sites.
- **Run as an app:** Next.js, Nuxt, SvelteKit, Express, NestJS, Flask, FastAPI and Django.

## Step 1: Connect your repository
1. Open **My account → Hosting**. Under **Your websites**, press **Deploy from GitHub** next to the website.
2. Enter the repository as *name/project* or its link, for example *https://github.com/ada/my-shop*, and the branch (usually *main*).
3. If the repository is private, tick **It's a private repository** and paste a GitHub token (Step 2).
4. Press **Connect and deploy**. We work out what your project needs, build it and put it live.

Most projects need nothing more. If yours is unusual, open **Build settings** and enter the install, build or start command, or the folder your build makes (for example *dist*). **Detect from my project** fills them in for you.

## Step 2: Private repository? Make a read-only token
1. On GitHub, open **Settings → Developer settings → Fine-grained tokens → Generate new token**.
2. Under **Repository access**, choose **Only select repositories** and pick just this repository.
3. Under **Repository permissions**, set **Contents: Read-only**. Nothing else is needed.
4. Generate it, copy the token and paste it into the form.

We keep the token encrypted and only use it to read your code. When it expires, paste a new one.

## Step 3: Secret keys (environment variables)
Passwords and API keys your build or app needs (such as *DATABASE_URL* or *VITE_API_URL*) go under the GitHub box: add a name and value. They are stored encrypted and never shown again. A change applies from the next deploy, so press **Deploy now** after saving.

## Apps: Node.js and Python
- Your app must listen on the port in the **PORT** environment variable. We set it; Next.js and Nuxt use it by themselves. In Express: *app.listen(process.env.PORT)*.
- If a new version doesn't start, the one before keeps running and the deploy log shows the app's error.
- Files your app writes are replaced on each deploy. Keep data in a [database](/developers).

## Pushes, rollback and preview links
- **Every push** to your branch goes live within about 3 minutes. **Make it instant (optional)**: copy the link shown and add it as a webhook in GitHub.
- **Rollback:** the newest 3 versions are kept. Press **Roll back to this** on an earlier one to put it back in seconds.
- **Preview links:** every other branch gets its own address, so you can try changes before they go live.
- **Logs:** see each install and build, and your app's own output, under Logs.

Full reference: [deploying from GitHub](/hosting/github).
`,
    faq: [
      { q: "Can I host a Next.js or Node.js app?", a: "Yes. Next.js, Nuxt, SvelteKit, Express and NestJS run as apps, as do Flask, FastAPI and Django. Your app listens on the PORT we set." },
      { q: "Do I need to upload a built folder?", a: "No. Push your source code; we install, build and put it live on our servers." },
      { q: "How do I undo a bad deploy?", a: "The newest 3 versions are kept. Press \"Roll back to this\" on an earlier version and it is live again in seconds." },
    ],
  },
  {
    service: "Websites & hosting",
    slug: "how-to-get-an-ssl-certificate-for-your-website",
    keyword: "buy ssl certificate nigeria",
    title: "How to get an SSL certificate (the padlock) for your website",
    description: "Free SSL comes with our hosting. For websites hosted elsewhere, or when a bank wants a verified company, buy DV, wildcard, OV or EV in naira.",
    page: "/ssl",
    body: `
## Quick answer
If your website is hosted with Royalman Cloud, you already have SSL: a free certificate is issued and renewed for you, with nothing to buy. For a website, server or app hosted elsewhere, open [SSL certificates](/ssl), choose a certificate, enter your domain and pay in naira. You then prove you own the domain (by email, a DNS record or a file) and download your certificate from **My account → SSL certificates**.

## Which certificate do I need?
- **Hosted with us?** You have free SSL already. Buy OV or EV only if a bank, payment partner or tender asks for a verified company name.
- **Standard SSL (DV), ₦15,000 a year:** any website or app that just needs the padlock. The domain is checked automatically.
- **Wildcard SSL (DV), ₦115,000 a year:** one certificate for all your subdomains (shop., app., api.).
- **Business SSL (OV), ₦75,000 a year:** shows your registered company name in the certificate. Needs your CAC number and address.
- **Extended Validation SSL (EV), ₦180,000 a year:** the strictest check, for banks, fintechs and payment pages. Takes a few days and a short verification call.

## Step 1: Order it
1. Open [SSL certificates](/ssl) and press **Choose** on the certificate you need.
2. Enter your domain and your business details (for OV and EV, as on your CAC documents).
3. Pay with Korapay by card, bank transfer or USSD.

## Step 2: Prove you own the domain
Open **My account → SSL certificates**. The certificate authority needs proof that the domain is yours. Choose one way:
- **By email:** they send a link to an address at your domain (such as admin@yourdomain.com). Press **Show the addresses I can use**, pick one, then click the link in the email. Look in spam too.
- **By DNS record:** we show you one record to add where your domain's DNS is managed. Best if you can't receive email at the domain. It can take a few hours to be seen.
- **By a file on your website:** we give you a small file to put on your website at a set address.

If the domain's website is hosted with us, we prove it for you and it is usually issued within an hour.

## Step 3: Download and install it
When it is issued, the same page offers the **Certificate (.crt)**, the **CA bundle**, the **Private key** and **All in one (.pem)**. Install them on your server or hosting panel. Keep the private key secret. Need help installing it? Open a ticket in **My account → Support** and we'll help.

## Renewing
Certificates last a year. Renew from **My account → Services** before it ends, then install the new one the same way.
`,
    faq: [
      { q: "Do I need to buy SSL if my website is hosted with Royalman Cloud?", a: "No. Every website we host gets a free certificate that is issued and renewed automatically. Buy OV or EV only if a bank or partner asks for a verified company name." },
      { q: "What is the difference between DV, OV and EV?", a: "DV proves you control the domain. OV also checks your registered business and shows its name in the certificate. EV is the strictest business check, used by banks and payment pages." },
      { q: "How long does a certificate take?", a: "DV is usually issued within a working day of proving the domain, often within an hour. OV and EV take a few working days because the business is checked." },
    ],
  },
  {
    service: "Website checks",
    slug: "how-to-check-your-website-with-the-free-website-report",
    keyword: "free website checker nigeria",
    title: "How to check your website for free with the Website Report",
    description: "One free check for Google, AI answers, security, speed, data protection and accessibility. How to run it, read the score and fix what it finds.",
    page: "/website-report",
    body: `
## Quick answer
Go to [royalmancloud.com/website-report](/website-report), type your website address and press **Check my website free**. In one to two minutes you get one score out of 100, a score for each of six areas and what to fix first. It is free, needs no sign-up and only looks at your website: nothing on it is changed.

## What it checks
- **Google, links & mobile (SEO):** title, description, headings, structured data, sitemap and phones, plus up to 30 of your pages one by one (broken links, pages hidden from Google, duplicate titles, thin pages), your pictures and how your links look when shared on WhatsApp or Facebook, and, for a shop or office, your local details (address, phone, map and WhatsApp).
- **AI answers (GEO & AEO):** whether ChatGPT, Gemini, Claude and Perplexity can read your website (we knock on the door as each of their robots, so a firewall that turns them away shows up), and whether your pages are ready to be quoted (questions and answers, author, social links).
- **Data protection (NDPA):** privacy policy, cookie consent and trackers, as the NDPC describes.
- **Security:** the padlock (SSL), security settings and files that should not be public.
- **Speed:** how fast your home page starts to arrive and loads on a phone.
- **Accessibility:** picture descriptions, form labels, zoom and headings, so blind and disabled visitors can use it.

## Step by step
1. Open [the Website Report](/website-report).
2. Type your address, for example *adashop.com.ng*. No need for https:// or www.
3. Press **Check my website free** and wait one to two minutes while each area is checked.
4. Read your report: the overall score, the number of critical, important and minor problems, and **What to fix first**.

## Reading the score
- **90 to 100:** excellent. Keep it there.
- **70 to 89:** good, with a few things to fix.
- **Below 70:** customers and Google are likely being turned away. Fix the critical problems first.

Each report says when it was checked. A report on the same website within 30 minutes shows the same result, and one connection can run 4 checks an hour.

## Fixing the problems
Each area has a **Fix it for me** button with the price of the fix, for example **SEO setup ₦20,000**, **Speed Booster ₦20,000**, **WebGuard ₦25,000**, **NDPA data protection kit ₦25,000** and **Accessibility fix ₦15,000**. The full list of problems in an area opens once its fix is ordered. Prefer to talk first? Leave your name and email on the report and we'll go through it with you, free.

## Go deeper
- **In-depth audit (₦5,000):** checks up to 30 pages of your website one by one, not just the home page.
- **Competitor report (₦5,000):** puts your website side by side with up to 3 competitors.

Both are ready in **My account → Website reports & backups** within the hour. After your website has been fixed, press **Check again now** on the audit: your first result stays as "before", so you see each problem marked **Fixed**, **Better**, **Still there** or **New**.

## Show off a good score
When your website scores 80 or more, the report offers a small **Website score** badge and one line to paste on your website (the footer is a good place). It always shows your latest score.

## Keep it healthy
[Website Care](/services) (₦15,000 a month) runs this check every week, backs up your website, warns you if the score drops or the website goes down, and our team fixes what comes up.
`,
    faq: [
      { q: "Is the Website Report really free?", a: "Yes. The check, the score and the problem counts are free, with no sign-up. You pay only if you order a fix or a deeper report." },
      { q: "Will the check change anything on my website?", a: "No. It only visits your website like a visitor and Google do. Nothing is changed or installed." },
      { q: "Why does my report show the same score after I fixed something?", a: "A report on the same website within 30 minutes shows the saved result, and each report says when it was checked. Check again after 30 minutes for a fresh result." },
    ],
  },
  {
    service: "Website checks",
    slug: "how-to-use-the-ai-website-doctor",
    keyword: "website maintenance service nigeria",
    title: "How to keep your website healthy with the AI Website Doctor",
    description: "The AI Website Doctor checks your website day and night, explains each problem in plain words and repairs what it safely can, with a restore point first.",
    page: "/website-doctor",
    body: `
## Quick answer
Open **My account → Website Doctor**. Websites hosted with Royalman Cloud are added by themselves and checked free. For a website hosted anywhere else, choose **Website Doctor Basic** (₦3,000 a month) or **Pro** (₦7,500 a month), press **Add website** and type its address. The Doctor checks it around the clock, emails you when something breaks and explains every problem in plain English.

## What it finds
- The website going down, and coming back.
- An SSL certificate about to expire.
- Broken links and missing images.
- Private files that anyone can download (for example backups or settings files).
- Slow pages, server errors and missing Google settings such as a sitemap.
- **Signs of a hack:** hidden spam links (gambling, pills, loans), spam words in your Google title, hidden code that runs itself, crypto-mining scripts, a "hacked by" page, a home page that suddenly lost its content, new outside scripts nobody added, phone visitors from Google being sent to another website, and Google's own list of dangerous websites.

Only problems a real check confirmed are shown. Each one says what it means for your visitors, the likely cause and what to do. A betting or pharmacy business is not flagged for its own words: only the strong signs of a hack are.

## Plans
- **Free with hosting:** every website hosted with us, checked every hour with a full scan daily, AI explanations and one-click repairs. It is restarted automatically if it stops.
- **Basic, ₦3,000 a month or ₦30,000 a year:** up to 3 websites hosted anywhere, checked every 30 minutes, 10 scans a day on demand, email and dashboard alerts.
- **Pro, ₦7,500 a month or ₦75,000 a year:** up to 20 websites, checked every 5 minutes, automatic repairs, WhatsApp alerts and 50 scans a day.

Yearly plans give you 2 months free. Plans are never charged automatically: you renew when you choose.

## Step 1: Add your website
1. Open **My account → Website Doctor**.
2. Hosted with us? It is already there. Otherwise, choose a plan, then press **Add website** and type the address, for example *mybusiness.com.ng*.
3. The first full scan takes about a minute. Press **Check now** any time for a fresh one.

## Step 2: Read a problem
Open a website to see its health score and its problems, most serious first. Press **Explain problem** for the AI's explanation from the evidence: **Likely cause**, **The fix** and **What to do**.

## Step 3: Repair it
On websites hosted with us, many problems have **Repair automatically**: restarting the website, adding security headers, blocking private files, creating a sitemap or robots.txt, and more. A restore point is taken first and the problem is checked again after. Bigger changes wait for you to press **Approve repair**, and you can **Roll back** from **Repair history**.

On websites hosted elsewhere, you get the checks, explanations and alerts; follow **What to do**, or ask us to fix it.

## Fix it yourself, step by step
Under each problem, open **How to fix it, step by step**. The Doctor recognises what your website runs on (WordPress, Shopify, Wix, Cloudflare in front, or hosting with us) and gives the steps for that, for example where to click in WordPress or Cloudflare.

If the Doctor finds **New outside scripts** that you or your developer added (a chat widget or an advert, say), press **These are mine** and it won't ask again.

## Ask the Doctor
Open a website's report and type a question in **Ask the Doctor**, for example *"Is my website safe?"*, *"Why is my website slow?"* or *"What should I fix first?"*. The answer comes from your website's latest scan, in plain words. If the scan doesn't show it, the Doctor says so instead of guessing. Ask the Doctor comes with the Basic and Pro plans.

## Weekly health email
Every Monday morning you get one email about last week, for each website: the health score and how it moved, uptime, problems found and fixed, and what is still open. To stop it for a website, untick **Weekly email** on its card.

## Prove you own a website hosted elsewhere
To unlock checks for private files, add the DNS TXT record (or the file) the page shows you, then press the check button. Your website shows **Verified ✓**.
`,
    faq: [
      { q: "Is the Website Doctor free?", a: "Yes for every website hosted with Royalman Cloud. Websites hosted elsewhere need Basic (₦3,000 a month) or Pro (₦7,500 a month)." },
      { q: "Will the Doctor change my website without asking?", a: "Only safe repairs on websites hosted with us run by themselves, always with a restore point first. Bigger changes wait for your approval, and every repair can be rolled back." },
      { q: "How is it different from the free Website Report?", a: "The Website Report is a one-time check of your home page. The Doctor watches your website all the time, alerts you when it breaks and can repair it." },
      { q: "Can the Website Doctor tell if my website was hacked?", a: "It looks for the common signs every day: hidden spam links, spam in your Google title, hidden or mining code, a \"hacked by\" page, phone visitors sent elsewhere and Google's danger list, and gives the clean-up steps for your platform." },
    ],
  },
  {
    service: "Website checks",
    slug: "how-to-monitor-your-website-uptime-for-free",
    keyword: "free website uptime monitor",
    title: "How to get an alert when your website goes down (free uptime monitoring)",
    description: "Add your website and we check it every 5 minutes, free. You get an email when it goes down and when it's back, with uptime and response times.",
    page: "/monitoring",
    body: `
## Quick answer
Sign in, open **My account → Monitoring**, type your website address and press **Monitor this site**. We check it every 5 minutes, day and night. If it stops answering twice in a row, you get an email with the reason, and another when it is back, saying how long it was down. Up to 5 websites are free.

## Step 1: Add your website
1. Open [website monitoring](/monitoring) and press **Start monitoring, free** (or sign in and open **My account → Monitoring**).
2. Type the address, for example *mybusiness.com.ng*, and an optional name such as *Shop website*.
3. Press **Monitor this site**. The first check runs within a minute.

It works for any website, hosted with us or anywhere else.

## Step 2: Read the results
Each website shows:
- whether it is up now,
- its **uptime** (the share of checks that worked),
- its **response time** over the last 24 hours,
- **Incidents**: each time it went down, why, and for how long.

We only alert after two failed checks in a row, so one slow moment doesn't wake you up for nothing.

## Step 3: Choose your alerts
Under **Alerts**, keep **Email me when a website goes down and when it's back** ticked. With Monitoring Pro you can also add a webhook to Slack, Discord or your own app, and press **Send a test** to try it.

## Free or Monitoring Pro?
- **Free:** up to 5 websites, checked every 5 minutes, email alerts and 7 days of history.
- **Monitoring Pro, ₦5,000 a month or ₦50,000 a year:** up to 50 websites, APIs or apps checked **every minute**, keyword checks, webhook alerts, 90 days of history and public status pages.

## Pro extras
- **Keyword check:** under a website's **Settings**, enter a word that must be on the page, such as *Add to cart*. The website counts as down if the word is missing, which catches error pages that still load.
- **Status page:** press **Create status page** to give your customers a page at royalmancloud.com/status/your-name showing whether your services are up and how reliable they have been. It shows names, never your addresses.

Want the problem fixed too, not just reported? The [AI Website Doctor](/blog/how-to-use-the-ai-website-doctor) explains and repairs problems.
`,
    faq: [
      { q: "Is website monitoring really free?", a: "Yes. Up to 5 websites per account, checked every 5 minutes, with email alerts and 7 days of history." },
      { q: "Why didn't I get an alert for a short outage?", a: "We alert after two failed checks in a row, so a single slow moment isn't reported. On the free plan that means about 10 minutes of downtime; Pro checks every minute." },
      { q: "Can I monitor an API, not just a website?", a: "Yes. Any address that answers on the web can be monitored. Monitoring Pro adds keyword checks and webhook alerts, useful for APIs." },
    ],
  },
  {
    service: "Website checks",
    slug: "how-to-get-a-monthly-website-security-report",
    keyword: "website security report",
    title: "How to get a free monthly security report for your website",
    description: "Every month we email you your website's uptime, outages, SSL certificate and security checks, free with uptime monitoring. How to get it and read it.",
    page: "/monitoring",
    body: `
## Quick answer
Add your website to [free uptime monitoring](/blog/how-to-monitor-your-website-uptime-for-free). On the 1st of every month you get one email covering last month for each website: its uptime, every outage, how many days the SSL certificate has left, and a security check with anything that needs fixing. It is free and on by default.

## Step 1: Add your website to Monitoring
Open **My account → Monitoring**, type your website address and press **Monitor this site**. The report covers every website you monitor (up to 5 in one email).

## Step 2: Keep the report switched on
Under **Alerts**, **Monthly security report** is ticked. Untick it and press **Save alerts** if you don't want it.

## What the report tells you
For each website:
- **Uptime:** the share of our checks that worked last month, from the checks we really made, with the number of outages and how long the website was down in all.
- **SSL certificate:** how many days it has left. Under 14 days, the report tells you to renew it now, because browsers block a website whose certificate has expired.
- **Security score out of 100**, with each thing to fix and what to do about it: for example the website also opening without HTTPS, login cookies that aren't protected, or signs of a break-in such as hidden spam links.
- Small settings worth tightening are counted, not listed, so the email stays short.

If a website couldn't be checked (for example it blocks automated checks), the report says so instead of guessing.

## Is it safe?
Yes. We only read what any visitor's browser can see. Nothing on your website is logged into, changed or tested with attacks.

## What next?
- Something to fix? The [AI Website Doctor](/blog/how-to-use-the-ai-website-doctor) explains problems in plain words and can repair them.
- Want SEO, AI answers, data protection and speed too? Run the [free Website Report](/blog/how-to-check-your-website-with-the-free-website-report).
`,
    faq: [
      { q: "Is the monthly security report free?", a: "Yes. It comes with free uptime monitoring, for up to 5 websites, on the 1st of every month." },
      { q: "Does the security check change my website?", a: "No. It only reads what any visitor can see. Nothing is logged into or changed." },
      { q: "How do I stop the monthly email?", a: "Open My account → Monitoring, untick Monthly security report under Alerts and press Save alerts." },
    ],
  },
  {
    service: "Website checks",
    slug: "how-to-see-all-your-websites-in-one-place",
    keyword: "website health dashboard",
    title: "How to see all your websites' health, uptime and reports in one place",
    description: "All my websites puts every website on your account on one page, with uptime, Website Doctor health and the latest score, and shows what needs a look first.",
    page: "/website-report",
    body: `
## Quick answer
Sign in and open **My account → All my websites**. Every website on your account is there, whether you host it with us, built it with the website builder, monitor it or have the AI Website Doctor look after it, each with its uptime, health and latest score. Websites that need a look come first.

## What each website shows
- **Uptime, 30 days**, and the number of outages, from Monitoring.
- **Doctor health** and how many problems are open, from the AI Website Doctor.
- **Website score** from your latest in-depth audit or free Website Report.
- **Response time:** how fast it answered our last check.

A website gets **Needs a look** when it is down, the Doctor found a problem, uptime fell under 99%, the score is under 60, or HTTPS isn't ready yet. The reason is written under its name.

## Step by step
1. Open **My account → All my websites**.
2. Start at the top: those are the websites that need attention.
3. Press a button under a website to go to the service with the details: **Monitoring**, **Website Doctor**, **Hosting** or **Website builder**, **Latest audit**, or **Website Report**.
4. No uptime yet? Press **Add uptime monitoring**. No score yet? Press **Run a free Website Report**.

## No websites showing?
The page only shows what other services know about. Build a [free website](/blog/how-to-make-a-free-business-website), [host one](/blog/how-to-host-a-website-or-wordpress-on-royalman-cloud), or add yours to [Monitoring](/blog/how-to-monitor-your-website-uptime-for-free) and it appears.
`,
    faq: [
      { q: "Does All my websites check my websites again?", a: "No. It brings together what Monitoring, the Website Doctor, hosting, the website builder and your reports already found. Nothing is checked or changed from this page." },
      { q: "Why does my website say Needs a look?", a: "It is down, the Website Doctor found a problem, uptime was under 99% in the last 30 days, its score is under 60, or HTTPS isn't ready. The reason is shown under its name." },
    ],
  },
  {
    service: "Website checks",
    slug: "how-to-get-your-business-recommended-by-chatgpt",
    keyword: "how to get my business on chatgpt",
    title: "How to get your business recommended by ChatGPT and Gemini (AI Visibility)",
    description: "Find out free whether AI assistants can read your website, then let AI Visibility check what they answer every week and fix what stops them naming you.",
    page: "/ai-visibility",
    body: `
## Quick answer
More customers now ask ChatGPT, Gemini or Perplexity "where can I buy…" instead of searching Google. First, get your free **AI answers score** in the [Website Report](/website-report). Then, with **AI Visibility** (from ₦10,000 a month), we ask AI assistants your customers' questions every week, show you whether they named you, and fix what stops them: automatically where we can, with your OK where it matters.

## Step 1: Get your free AI answers score
Run the [free Website Report](/website-report) on your website. The **AI answers** part shows whether AI tools are allowed to read your website, whether they can understand your business details, and whether your pages answer the questions customers ask.

## Step 2: Choose a plan
- **AI Visibility Starter, ₦10,000 a month:** 1 website, 10 customer questions checked every week, your AI answers score and automatic fixes.
- **AI Visibility Business, ₦25,000 a month:** 30 questions, questions-and-answers written for your website, and a monthly report by email.

Customers on Monthly SEO get Starter included. Order in **My account → AI Visibility** and type your website address. Your website appears there within 10 minutes and the first check starts by itself.

You see the result for each AI assistant we check with (Google Gemini, and ChatGPT, Claude and Perplexity where they are connected), and your **share of voice**: how often you are named compared with the businesses recommended instead.

## Step 3: Add your customers' questions
Write them the way a customer would ask, including your area, for example:
- "Best place for braids in Ikeja?"
- "Where can I buy solar panels in Abuja?"

Press **Add** after each. Every week you see, for each question, whether you were **Named in** the answer, whether your **Website** was **quoted**, and who was recommended instead.

## Step 3b: Track your Google positions
Under **Google rankings**, add the searches you want to be found for, for example *"braids Ikeja"* (5 on Starter, 20 with Monthly SEO, 30 on Business). Every week we look up where your website appears in Google Nigeria's top 30 and show the position, the change since last week and who is above you.

## Step 4: Check your business details
Under **Your business details**, press **Edit details** and fill in what you do, your area, opening hours and social media links. These are the only facts we use in the fixes: we never make up anything about your business.

## Step 5: Apply the fixes
Under **Fixes**, you see what we prepared:
- an **llms.txt** summary of your business for AI tools,
- your business details in the format AI reads (schema),
- letting AI search tools read your website,
- if a firewall (often Cloudflare's bot protection) turns AI robots away, the exact steps to let them in,
- questions and answers for your website, written from your details.

On Royalman websites and hosting, and on WordPress with our plugin, approved fixes go on by themselves. Anywhere else, press **Copy** and paste the code, or ask us to do it. Check every written answer is true before you approve it.

## Be realistic
AI answers change from day to day, and nobody can promise a place in them. What we can do is make sure nothing on your website stands in the way, and show you honestly, every week, what the AI assistants say.
`,
    faq: [
      { q: "What are GEO and AEO?", a: "GEO (Generative Engine Optimization) helps AI assistants find, trust and recommend your business. AEO (Answer Engine Optimization) shapes your pages so their answers are the ones quoted. Both work together with SEO." },
      { q: "How much does AI Visibility cost?", a: "Starter is ₦10,000 a month and Business is ₦25,000 a month. Starter is included with Monthly SEO." },
      { q: "Can you guarantee ChatGPT will recommend my business?", a: "No one can. We check every week what AI assistants answer and remove what stops them from recommending you." },
    ],
  },
  {
    service: "Website checks",
    slug: "how-to-make-your-website-ndpa-compliant",
    keyword: "ndpa compliance for small business",
    title: "How to make your business NDPA compliant: privacy policy, cookie banner, NDPC",
    description: "Check free if you must register with the NDPC, then get an NDPA privacy policy, a cookie banner with Accept and Reject, a breach plan and deadline reminders.",
    page: "/ndpa",
    body: `
## Quick answer
The Nigeria Data Protection Act 2023 applies to every business that keeps customers' names, phone numbers or emails. Use the free check on our [NDPA page](/ndpa) to see whether you must register with the NDPC. Then get the **NDPA kit** (₦25,000, once): answer a few questions in about 5 minutes and we write your privacy policy, give you a cookie banner, work out your NDPC tier and remind you before every deadline.

## What every business must do
- Have a privacy policy that says what you collect, why, who you share it with and how long you keep it.
- Ask before using cookies that aren't strictly needed, with clear Accept and Reject choices.
- Keep personal data safe, and report a serious breach to the NDPC within 72 hours.
- Answer people who ask to see or delete their data.

Registering with the NDPC is only for organisations "of major importance": those handling the data of over 200 people in 6 months, and some sectors whatever their size, such as banks, fintechs, schools and hospitals.

## Step 1: Free checks
1. On the [NDPA page](/ndpa), answer the short calculator to see your likely tier.
2. Run the free [Website Report](/website-report). Its **Data protection** score shows whether you have a privacy policy, whether trackers start before visitors agree, and whether your cookie notice has a Reject button.

## Step 2: Get the kit and answer the questions
1. Open **My account → NDPA kit** and press **Get the NDPA kit**. After payment your kit appears straight away.
2. Under **Tell us about your business**, fill in your business name, website, address, the person in charge of data protection, what personal data you collect, what you use it for, and which tools you share it with.
3. Press **Write my documents**.

## Step 3: Put it on your website
1. **Privacy policy:** press **Copy link** and link it in the footer of every page. We host it and keep it up to date with your answers.
2. **Cookie banner:** press **Copy banner code** and paste the line just before the closing body tag on every page (in WordPress, use a header and footer plugin). It shows Accept and Reject in the middle of the screen, as the NDPC asks, plus a **Cookie settings** button.
3. **Trackers:** so Google Analytics or a Meta Pixel waits for Accept, change each tracker's script tag as the page shows. Ask us in Support if you'd like us to do it.

If your website uses no tracking or advertising cookies, the kit tells you that you don't need a banner.

## Step 4: Keep up with deadlines
Your NDPC tier, its registration and audit-return fees and every due date are added to your [business reminders](/blog/how-to-set-business-reminders-cac-annual-returns). You also get staff documents: steps for data requests, a breach plan, your record of processing activities and a privacy checklist. Change your answers any time and the documents update.

## Good to know
The kit is a starter kit, not legal advice. Royalman Cloud is not a licensed Data Protection Compliance Organisation (DPCO). If your tier must file a compliance audit return, it goes through a licensed DPCO.
`,
    faq: [
      { q: "Does the NDPA apply to my small business?", a: "Yes, if you keep personal data such as customers' names, phone numbers or emails. Every business needs a privacy policy and cookie consent; only organisations of major importance must register with the NDPC." },
      { q: "How much is the NDPA kit?", a: "₦25,000, paid once. You can change your answers any time and the documents update." },
      { q: "Is the NDPA kit legal advice?", a: "No. It is a starter kit written from your answers. Royalman Cloud is not a licensed DPCO; audit returns are filed through a licensed DPCO." },
    ],
  },
  {
    service: "Shop assistant & chatbot",
    slug: "how-to-add-an-ai-chatbot-to-your-website",
    keyword: "ai chatbot for website nigeria",
    title: "How to add an AI chatbot to your website (free to start)",
    description: "Put an AI chat bubble on your website that answers customers, shows your products and takes payment. One line to paste; free to start.",
    page: "/shop-assistant",
    body: `
## Quick answer
Open **My account → Shop assistant**, add your products and business details, then copy the line under **Put it on your website** and paste it into your website just before the closing </body> tag. A chat bubble appears on every page, answering visitors day and night.

## What the chatbot does
- Answers questions about your products, prices, delivery areas, opening hours and returns, using the details you give it.
- Shows your products and takes orders. Payment opens Korapay in a new tab, so the money comes to your Royalman wallet.
- Speaks for your business only. It reads nothing on your website and changes nothing there.

## Step 1: Set up your shop assistant
1. Sign in and open **My account → Shop assistant**. (Confirm your email first if asked.)
2. Under **Products and prices**, add each product or service with its price.
3. In the details box, write what customers usually ask: where you are, delivery areas and cost, opening hours, how long orders take, returns.
4. Press **Create my shop page**. You also get your own shop page link to **Share on WhatsApp**.
5. Press **Preview the chat window** and ask it a few questions as a customer would.

## Step 2: Put it on your website
Under **Put it on your website**, copy the one line. It looks like this:

*<script src="https://royalmancloud.com/chat.js" data-shop="your-shop" async></script>*

Paste it just before </body> on your website:
- **WordPress:** use your theme's footer scripts setting, or a "header and footer" plugin, and paste it in the footer box.
- **Your own HTML website:** paste it before </body> on each page, or in the shared footer.
- **Website builders:** look for "custom code", "footer code" or "embed code".

## Step 3: Teach it your answers
The more it knows, the better it answers. In **My account → Shop assistant**:
- **Questions and answers:** press **+ Add a question** for each thing people always ask, such as *Do you deliver to Ibadan?*, and write your answer. The chatbot gives your answer.
- **Documents:** press **Upload text files** or **+ Paste a document** to add your price guide, delivery policy, menu or service details (up to 20,000 characters in all). From a PDF or Word file, copy the text and paste it.

It only answers from what you give it. Anything else, it says it doesn't know and points visitors to your WhatsApp.

## Step 4: Get enquiries, not just chats
Keep **Take enquiries** ticked. When a visitor wants a quote or a call back, the chatbot asks for their name and a phone number or email, and we email them to you straight away. Every enquiry is listed under **Enquiries (leads)**, with a link to read the chat.

## Step 5: Read the conversations
Under **Conversations** you can read every chat (kept for 180 days), and **Last 30 days** shows how many conversations, replies, leads, paid orders and sales the chatbot brought in. Visitors are told the shop can read the chat.

## Step 6 (optional): Make it yours
Add these to the line if you like:
- **data-color="#1f6feb"** for the bubble colour,
- **data-label="Chat with us"** for the text on hover,
- **data-position="left"** to put the bubble on the left.

## Free or Chatbot Pro?
- **Free:** up to 300 website chat messages a month, with a small "Powered by Royalman Cloud" line. Above that, visitors are sent to your WhatsApp and we email you once that month.
- **Chatbot Pro (₦5,000 a month or ₦50,000 a year):** no monthly limit, up to 1,000 replies a day, no "Powered by" line, and **up to 5 chatbots**, for example one per branch or brand, each with its own answers, documents and enquiries. Order it in **My account → Shop assistant**, then press **+ New chatbot**.

Your Royalman shop page stays free either way. The payment link fee applies to money paid online.
`,
    faq: [
      { q: "Does the chatbot work on WordPress?", a: "Yes. Paste the one line in your theme's footer scripts setting, or in a header-and-footer plugin." },
      { q: "How much does the website chatbot cost?", a: "It is free for up to 300 website messages a month. Chatbot Pro is ₦5,000 a month or ₦50,000 a year, with no monthly limit and no \"Powered by\" line." },
      { q: "Can customers pay through the chatbot?", a: "Yes. When they order, payment opens Korapay in a new tab and the money goes to your Royalman wallet." },
      { q: "Can the chatbot collect leads?", a: "Yes. With Take enquiries on, it asks visitors who want a quote or a call back for their name and phone or email, and we email the enquiry to you. It never asks for passwords or card details." },
      { q: "Can I train the chatbot on my own documents?", a: "Yes. Add questions and answers, and upload or paste documents such as a price guide or delivery policy (up to 20,000 characters). It answers only from what you give it." },
    ],
  },
  {
    service: "Shop assistant & chatbot",
    slug: "how-to-sell-on-whatsapp-with-the-shop-assistant",
    keyword: "how to sell on whatsapp nigeria",
    title: "How to sell on WhatsApp with your own shop page and AI assistant",
    description: "Make a free shop page with your products and prices, share it on WhatsApp, and let the AI assistant answer buyers, take orders and payment for you.",
    page: "/shop-assistant",
    body: `
## Quick answer
Open **My account → Shop assistant**, add your shop name, your products and prices, and what buyers usually ask. Press **Create my shop page**, then **Share on WhatsApp**. Buyers who open the link chat with an AI assistant that answers from what you wrote, works out their order from your prices and takes payment into your Royalman wallet. It is free: you pay only the payment link fee on sales.

## Why it helps
You can't answer every "how much?" and "do you deliver to Lekki?" at 11pm. The assistant can, from your own words and prices, and it never invents a price. Anything it can't answer is sent to your WhatsApp number.

## Step 1: Set up your shop
1. Sign in and open **My account → Shop assistant**. Confirm your email first if asked.
2. Enter your **Shop name**.
3. Under **What should buyers know?**, write where you are, delivery areas and cost, opening hours, how long orders take and your returns policy.
4. Enter **Your WhatsApp number** for questions the assistant can't answer.
5. Under **Products and prices**, press **+ Add product** for each one: name, price and a note such as size or colour.
6. Tick **My page is open to buyers** and press **Create my shop page**.

## Step 2: Share it
Under **Your page**, press **Copy link** or **Share on WhatsApp**. Good places for it:
- your WhatsApp status and business profile,
- your Instagram and Facebook bio,
- your replies when someone asks for prices.

## Step 3: Test it as a buyer
Open your link on your phone and ask what a customer would: "How much is delivery to Ikeja?", "I want 2 of the black ones". Check each answer comes from what you wrote. If an answer is missing, add it to **What should buyers know?** and press **Save**.

## Step 4: Get paid
When a buyer orders, the assistant adds up the order from your prices and opens Korapay to pay by card, bank transfer or USSD. Each paid order shows under **Paid orders**, and the money goes to your wallet, ready to withdraw to your bank from **Payment links**.

The fee is the same as payment links: 3% of each payment, minimum ₦50. Withdrawal to a Nigerian bank is ₦100, from ₦1,000.

## Put it on your website too
The same assistant can sit on your website as a chat bubble. See [how to add an AI chatbot to your website](/blog/how-to-add-an-ai-chatbot-to-your-website).
`,
    faq: [
      { q: "Is the shop assistant free?", a: "Yes. The shop page and assistant are free; you pay only the payment link fee on money paid online (3%, minimum ₦50)." },
      { q: "Will the assistant make up prices?", a: "No. It works out orders only from the products and prices you entered, and sends buyers to your WhatsApp for anything it can't answer." },
      { q: "How do I get the money?", a: "Payments go to your Royalman wallet. Withdraw to your Nigerian bank from Payment links: ₦100 per withdrawal, from ₦1,000." },
    ],
  },
  {
    service: "Business tools",
    slug: "how-to-get-paid-with-a-payment-link",
    keyword: "payment link nigeria",
    title: "How to get paid with a payment link (no website needed)",
    description: "Make a payment link with a name and price, share it on WhatsApp, and the money lands in your Royalman wallet, ready to withdraw to your bank.",
    page: "/payment-links",
    body: `
## Quick answer
Open **My account → Payment links**, press **New link**, give it a name and a price, and press **Create link**. The link is copied: paste it on WhatsApp. Your customer pays by card, bank transfer or USSD, and the money lands in your Royalman wallet, ready to **Withdraw** to your bank.

## What it costs
- **3% of each payment, minimum ₦50.** No monthly fee.
- Withdrawing to your Nigerian bank: **₦100 per withdrawal**, from **₦1,000**.

## Step 1: Make a link
1. Sign in and open **My account → Payment links**. (Confirm your email first if asked.)
2. Press **New link** and type what the payment is for, for example *Ankara gown, size 12*.
3. Choose the price: **Fixed ₦** (you set the amount) or **Customer types it** (good for donations, deposits or part payments).
4. Add **Details for your customer** if you like, for example *Delivery in Lagos within 2 days*.
5. Press **Create link**. You see "Link created and copied: send it to your customer".

## Step 2: Share it
Paste the link in a WhatsApp chat, your status, Instagram bio, SMS or email. Your customer opens it and pays through Korapay by card, bank transfer or USSD. No account is needed on their side.

## Step 3: See your payments
Under **Payments received** you see each payment, less the fee, as soon as Korapay confirms it. The money is added to your wallet. You can **Switch off** a link when you stop selling, and **Switch on** again later.

## Step 4: Withdraw to your bank
1. Press **Withdraw to your bank**.
2. **Choose your bank** and enter your account number. We check the account name for you.
3. Enter the amount and confirm.

Our team checks each withdrawal first. You see **Waiting for approval**, then **Sending to your bank**. If a withdrawal doesn't go through, the money goes back into your wallet.

## Tips
- One link per product makes your payments easy to follow.
- Prefer a chatbot that shows all your products and takes orders? See [how to add an AI chatbot to your website](/blog/how-to-add-an-ai-chatbot-to-your-website).
`,
    faq: [
      { q: "How much does a Royalman payment link cost?", a: "3% of each payment, minimum ₦50, with no monthly fee. Withdrawing to your bank costs ₦100 per withdrawal, from ₦1,000." },
      { q: "Does my customer need an account?", a: "No. They open the link and pay through Korapay by card, bank transfer or USSD." },
      { q: "How do I get the money to my bank account?", a: "In My account → Payment links, press Withdraw to your bank, choose your bank and enter the amount. Our team checks each withdrawal, then it is sent." },
    ],
  },
  {
    service: "Business tools",
    slug: "how-to-take-bookings-with-deposits",
    keyword: "online booking with deposit nigeria",
    title: "How to take online bookings with a deposit (salons, clinics, tutors)",
    description: "Your own booking page: clients pick a service, a day and a free time, and pay a deposit so they turn up. Free; only 3% on deposits.",
    page: "/bookings",
    body: `
## Quick answer
Open **My account → Bookings**, press **Create my booking page**, set your opening hours and add your services with how long each takes (and a deposit if you want one). Share your page link, *royalmancloud.com/book/your-name*, on WhatsApp and Instagram. Clients book a free time themselves.

## Who it is for
Salons and barbers, makeup artists, clinics and dentists, tutors, photographers, car washes, consultants: anyone whose day runs on appointments.

## What it costs
The booking page is free. On deposits: **3% of each payment, minimum ₦50**. Deposits land in your Royalman wallet and you can withdraw them to your Nigerian bank account.

## Step 1: Set up your booking page
1. Sign in and open **My account → Bookings**. (Confirm your account email first if asked.)
2. Under **Set up your booking page**, enter your **Business name**, and if you like your **Address**, **Business phone** and an **About** text (what you do, parking, what to bring).
3. Set your opening hours for each day, and how many **clients you can take at the same time**.
4. Press **Create my booking page**. You see "Your booking page is ready: now add your services".

## Step 2: Add your services
Press **Add service** and enter, for each one:
- the name, for example *Braids (medium)*,
- how long it takes,
- the price,
- the deposit, or **No deposit**.

## Step 3: Share your page
Copy your page link and share it on WhatsApp, Instagram or your website. Clients pick a service, a day and a free time. If you ask for a deposit, they pay it by card, bank transfer or USSD through Korapay.

## Step 4: Manage your day
- **Coming up** lists your bookings. A booking still unpaid shows **Waiting for deposit**.
- You get a message for every booking and a summary of the day each morning. Clients get an email confirmation and a reminder the day before.
- One tap sends a client a WhatsApp reminder from your own phone.
- Mark a booking **Cancelled** or **Didn't come**. Booked someone by phone? Press **Add a booking** so your times stay correct.

Change your hours or rules any time under **Page settings**.
`,
    faq: [
      { q: "Is the booking page free?", a: "Yes. You only pay 3% (minimum ₦50) on deposits that clients pay online." },
      { q: "Do clients have to pay a deposit?", a: "Only if you set one. Each service can have a deposit or No deposit." },
      { q: "Will clients get a reminder?", a: "Yes. They get an email confirmation and a reminder the day before, and you can send a WhatsApp reminder from your own phone in one tap." },
    ],
  },
  {
    service: "Business tools",
    slug: "how-to-set-business-reminders-cac-annual-returns",
    keyword: "cac annual returns reminder",
    title: "How to never miss a CAC annual return, tax or licence date",
    description: "Free business reminders: add your CAC annual return, tax filing, licence or rent date, and we email you 30, 7 and 1 days before it is due.",
    page: "/business-reminders",
    body: `
## Quick answer
Open **My account → Reminders**, press **Add reminder**, choose what it is (for example **CAC annual return**), enter the **Due date** and how often it **Repeats**, and save. We email you 30, 7 and 1 days before, on the day, and once after the date has passed. It is free.

## What you can track
- **CAC annual returns.** Business names file their annual return by 30 June each year (not in the year you registered). Companies file within 42 days after their annual general meeting.
- **Tax filing dates.** Put the date your accountant or tax office gave you.
- **Licences and permits**, for example NAFDAC, SCUML, a signage or a shop permit.
- **Rent, domain, website** and anything else with a date.

## Step by step
1. Sign in and open **My account → Reminders**.
2. Press **Add reminder** and choose the kind of date.
3. Enter the **Due date**.
4. Choose how it **Repeats**: **Every month**, **Every 3 months** or **Every year**.
5. Add a **Note** if it helps, for example who files it.
6. Save. You see "Reminder saved".

## When we email you
30 days before, 7 days before, 1 day before, on the day, and once after the date has passed if it is still open.

## Want us to file it for you?
We can file your CAC annual return and register new businesses. See [CAC registration](/cac-registration) and [how to order a done-for-you service](/blog/how-to-order-a-done-for-you-service).
`,
    faq: [
      { q: "When is the CAC annual return due for a business name?", a: "Business names file by 30 June each year, but not in the year they were registered. Check the current rules with CAC." },
      { q: "Are business reminders free?", a: "Yes. Add as many dates as you need; we email you before each one." },
      { q: "When will I be reminded?", a: "30 days, 7 days and 1 day before the date, on the day, and once after it has passed." },
    ],
  },
  {
    service: "Business tools",
    slug: "how-to-get-more-google-reviews",
    keyword: "how to get more google reviews",
    title: "How to get more Google reviews for your business",
    description: "Send each customer your Google review link on WhatsApp, print a QR code for your counter, and hear privately from anyone unhappy first.",
    page: "/account/google-reviews",
    body: `
## Quick answer
More good reviews put your business higher on Google Maps. With the **Review collector** (₦7,500 a month), you get your own review page: send it to each customer on WhatsApp after a sale, or print its QR code for your counter. Happy customers post on Google in one tap; anyone unhappy can message you privately first, so you can make it right.

## Before you start: your Google review link
You need a Google Business Profile (your listing on Google Maps). To find your review link: search your business name on Google while signed in, press **Ask for reviews** and copy the link. No profile yet? Our **Google Maps setup** service can add you; see [Services](/services).

## Step 1: Set up your review page
1. Open **My account → Google reviews** and press **Get it**, then pay in the cart.
2. Enter your **Business name** and paste **Your Google review link**, then press **Save Google link**.
3. Not sure of the link? Under **How you look on Google Maps**, type your business name and town and press **Check**. If your listing is found, press **This is my business — use its review link**.

## Step 2: Ask every customer
After each sale, type the customer's name and phone, then press **Ask on WhatsApp**. WhatsApp opens with a short, polite message and your link, ready to send.

Ask soon after the sale, while the customer is happy. Ask everyone, not only the ones you think will praise you: Google expects that.

## Step 3: Print your QR code
Under **QR code to print**, press **Download** and put it on your counter, receipts, delivery bags or menu.

## Step 4: Read what customers said
**What customers said** shows each rating and private message. The top shows the last 30 days: how many you asked and how many went to Google. Reply to every Google review, good or bad, from your Google Business Profile.

## Keep it honest
Never pay for reviews, write your own, or offer gifts only for 5 stars. Google removes fake reviews and can suspend the listing.
`,
    faq: [
      { q: "How much is the review collector?", a: "₦7,500 a month. Asking customers on WhatsApp costs nothing extra." },
      { q: "Where do I find my Google review link?", a: "Search your business name on Google while signed in, press Ask for reviews and copy the link. Or use Check on the review page to find your listing." },
      { q: "Can I stop unhappy customers posting on Google?", a: "No, and you shouldn't try. Every customer can post on Google; the page also lets unhappy ones message you privately first, so you can fix the problem." },
    ],
  },
  {
    service: "Business tools",
    slug: "how-to-write-blog-posts-and-product-descriptions-with-ai",
    needs: "content_writer",
    keyword: "ai content writer nigeria",
    title: "How to write blog posts, product descriptions and social posts with AI",
    description: "Draft blog posts, listings, social posts, ads, WhatsApp and SMS in your voice and language, with rewrites, an SEO pack and a month plan.",
    page: "/blog",
    body: `
## Quick answer
Open **My account → AI content writer**. Fill in your **Business profile** once, then choose what to write, say what it is about and press **Write my draft**. You get a draft in under a minute: change it with the rewrite buttons or by hand, fill in anything in [brackets], press **Approve**, then **Copy** or **Download Word / PDF** and publish it yourself. Nothing is ever posted for you.

## What it can write
- Blog posts, website pages, About us pages and FAQ sections
- Product or service descriptions, and product listings for Jumia, Jiji or Konga
- Social media posts, and Instagram or Facebook captions with hashtags
- Facebook and Instagram ads, and Google search ads (headlines and descriptions in Google's lengths)
- Google Business Profile posts
- WhatsApp broadcast messages and SMS messages (fits in 160 characters)
- Emails and newsletters
- Job adverts and press releases
- TikTok, Reels and YouTube video scripts

In English, Nigerian Pidgin, Yoruba, Hausa, Igbo or French.

## Step 1: Fill in your business profile (once)
Open the **Business profile** tab and add your business name, industry, main customers, location, how customers reach you, your usual tone and language, a few lines about the business, facts that are always true (prices, opening hours, delivery areas) and any words never to use. Press **Save profile**. Every draft and month plan uses it, so you don't type the same things again. Anything you type in a brief wins over the profile.

## Step 2: Write the brief
1. Sign in and open **My account → AI content writer**. Confirm your email first if asked.
2. Choose **What to write**, the **Language**, **Tone** and **Length**.
3. Under **What is it about?**, write one clear line, such as *Our new same-day cake delivery in Lekki*.
4. For short pieces (social posts, captions, ads, WhatsApp, SMS, Google Business posts, product descriptions), tick **Give me 3 versions to choose from**. It counts as one draft.
5. Open **More details** to add keywords people search for (the first is the main one) and facts for this piece.

## Step 3: Choose, change and check
- **Versions**: press **Version 1**, **2** or **3** to see each one, keep the one you like and press **Save changes**.
- **Change it with AI**: **Improve**, **Shorter**, **Longer**, **Change tone**, **Translate**, or type how to change it (for example *mention free delivery on orders above [amount]*). **Undo last change** brings the text back.
- **SEO pack** (blog posts, web pages, About us, FAQ sections and press releases): a Google title, a description, a web address and FAQs to copy, and a quick check of the keyword, length and how easy it is to read.
- **Picture idea**: what photo or design to use with it, and the alt text for your website.

The writer only uses facts you gave it. Where a number, price or name would help, it leaves a gap in [brackets], like [price] or [number of years], so nothing false goes out under your name. Fill those in before you publish.

## Step 4: Approve and publish
Press **Approve** when you're happy, then **Copy**, **Download Word** or **Download PDF**, and publish it on your blog, website, Facebook, Instagram, WhatsApp or anywhere else. Your drafts stay under **Your drafts** to open again later.

## Plan a month of content
Open the **Month plan** tab, write your goal (for example *More cake orders for Valentine's Day*), pick the month, how many posts and the kinds of content, and press **Make my plan**. You get a calendar of ideas that fit your business and Nigerian dates. Press **Write this** on any idea to turn it into a draft. A plan counts as one draft.

## How many drafts and rewrites?
Each account has a number of free drafts and rewrites a month, shown at the top of the page. One that fails doesn't count. Deleting a draft doesn't give it back.

## Tips
- One topic per draft works best.
- For a blog post, use the keyword your customers would type into Google, such as *cake delivery Lekki*.
- Read it out loud before you post it.
`,
    faq: [
      { q: "Does the AI content writer post for me?", a: "No. It only writes drafts. You check, approve and copy or download them, and publish them yourself." },
      { q: "Will it make up facts about my business?", a: "No. It uses only the facts you give it (in the brief and your business profile) and leaves gaps in [brackets] for anything else, such as prices or numbers, for you to fill in." },
      { q: "Can I change a draft without starting again?", a: "Yes. Use Improve, Shorter, Longer, Change tone, Translate, or type how to change it. Undo brings back the text before the last change." },
      { q: "Can it plan my posts for the month?", a: "Yes. The Month plan tab turns one goal into a calendar of post ideas, and each idea becomes a draft with one click." },
      { q: "Can it write in Pidgin or Yoruba?", a: "Yes: English, Nigerian Pidgin, Yoruba, Hausa, Igbo and French." },
    ],
  },
  {
    service: "Business tools",
    slug: "how-to-fix-code-errors-with-ai-codefix",
    needs: "codefix",
    keyword: "fix code errors with ai",
    title: "How to fix code errors with AI: Royalman CodeFix",
    description: "Paste your code and the error, get the fixed code with every change shown. Any language; on the web, in VS Code, Chrome and GitHub.",
    page: "/codefix",
    body: `
## Quick answer
Open **My account → CodeFix** and type what you need in your own words, like you would to a person: paste the error or your code, describe the bug, or an idea like *build a booking app for my salon*. Add files with **📎 Add files** if you have them, and press **Send**. There's no language to choose: CodeFix works it out, and for something new it recommends how to build it and writes the code. In under a minute you get the problem in plain words, the corrected code with every changed line shown, and how to test it. Copy or download the fixed file and try it. Nothing is changed for you.

## Step 1: Fix my code
1. Sign in and open **My account → CodeFix**. Confirm your email first if asked.
2. On **Fix my code**, type what you need in the big box: what's wrong (*The contact form sends nothing and the page goes blank*), the error message copied exactly, or your code pasted straight in.
3. To send whole files, press **📎 Add files** (or **+ Paste code as a file** and give it its real name, like *contact.php*), so the fix comes back for the right file. Send the files the error is about.
4. Press **Send** (or Ctrl+Enter). CodeFix finds the language by itself.

## Step 2: Read the answer
- **The problem**: what is wrong, in plain words.
- **The fix**: what was changed and why.
- **The changes**: a before and after of only the lines that changed: red lines were removed, green lines were added. Press **Show whole file** to see the full corrected file, then **Copy** or **Download**.
- **How to test it**: what to do to see that it works.
- **How sure**: *Sure of this fix*, *Fairly sure* or *Not sure*. Test carefully when it's not sure.

Keep a copy of your old file before you replace it.

## Step 3: Still not working?
Under the answer, paste the new error or say what happened and press **Send**. CodeFix carries on from the same conversation. Your past repairs stay under **Your recent repairs**.

## Teach me (for students and learners)
The **Teach me** tab fixes the code the same way and adds a **Lesson**: why the code broke and the rule to remember, so you learn and don't repeat it.

## Design (make a page look professional)
On the **Design** tab, paste or upload your page (HTML, CSS, React, Vue, Flutter…) and say what you want, like *Make my landing page look professional on phones, with one clear Order now button*, or just describe a new page. CodeFix builds it in your own framework and colours, readable on phones and usable by everyone, and without the generic "AI website" look. Press **Design it**.

### Designs for every need
Above the box, pick what you want and CodeFix makes it at the right size:
- **Website** (several pages) or **Landing page** (one page)
- **Logo** (on its own and with your name)
- **Flyer / poster** (A5), **Business card** (front and back), **Social media post** (1080 × 1080, or a status/story), **Banner / ad**
- **App screens**, **Email template**, **Dashboard**
- **Invoice / receipt** (in naira), **Certificate**, **Restaurant menu**

Write your real details (name, offer, prices, address, WhatsApp) and CodeFix puts them in. Leave **Anything** chosen to just describe it. The answer shows the design as it looks; press **Download picture (PNG)** to save a flyer, post, card or logo as a picture you can print or post, or **Download** for the file itself. Not right? Say what to change, like *make the price bigger* or *use green and gold*.

## Memory
As it works, CodeFix keeps short notes about your projects (your framework, coding style, what you're building) and uses them next time, on the website, in VS Code and in Chrome. Under an answer you may see *Remembered for next time*. See or delete the notes on the **Memory** tab. It never keeps passwords, keys, emails, phone numbers or code.

## Searching Google
When an answer depends on something new or changing (a new version of a framework, an error message it hasn't seen, a service's current settings), CodeFix searches Google first, like a developer would. You see *Searched Google: …* while it works, and the answer lists its **Sources** so you can read them yourself. Only short search words go to Google, never your code, passwords or personal details.

## My website
On **My website**, choose your website (or type its address) and say what's wrong, like *Error establishing a database connection*. CodeFix checks the website first, or uses what the Website Doctor already found, and gives you the exact steps to fix it on your hosting or WordPress.

## In VS Code
1. In VS Code open **Extensions** (Ctrl+Shift+X), search **Royalman CodeFix** and press **Install**.
2. Click the **CodeFix** icon (the Royalman cloud and crown) on the left side of VS Code and press **Sign in with Royalman Cloud**. Your browser opens: sign in, press **Connect VS Code**, then allow the browser to open VS Code.
3. Open the file with the problem. In the CodeFix chat, type what's wrong (or just press **Send** to fix the whole file). To fix only some lines, select them first.
4. Read the answer and press **Apply fix**. Ctrl+Z undoes it. **Show changes** shows your code and the fix side by side; **Fix and teach me** adds the lesson.
5. Still not working? Type what happened in the same chat. The **+** at the top starts a new chat.

More in VS Code:
- **No file open?** Just ask, like *what does this project do?* or *continue building the login page*. CodeFix sees your project's file names, opens the files it needs by itself, then answers or writes the next part.
- **⚠ Fix all problems** appears when VS Code shows errors: one press sends every file with errors.
- **Watch it work**: the answer appears word by word as CodeFix writes it, with the seconds and the tokens counting.
- **/ commands**: type **/** in the box and a menu opens with every command and what it does, like */teach* (explain as it fixes), */auto* (Edit automatically), */new* (start a new chat), */run npm run dev*, */preview*, */usage* (what's left today) and */help*. Use the arrow keys to choose and Enter to run.
- **Watch it work**: CodeFix shows the files it read, its plan for a bigger job ("Plan: 3 files") and each file as it writes it ("Writing Shop.tsx, 2 of 3"), then what it really did this step. Files it planned but hasn't written yet are named, and it carries on with them.
- **It checks its own work**: after changing a file, CodeFix looks at VS Code's errors in it. If its change added an error, it tells you, fixes it by itself (in Edit automatically) or offers **Fix them**, and **Undo my change** puts the file back as it was. Before opening a preview it checks the app is running, and tells you how to start it if not.
- **It reads the terminal**: when a command fails, or your app prints an error while it keeps running (like **npm run dev** stopping on an error), CodeFix shows **Fix it** straight away. After a command it ran itself, in Edit automatically, it reads the error and fixes it.
- **One question when it matters**: when a request is unclear (like "build me a marketplace"), CodeFix asks one short question with answers you can press, then builds.
- **Memory per project**: CodeFix remembers each project on its own (its folders, how it starts, its framework), so commands and paths are right next time. See or delete the notes on the CodeFix page → Memory.
- **▶ Run and 🌐 Open preview**: a command in an answer (like *npm run dev*) has a **▶ Run** button that runs it in VS Code's terminal, in the right folder. Commands that can delete or overwrite things ask you first. An address like *http://localhost:5173* gets **🌐 Open preview**, which shows your app inside VS Code: run the app, then open the preview.
- **Big jobs, step by step**: ask for something big, like *build a new version* or *add a shop with a cart*. CodeFix decides how, does one step, and carries on. With **⚡ Edit automatically** it writes the files (new files too) and keeps going by itself until the job is done (it checks with you after 10 steps). With **✋ Ask before edits** you press **Continue** for each step. Press **■** to stop.
- **Type while it works**: your next message waits its turn and goes when CodeFix finishes (press × on it to take it back).
- **⌨ Read the terminal**: run your command in VS Code's terminal (npm run build, pip install, php artisan…), then press **⌨**. CodeFix reads what it printed and tells you what went wrong. When a command fails, **⚠ Fix it: … failed in the terminal** appears, so one press is enough. Type a question first if you want, like *why does this fail on my laptop?*
- **Updates**: when a new CodeFix is out, VS Code shows **Update now**; one press updates it.
- **Manual / Auto**: Auto puts each fix in your file straight away (Ctrl+Z undoes it).
- Choose **Design / improve the look** to build or restyle pages; a second list then lets you pick what to design (logo, flyer, social media post, invoice…). In Chrome it works the same way.

VS Code can only ask CodeFix for repairs. It can't open your account or pay for anything. To disconnect a computer, remove its key on **My account → CodeFix → VS Code**.

## In Chrome
1. Add **Royalman CodeFix** to Chrome, then click the puzzle piece and pin it.
2. Click the CodeFix icon: a panel opens on the right. Press **Sign in with Royalman Cloud**, then **Connect Chrome** on the page that opens.
3. Paste code or press 📎 to add files, like on the website. **Sign out** at the top disconnects Chrome.

On any website, use the buttons above the box:
- **📄 Read page**: CodeFix reads the open page (its code, pictures that don't load, errors) and fixes it. Press **▶ Try it on the page** to see the fix straight away; reload the page to undo.
- **🎯 Point & fix**: click any part of the page (a button, a picture, the menu), then say what to change, like *make it bigger and gold*.
- **📱 Phone view**: the page opens in a phone-size window. CodeFix finds what sticks out, text too small to read and buttons too small to tap, and writes the fix.
- **⚡ Speed**: CodeFix measures how the page loads (big pictures, slow files, scripts that hold the page up) and fixes what it can.
- **🗂 Whole site**: CodeFix reads several pages of the website, checks the links between them and gives one report with the fixes.
- **🌐 Check site**: a full check of the website's speed, security and problems, with the steps to fix them.
- **Just ask**: with a website open, type a question like *why is the menu broken?* and CodeFix reads the page first.
- **Right-click** code on any page (Stack Overflow, GitHub, a tutorial) and choose **Fix this code with CodeFix**.

Chrome asks once to let CodeFix read websites. It only reads a page when you press a button or ask about it. While it works you see each step (the pages it read, the links it checked) and how long it thought.

When an answer changes more than one file, **⬇ Download all** saves them in one .zip with a note of what changed. Fixes in Chrome are shown in your browser only. To keep one, copy the fixed code into your website's files, or ask CodeFix how to do it on your hosting.

Write in English, Pidgin, Yoruba, Igbo, Hausa or French and CodeFix answers the same way. You can also choose the language next to **Send**.

## On your phone
1. On your phone, open **royalmancloud.com/account/codefix** in Chrome and sign in.
2. Press **Get the CodeFix app**. CodeFix opens on its own address, **codefix.royalmancloud.com**, already signed in.
3. Press **Install the CodeFix app** (or Chrome's menu ⋮ → **Add to Home screen** → **Install**). On an iPhone, tap **Share → Add to Home Screen**. It installs as its own app, even if you already have the Royalman Cloud app.
4. CodeFix now has its own icon. It opens full screen, straight to the chat, without the rest of the website.

## On GitHub (pull requests)
1. On GitHub make a **fine-grained token**: Settings → Developer settings → Fine-grained tokens → Generate new token. Choose only the repositories CodeFix may work on, and set **Contents** and **Pull requests** to **Read and write**.
2. On **My account → CodeFix → GitHub**, paste the token and press **Connect**. It is stored locked.
3. Choose the repository and branch, press **Show files**, tick the broken files, paste the error and press **Fix these files**.
4. Check the answer, then press **Open pull request**. The fix goes on a new branch as a pull request; your main branch isn't changed until you review and merge it.

## Build a website and put it online (GitHub)
1. Make the GitHub token as above, but under **Repository access** choose **All repositories**, and set **Administration**, **Contents**, **Pages** and **Pull requests** to **Read and write**. Connect it on the **GitHub** tab.
2. Under **Build a new website and put it online**, type a repository name (like *mama-put-kitchen*) and describe the website: the business, where it is, the pages you want, your WhatsApp number and colours.
3. Press **Build and publish**. In one to two minutes CodeFix designs the whole website, creates a new public repository on your GitHub with it, and switches on **GitHub Pages**. The answer shows the link, like *yourname.github.io/mama-put-kitchen*. The first time, it can take a minute or two to appear.
4. If GitHub says no (usually a missing token permission), fix the token, connect it again, open the conversation and press **Publish to GitHub**. The design is kept, so it doesn't use another repair.

Your other repositories aren't touched. For your own domain (like *mybusiness.com.ng*), host the repository with Royalman Hosting: every change you push goes live.

## Your passwords and keys stay private
Before your code goes to the AI, CodeFix replaces passwords, API keys, tokens and private keys with placeholders, then puts them back in the fixed code. Even so, it's best not to paste live passwords.

## How many repairs?
Every account gets free repairs each day, and customers with active hosting get more. **CodeFix Student** gives 40 a day with up to 10 files at a time; **CodeFix Pro** gives 150 a day with up to 20 files. A repair that fails doesn't count. The number left today is at the top of the page.

CodeFix also counts **AI tokens**, like Claude Code. A token is about 4 letters of code or text, counting what you send and what CodeFix writes back. Each plan has tokens for the day:

- **Free**: 5 repairs and 50,000 tokens a day.
- **Free with hosting**: 15 repairs and 150,000 tokens a day.
- **CodeFix Student**: 40 repairs and 500,000 tokens a day.
- **CodeFix Pro**: 150 repairs and 2,000,000 tokens a day, with the strongest AI.

Every account also gets a one-time **gift of 100,000 tokens**, used only after the day's tokens run out. A bar at the top of the CodeFix page shows how much you've used. In VS Code the box shows it, and **/usage** gives the details. CodeFix tells you at 80% and when the tokens run out. Everything resets at midnight, Lagos time.

## Tips
- Copy the whole error message, not a summary of it.
- Send the file the error names, and the files it uses.
- Fix one problem at a time.
`,
    faq: [
      { q: "Can CodeFix repair my code?", a: "Yes. Paste the code and the error. It finds the problem, gives you the corrected code with every change shown, and tells you how to test it." },
      { q: "Which languages does it fix?", a: "Every programming language: PHP, JavaScript, TypeScript, Python, HTML and CSS, SQL, Java, C#, C and C++, Go, Rust, Dart and Flutter, Kotlin, Swift, Ruby and more, plus frameworks like React, Next.js, Laravel, Django and WordPress, and tools like Docker and GitHub Actions." },
      { q: "Can CodeFix fix my whole website?", a: "It finds what is wrong on a page or the whole website and writes the fixes. You put them in your website files (or ask it how for your hosting). On websites hosted with Royalman, the Website Doctor also has one-click repairs for many problems." },
      { q: "Does it change my website or GitHub by itself?", a: "Only if you allow it. On the website and in Chrome every fix is a suggestion, and on GitHub it opens a pull request on a new branch for you to review. In VS Code, Ask before edits (the default) waits for you to press Apply; if you switch to Edit automatically, CodeFix writes the changes and new files into your project by itself and keeps going until the job is done. Ctrl+Z undoes each change, and the stop button stops it at any time." },
      { q: "Is my code safe?", a: "Passwords, API keys and tokens are replaced with placeholders before the AI sees your code, and put back in the answer. See the CodeFix privacy policy at royalmancloud.com/legal/codefix-privacy." },
      { q: "Is CodeFix good for students?", a: "Yes. Teach me fixes the code and explains why it broke and the rule to remember. CodeFix Student gives 40 repairs a day." },
    ],
  },
  {
    service: "Schools",
    slug: "how-to-collect-school-fees-online",
    keyword: "school fees collection software nigeria",
    title: "How to collect school fees and see who is owing",
    description: "Upload your students, give each a private fee link, send reminders on WhatsApp or email, record money paid at school and let parents pay online.",
    page: "/school-fees",
    body: `
## Quick answer
Open **My account → School fees**, add your school and the fee (amount per student), then upload your students from the template. Every student gets a private fee link: send it on WhatsApp or press **Email reminders**. Parents pay all or part online by card, transfer or USSD, and you record money paid at the school yourself. You always see who has paid and who is owing.

## What it costs
Keeping your fee records and sending reminders is free. Fees paid online: **2% of each payment, minimum ₦100**. The money lands in your Royalman wallet, ready to withdraw to the school's bank account.

## Step 1: Add your school and the fee
1. Sign in and open **My account → School fees**.
2. Press **Add your school** and enter the **School name**.
3. Add the fee: what it is for (for example *First term 2027 tuition*), the **Amount per student (₦)** and, if you like, a **Pay by** date.

## Step 2: Upload your students
1. Press **Download template** and open it in Excel.
2. Fill it in, one row per student, as the template shows.
3. Save it as **CSV** and press **Upload students**.

If some rows have a problem, you see **Fix these and upload again**, with each problem listed.

## Step 3: Send the fee links
- **Copy link** next to a student and send it to the parent on WhatsApp, or
- press **Email reminders** to email every parent who still owes. Parents already reminded today are skipped.

Each link is private to that student and shows what is paid and what is still owed.

## Step 4: Record money paid at the school
When a parent pays cash or by transfer to the school, record it next to the student as **Paid at school**. Remove a wrong entry with **Remove this entry**.

## Step 5: See who is owing
The list shows paid and owing at a glance. Press **Download list** for a spreadsheet to share with your bursar.

## Hold results until fees are paid
With the [result portal](/result-portal), a school can hold a student's result until the fees are paid.
`,
    faq: [
      { q: "How much does it cost to collect school fees online?", a: "Keeping records and sending reminders is free. Fees paid online cost 2% of each payment, minimum ₦100." },
      { q: "Can parents pay in parts?", a: "Yes. Parents can pay all or part of the fee online, and the link always shows what is still owed." },
      { q: "Can I record cash paid at the school?", a: "Yes. Record it as Paid at school on the student, and the balance updates." },
    ],
  },
  {
    service: "Schools",
    slug: "how-to-publish-school-results-online-with-pins",
    keyword: "school result checker portal nigeria",
    title: "How to publish school results online with scratch-card PINs",
    description: "Upload each term's scores from Excel, and parents check report sheets at your school's own page with the admission number and a PIN card you sell.",
    page: "/result-portal",
    body: `
## Quick answer
Open **My account → Result portal**, press **Add your school** and **Create result portal**. Each term, upload your scores as one spreadsheet (CSV) and we work out totals, grades, averages and class positions. Buy PIN cards (₦100 per PIN, from 50 PINs), print them and sell them to parents at your own price. Parents check results at your school's page with the admission number and a PIN.

## What your school gets
- Your own result page, such as royalmancloud.com/results/your-school.
- Totals, grades (A to F), averages and class positions worked out for you.
- A proper report sheet with the teacher's and principal's comments and the next term date, for parents to print or save as PDF.
- Printable PIN cards. Each PIN works for one child, a few times.

## Step 1: Add your school
1. Open **My account → Result portal** and press **Add your school**.
2. Enter the school name, the address (shown on result sheets), motto, phone and the principal's or head teacher's name.
3. Press **Create result portal**. You see the address where parents check results.

## Step 2: Upload a term's results
1. Under **Terms and results**, type the session (for example 2026/2027), choose the term, then press **Add term**.
2. Press **download the template**. It has one row per student per subject.
3. Fill it in Excel, then save it as **CSV**.
4. Press **Upload results** on that term and choose the file.
5. Press **Next term date** and type when the next term begins (it shows on the report sheet).
6. Check the results, then press **Publish to parents**. Until then the term shows **Not published** and parents can't see it.

If anything is wrong in the file, the page lists **Fix these and upload again**. Uploading again replaces that term, so corrections are easy. **Unpublish** hides a term again.

## Step 3: Buy and print PIN cards
1. Under **PIN cards**, choose how many (from 50) and press **Buy PINs**, then pay in the cart. Each PIN costs ₦100.
2. Press **Print cards**, print them and cut them out.
3. Sell each card to parents at your own price.

## Step 4: Tell parents
Share your results page on your parents' WhatsApp groups on results day. Parents open the page, type the admission number and the PIN, and see the report sheet.

Already have a school website? The result portal works alongside it. No website yet? See [school websites](/school-websites).
`,
    faq: [
      { q: "How much are result checker PINs?", a: "₦100 per PIN, bought in batches of at least 50. You sell the cards to parents at your own price." },
      { q: "Can I correct a mistake after uploading?", a: "Yes. Fix the spreadsheet and upload it again: it replaces that term's results." },
      { q: "Do you calculate positions and grades?", a: "Yes. From your scores we work out totals, grades (A to F), averages and class positions." },
    ],
  },
  {
    service: "Payments & wallet",
    slug: "how-to-use-your-royalman-cloud-wallet",
    keyword: "royalman cloud wallet",
    title: "How to top up and pay with your Royalman Cloud wallet",
    description: "Top up your Royalman Cloud wallet by card or with your own bank account number, then pay renewals and orders in one tap.",
    page: "/account/wallet",
    body: `
## Quick answer
Open **My account → Wallet**. Top up by card, or get **your own bank account number** and send money to it from any bank app. Then pay any invoice with **Pay from wallet**: no card details, no waiting.

## Why use the wallet?
- Pay for renewals, domains, numbers and more in one tap.
- Pay by bank transfer from your phone at any time, without opening Korapay.
- Uptime refunds are paid into your wallet by themselves.

## Option 1: Top up by card
1. Open **My account → Wallet**.
2. Under **Top up by card**, enter the amount and press **Add to cart**.
3. Go to your cart and pay with Korapay (card, bank transfer or USSD).
4. The money appears in your wallet as soon as Korapay confirms the payment.

## Option 2: Your own bank account number
1. Open **My account → Wallet** and find **Your own bank account number**.
2. Enter your **full name exactly as on your BVN** and press **Get my account number**.
3. When you see "Your account number is ready", copy the bank name and account number.
4. Send money to it from any Nigerian bank app or USSD. It lands in your Royalman wallet by itself.

Save the number in your bank app: it is yours and stays the same.

## Paying from your wallet
1. Place your order as usual, or open **My account → Invoices** and choose an unpaid invoice.
2. Press **Pay from wallet**.
3. You see "Paid from your wallet. Thank you!" and the order goes ahead straight away.

If the wallet doesn't have enough for the whole invoice, top it up first, or pay with Korapay instead.

## Your wallet history
The Wallet page lists every top-up and payment. If we have given you a credit, it shows as **Credit from us**; if you owe us money for something already delivered, it shows under **You owe Royalman**.
`,
    faq: [
      { q: "Can I pay Royalman Cloud by bank transfer?", a: "Yes. Get your own bank account number in My account → Wallet, send money to it from any bank app, then pay invoices with \"Pay from wallet\". Korapay also accepts bank transfer at checkout." },
      { q: "Why do I need my BVN name for the account number?", a: "The bank account number is created in your name, so the name must match your BVN exactly." },
      { q: "Can I use wallet money for any order?", a: "Yes, for renewals, domains, numbers, services and more. Wallet top-ups themselves are paid by card or transfer." },
    ],
  },
  {
    service: "Payments & wallet",
    slug: "how-to-earn-with-refer-and-earn",
    keyword: "royalman cloud referral",
    title: "How to earn wallet credit by referring friends (Refer & earn)",
    description: "Share your link. When a friend signs up and pays for a first order of ₦5,000 or more, you both get ₦1,000 in your wallets.",
    page: "/account/refer",
    body: `
## Quick answer
Open **My account → Refer & earn**, press **Copy** or **Share on WhatsApp** to send your link. When a friend signs up through it and pays for their first order of **₦5,000 or more**, **you both get ₦1,000** in your Royalman wallets, to spend on domains, hosting and more.

## Step 1: Find your link
1. Sign in and open **My account → Refer & earn**.
2. You see your own link and your code.
3. Press **Copy** to copy the link, or **Share on WhatsApp** to send it with a short message.

## Step 2: Share it where it helps
The best referrals come from real help:
- a friend asking how to get a .ng domain or a business website,
- your WhatsApp status or business groups,
- your clients, if you build websites for others.

## Step 3: Your friend signs up and orders
Your friend must create their account through your link, then pay for a first order of ₦5,000 or more, such as a domain, hosting or a service. Wallet top-ups don't count as an order.

## Step 4: You both get ₦1,000
When their order is paid, ₦1,000 goes into your wallet and ₦1,000 into theirs. Each friend earns you a reward once. The page shows **Friends joined**, **Rewards earned** and **Total earned**.

## Spending your reward
Wallet money pays for anything on Royalman Cloud at checkout. See [how to use your wallet](/blog/how-to-use-your-royalman-cloud-wallet).

`,
    faq: [
      { q: "How much do I earn per referral?", a: "₦1,000 in your wallet, and your friend gets ₦1,000 too, once they pay for a first order of ₦5,000 or more." },
      { q: "Does a wallet top-up count as my friend's first order?", a: "No. It must be an order such as a domain, hosting or a service." },
      { q: "Can I withdraw referral rewards to my bank?", a: "Rewards are wallet credit to spend on Royalman Cloud services." },
    ],
  },
  {
    service: "Phone numbers & VPN",
    slug: "how-to-get-a-us-or-canada-phone-number-in-nigeria",
    keyword: "us phone number in nigeria",
    title: "How to get a US or Canada phone number in Nigeria (texts, voicemail, calls)",
    description: "Rent a real +1 US or Canada number for ₦5,000 a month, paid in naira. Texts arrive in your account and by email, with voicemail and call forwarding.",
    page: "/numbers",
    body: `
## Quick answer
Open [Virtual phone numbers](/numbers), choose **US** or **Canada**, pick an area code if you want one, choose how many months and pay in naira. A +1 number costs **₦5,000 a month** and is ready a few minutes after payment. Texts sent to it show in **My account → Numbers & voicemail** and are emailed to you. You can add voicemail and have calls ring your Nigerian phone.

## What it is good for
- A US or Canadian contact number for your business or clients abroad.
- Receiving texts from services that need a +1 number. Some apps and banks don't accept virtual numbers for sign-up codes, so we can't promise every service will send to it.

The number receives texts. Sending texts is not included.

## Step 1: Order your number
1. Open [Virtual phone numbers](/numbers).
2. Choose **US phone number** or **Canada phone number**.
3. Optional: type an **Area code**, such as 212 (New York) or 305 (Miami). Leave it empty to take any available number.
4. Choose how many months to **Pay for**, press add to cart and pay by card or bank transfer.

## Step 2: Find your number and texts
Open **My account → Numbers & voicemail**. A few minutes after payment your number shows as **Active**.
- **Copy number** copies it.
- **Show texts** lists every text received, within seconds of arriving.
- **Email me each text** sends each one to your email too.

## Step 3 (optional): Calls to your Nigerian phone
Under **Call forwarding**, type your Nigerian number and press **Switch on**. Calls to your +1 number then ring your phone. It costs **₦500 a minute** (rounded up), paid from your wallet, so fund your wallet first. Forwarding switches off by itself if your wallet runs low.

## Step 4 (optional): Voicemail
Press **Switch on voicemail** and write **Your greeting**. Callers leave a message that you play or **Download** in your account, with an email for each new one. If forwarding is on, your phone rings first for the time you choose. You can **Block caller** from any message. Messages are kept for 60 days.

## Renewing
Press **Renew 1 month** or **3 months** on your number. We email you before it is due. If a renewal is missed, texts pause and the number is given up 14 days later, after which it usually can't be got back.

## Rules
Use must follow our [acceptable use policy](/legal/aup): no fraud, spam or pretending to be someone else. Numbers used for abuse are closed without refund.
`,
    faq: [
      { q: "How much is a US number from Nigeria?", a: "₦5,000 a month for a US or Canada number, paid in naira. Call forwarding to your Nigerian phone is ₦500 a minute from your wallet." },
      { q: "Can I use it for WhatsApp or bank sign-up codes?", a: "Many services send codes to it, but some apps and banks don't accept virtual numbers, so we can't promise any particular one will." },
      { q: "Can I send texts from the number?", a: "No. Numbers receive texts. Calls can ring your Nigerian phone with call forwarding, and callers can leave voicemail." },
    ],
  },
  {
    service: "Phone numbers & VPN",
    slug: "how-to-get-a-uk-phone-number-from-nigeria",
    keyword: "uk phone number from nigeria",
    title: "How to get a UK (+44) phone number from Nigeria in your own name",
    description: "A real +44 UK mobile number for ₦7,500 a month in naira. How to order it, which ID and proof of address to send, and how long approval takes.",
    page: "/uk-number",
    body: `
## Quick answer
Open [UK phone number](/uk-number), choose how many months and pay in naira: **₦7,500 a month**. Then, in **My account → Numbers & voicemail**, fill in a short form and upload your ID and a proof of address. UK rules require this for every number. Once the UK carrier approves them (a few working days), your number is ready, and your paid month starts that day.

## What you need
- **An ID:** international passport, national ID (NIN slip or card), driver's licence or voter's card. A business sends its CAC certificate instead.
- **A proof of address from the last 3 months:** an electricity or water bill, bank statement or phone bill, showing your name (or the business name) and the address you enter.
- Clear phone photos or PDFs, up to 4 MB each.

You don't need to live in the UK.

## Step 1: Order and pay
1. Open [UK phone number](/uk-number).
2. Choose 1, 3, 6 or 12 months and add it to your cart.
3. Pay by card or bank transfer in naira.

## Step 2: Send your papers
1. Open **My account → Numbers & voicemail**. Your UK number shows **Send your papers**.
2. Choose **In my own name** or **In my business's name**.
3. Fill in your name, a phone number we can reach you on, and what you will use the number for.
4. Enter your address exactly as it appears on your proof of address.
5. Upload your ID (or CAC certificate) and your proof of address.
6. Press **Send my papers**.

Your files are stored encrypted, sent only to the UK carrier for this check, and deleted from our side once it is done.

## Step 3: Wait for approval
The number shows **Papers being checked**. This can take a few working days. We email you as soon as your number is ready.

If the carrier can't accept your papers, you see the reason and can send them again. Changed your mind before the number is ready? Press **Cancel and refund to my wallet**.

## Step 4: Use it
Like the US and Canada numbers: texts show in your account and by email, voicemail with your own greeting, and call forwarding to your Nigerian phone at ₦500 a minute from your wallet. See [the US and Canada number guide](/blog/how-to-get-a-us-or-canada-phone-number-in-nigeria) for those steps.
`,
    faq: [
      { q: "Can I get a UK number while living in Nigeria?", a: "Yes. You pay in naira and send your ID and proof of address from your account; the number is given once the UK carrier approves them." },
      { q: "How much is a UK number?", a: "₦7,500 a month, paid in naira for 1, 3, 6 or 12 months at a time." },
      { q: "Why do you need my ID?", a: "UK rules say every number must belong to a named person or business whose ID and address have been checked." },
    ],
  },
  {
    service: "Phone numbers & VPN",
    slug: "how-to-install-and-use-royal-vpn-on-android",
    keyword: "best vpn in nigeria",
    title: "How to install and use Royal-VPN on Android",
    description: "Download Royal-VPN, create your account and connect in one tap. Free plan, a 3-day Pro trial, and Pro from ₦1,500 a week, paid in naira.",
    page: "/royal-vpn",
    body: `
## Quick answer
Open [Royal-VPN](/royal-vpn) on your Android phone and tap **Download the app**. Open the downloaded file, allow installing if asked, then tap **Install**. Open Royal-VPN, create your account and tap **Connect**. New accounts get a **3-day free Pro trial**; after that use the free plan or pay in naira inside the app.

## Why use a VPN?
- **Public Wi-Fi** (hotels, airports, cafés): a VPN encrypts your connection so others on the network can't read it.
- **Privacy:** your network sees only that you use a VPN, not the sites you visit. Royal-VPN keeps no activity logs.
- **Reaching sites from other countries.**

## Step 1: Download and install
1. On your Android phone, open [royalmancloud.com/royal-vpn](/royal-vpn) and tap **Download the app**.
2. If Chrome warns about the file, tap **Download anyway**.
3. Open the downloaded file, from the notification or **Files → Downloads**.
4. If asked, allow **Install unknown apps** for Chrome or Files, then tap **Install**.

The app tells you when a new version is out. iPhone is coming; message us on WhatsApp to be told when it's ready.

## Step 2: Create your account and connect
1. Open Royal-VPN and create your account.
2. Choose a server, such as Dallas (United States) or Nuremberg (Germany).
3. Tap **Connect**. Your phone shows a key icon while the VPN is on.

## Plans
- **Free:** 1 device.
- **Pro Weekly, ₦1,500 a week:** 3 devices.
- **Pro, ₦6,000 for 30 days:** 3 devices.
- **Family, ₦10,000 for 30 days:** 6 devices.
- **VIP, ₦20,000 for 30 days:** 10 devices.

Paid plans add ad and tracker blocking and a kill switch that stops traffic if the VPN drops. Every plan uses WireGuard encryption. Pay inside the app by card or bank transfer. Invite a friend and you both get 7 free days when they pay.

## Tips
- If a site is slow, try another server.
- Use must be legal in your country and follow our [acceptable use policy](/legal/aup).
`,
    faq: [
      { q: "Is Royal-VPN free?", a: "There is a free plan for 1 device, and new accounts get a 3-day Pro trial. Pro starts at ₦1,500 a week." },
      { q: "Is Royal-VPN on the Play Store or iPhone?", a: "Download it for Android from royalmancloud.com/royal-vpn. The iPhone app is coming." },
      { q: "Does Royal-VPN keep logs?", a: "It keeps no activity logs: the sites you visit are not recorded. See the Royal-VPN privacy policy." },
    ],
  },
  {
    service: "Developers",
    slug: "how-to-get-a-cloud-vps-in-nigeria",
    keyword: "buy vps in naira",
    title: "How to get a cloud VPS (Linux server) paid in naira",
    description: "Order a Linux server with root access, 2 vCPU, 4 GB RAM and 40 GB SSD for ₦18,000 a month. Ready in about 2 minutes; how to log in with SSH.",
    page: "/vps",
    body: `
## Quick answer
Open [Cloud VPS](/vps), choose the operating system and location, add your SSH key if you have one, and pay in naira: **Cloud VPS 2 is ₦18,000 a month** for 2 vCPU, 4 GB RAM, 40 GB SSD and 20 TB of traffic. About 2 minutes after payment, your server's IP address and root password are in **My account → Servers (VPS)**, and you log in with ssh root@your-IP.

## Is a VPS right for me?
A VPS is your own Linux server: install anything. Good for apps, bots, APIs, game servers, databases and learning Linux. It is **unmanaged**: you look after the software. For WordPress or a normal business website, [managed hosting](/blog/how-to-host-a-website-or-wordpress-on-royalman-cloud) is easier.

## Step 1: Order
1. Open [Cloud VPS](/vps).
2. Choose the **Operating system**: Ubuntu 24.04, Debian 12 or Rocky 9.
3. Choose the **Location**: Nuremberg or Falkenstein (Germany), or Helsinki (Finland).
4. Choose how many months to **Pay for**.
5. Optional: under **Add my SSH key**, paste your public key (it starts with ssh-ed25519 or ssh-rsa).
6. Add it to your cart and pay by card or bank transfer.

## Step 2: Log in
1. Open **My account → Servers (VPS)**. Your server shows its **IP address**, with **Copy**.
2. Press **Show password** to see the root password.
3. On your computer, open a terminal (PowerShell on Windows) and type: ssh root@your-IP
4. Enter the password (or nothing, if you added your SSH key).

Once you change the root password on the server, press **Remove saved copy**.

## Step 3: First things to do
1. Update the system: apt update && apt upgrade (on Ubuntu or Debian).
2. Create your own user and switch password logins off once your SSH key works.
3. Turn on a firewall that allows only what you need (for example ports 22, 80 and 443).

## Power and renewal
**Restart**, **Power off** and **Power on** are in your account. We email you before each renewal. If a payment is missed, the server is switched off after 3 days (your files stay) and deleted 14 days after that. Renew and it comes back on within a minute.

Use must follow our [acceptable use policy](/legal/aup): no spam, attacks or crypto-mining.
`,
    faq: [
      { q: "How much is a VPS in naira?", a: "Cloud VPS 2 is ₦18,000 a month: 2 vCPU, 4 GB RAM, 40 GB SSD and 20 TB of traffic." },
      { q: "How fast is the VPS ready?", a: "About 2 minutes after payment. The IP address and root password appear in My account → Servers (VPS)." },
      { q: "Is the VPS managed?", a: "No. You get full root access and look after the software yourself. For a managed website, choose web hosting." },
    ],
  },
  {
    service: "Developers",
    slug: "how-to-get-a-vps-in-lagos-nigeria",
    keyword: "vps in nigeria",
    title: "How to get a VPS in Lagos, Nigeria, paid in naira",
    description: "Rent a Linux server in a Lagos data centre from ₦33,500 a month, paid in naira with no dollar card. Plans, set-up time, login and renewal.",
    page: "/vps",
    body: `
## Quick answer
Open [Cloud VPS](/vps), pick one of the **Lagos VPS** plans, choose the operating system and pay from your naira wallet. **Lagos VPS 1 is ₦33,500 a month** for 1 vCPU, 1 GB RAM and 30 GB SSD. Our team sets the server up by hand, usually within 24 hours on weekdays (up to 48 hours at weekends and on public holidays). When it's ready we email you, and the IP address and login are in **My account → Servers (VPS)**.

## Why host in Nigeria?
If the people using your app, bot or website are in Nigeria, a server in Lagos is closer to them than one in Europe or America, so pages and API calls answer faster. You also pay in naira from your Royalman Cloud wallet: no dollar card, and no surprise when the exchange rate moves.

## The Lagos plans
All prices are per month, in naira:

- **Lagos VPS 1**: 1 vCPU, 1 GB RAM, 30 GB SSD, ₦33,500
- **Lagos VPS 2**: 2 vCPU, 2 GB RAM, 40 GB SSD, ₦45,500
- **Lagos VPS 3**: 3 vCPU, 3 GB RAM, 60 GB SSD, ₦66,500
- **Lagos VPS 4**: 4 vCPU, 4 GB RAM, 80 GB SSD, ₦95,000

Need a server today, or lots of traffic? Our servers in Germany and Finland are ready about 2 minutes after you pay: see [how to get a cloud VPS](/blog/how-to-get-a-cloud-vps-in-nigeria).

## Step 1: Order
1. Open [Cloud VPS](/vps) and find the **Lagos, Nigeria** plans.
2. Choose the **Operating system**: Ubuntu 24.04, Debian 12 or Rocky 9.
3. Choose how many months to **Pay for**.
4. Add it to your cart and pay from your wallet, by card or by bank transfer.

Your server shows **Our team is setting it up** in your account until it is ready.

## Step 2: Log in
1. When the email arrives, open **My account → Servers (VPS)**. Your server shows its **IP address** and **User** (the login name).
2. Press **Show password** to see the password.
3. On your computer, open a terminal (PowerShell on Windows) and type: ssh your-login@your-IP
4. Change the password as soon as you're in, then press **Remove saved copy**.

## Step 3: First things to do
1. Update the system: apt update && apt upgrade (on Ubuntu or Debian).
2. Add your SSH key and switch password logins off.
3. Turn on a firewall that allows only what you need (for example ports 22, 80 and 443).

To restart a Lagos server, run sudo reboot on the server itself.

## Renewal
We email you 10 days before each renewal. Tick **Renew automatically from my wallet** in your account and we renew it for you, as long as there's enough in your wallet. If a payment is missed, the server is switched off after 3 days (your files stay) and deleted 14 days after that.

A VPS is **unmanaged**: you look after the software. For WordPress or a normal business website, [managed hosting](/blog/how-to-host-a-website-or-wordpress-on-royalman-cloud) is easier. Use must follow our [acceptable use policy](/legal/aup): no spam, attacks or crypto-mining.
`,
    faq: [
      { q: "Can I get a VPS hosted in Nigeria?", a: "Yes. Royalman Cloud's Lagos VPS plans run in a Lagos data centre, from ₦33,500 a month, paid in naira." },
      { q: "How long does a Lagos VPS take to set up?", a: "Usually within 24 hours on weekdays, or up to 48 hours at weekends and on public holidays. We email you when it's ready." },
      { q: "Can I pay for a Nigerian VPS without a dollar card?", a: "Yes. You pay from your naira wallet, topped up by card, bank transfer or USSD." },
    ],
  },
  {
    service: "Developers",
    slug: "how-to-create-a-postgresql-database",
    keyword: "managed postgresql nigeria",
    title: "How to create a managed PostgreSQL database for your app",
    description: "Create a PostgreSQL 16 database in one click, copy the connection string and connect over SSL. One free database; Starter from ₦3,000 a month.",
    page: "/developers",
    body: `
## Quick answer
Open **My account → Databases**, type a name such as *Shop DB* and press **Create database**. Copy the connection string straight away, save it somewhere safe and press **I've saved it**. Connect from your app with any PostgreSQL library, using sslmode=require. One small database is free; more space starts at ₦3,000 a month.

## What you get
- PostgreSQL 16, with encrypted connections.
- Backups every night, kept for 7 days. Ask support to restore one.
- Works with any PostgreSQL client or library: Node.js, Python, PHP, Prisma, Laravel and more.

## Plans
- **Free:** 1 database, 100 MB, 5 connections.
- **PostgreSQL Starter, ₦3,000 a month or ₦30,000 a year:** up to 3 databases, 2 GB in total, 20 connections each.
- **PostgreSQL Pro, ₦9,000 a month or ₦90,000 a year:** up to 10 databases, 10 GB in total, 50 connections each.

## Step 1: Create the database
1. Sign in and open **My account → Databases**.
2. Type a name, for example *Shop DB*.
3. Press **Create database**.

## Step 2: Save the password
The page shows the **Host**, **Port**, **Database & user** and the password once. Press **Copy connection string** and keep it in your app's settings (for example a DATABASE_URL environment variable), not in your code. Then press **I've saved it**.

Lost it? Press **New password**: the old one stops working, so update your app.

## Step 3: Connect from your app
Use the connection string with sslmode=require, for example:
- **Node.js:** pass it to the pg library as connectionString.
- **Python:** psycopg.connect with the same string.
- **A desktop tool** such as pgAdmin or DBeaver: enter the host, port, user and password, and set SSL to required.

## Step 4: Need more?
Need more databases or space? Choose PostgreSQL Starter or Pro on the same page and pay in the cart.

## Deleting
**Delete** removes the database and its data for good. Download what you need first.
`,
    faq: [
      { q: "Is there a free PostgreSQL database?", a: "Yes: 1 database with 100 MB and 5 connections. PostgreSQL Starter (₦3,000 a month) gives 3 databases and 2 GB." },
      { q: "Are the databases backed up?", a: "Yes, every night, kept for 7 days. Ask support to restore one." },
      { q: "Why does my connection fail?", a: "Connections must be encrypted: add sslmode=require to the connection string, and check the password is the latest one." },
    ],
  },
  {
    service: "Developers",
    slug: "how-to-run-cron-jobs-and-catch-webhooks",
    keyword: "online cron job service",
    title: "How to run cron jobs and catch webhooks without a server",
    description: "We call your URLs on a schedule (Nigeria time) and catch webhooks from Korapay, Paystack or GitHub, stored, inspectable and forwarded with retries.",
    page: "/developers",
    body: `
## Quick answer
Open **My account → Cron & webhooks**. Press **Add a job**, give it a name, the URL to call and a schedule such as 30 8 * * 1 (every Monday at 8:30, Nigeria time). For webhooks, press **Create inbox** and give its address to Korapay, Paystack, GitHub or any service: every request is stored for you to see, and can be forwarded to your server with retries.

## Scheduled jobs (cron)
A job calls a URL on your website or app on a schedule, for example to send reminders every morning or clean up old records every night.

1. Press **Add a job**.
2. Enter a **Name**, such as *Nightly backup*, and the URL, such as https://yourapp.com/cron/task.
3. Enter the schedule as minute hour day month weekday. Times are Nigeria time (WAT).
4. Optional: choose the method and add **Headers and body** (sent with POST, PUT or PATCH), for example a secret header your app checks.
5. Save. Press **Run now** to test it.

Each run is recorded with the time, the result and your app's answer.

## Schedule examples
- Every day at 7:00: 0 7 * * *
- Every Monday at 8:30: 30 8 * * 1
- Every 15 minutes (Pro): */15 * * * *
- On the 1st of every month at midnight: 0 0 1 * *

## Webhook inboxes
1. Under **Webhook inboxes**, enter a name such as *Korapay* and press **Create inbox**.
2. Press **Copy** and paste the address into the service's webhook settings.
3. Optional: enter **Forward to**, your server's address. We pass each request on, and keep retrying for hours if your server is down.
4. Open the inbox to see exactly what arrived: time, headers, query and body. Nothing yet? Use the service's "send test" button.

## Free or Pro?
- **Free:** 2 jobs, at most once an hour, 1 inbox, 3 days of history.
- **Cron & Webhooks Pro, ₦3,000 a month or ₦30,000 a year:** up to 50 jobs as often as every minute, retries and failure alerts, 10 inboxes and 30 days of history.
`,
    faq: [
      { q: "What time zone do cron jobs use?", a: "Nigeria time (WAT). A job set to 0 7 * * * runs at 7am in Nigeria." },
      { q: "Can I run a job every minute?", a: "Yes, with Cron & Webhooks Pro (₦3,000 a month). The free plan runs each job at most once an hour." },
      { q: "What happens if my server is down when a webhook arrives?", a: "The request is stored in your inbox and we keep retrying the forward for hours, so nothing is lost." },
    ],
  },
  {
    service: "Marketplace & LeadFinder",
    slug: "how-to-buy-or-sell-a-website-safely",
    keyword: "buy and sell websites nigeria",
    title: "How to buy or sell a website safely in Nigeria",
    description: "List your website for sale, or buy one with your money held by Royalman until you confirm you have it. How offers, handover, fees and disputes work.",
    page: "/marketplace",
    body: `
## Quick answer
On the [website marketplace](/marketplace), every listing is checked by our team. A buyer pays by card, bank transfer or USSD, and **Royalman holds the money**; the seller is paid only after the buyer confirms they have the website. Sellers pay a 5% fee (minimum ₦5,000) when the sale completes. Buyers pay nothing extra.

## Buying a website
1. Open the [marketplace](/marketplace) and browse or search by category.
2. Open a listing: what it does, its income and visitors (as the seller says), what it is built with and **What the buyer gets**.
3. Press **Buy now** at the asking price, or **make an offer** and press **Send offer**. The seller accepts or declines.
4. Pay. We hold the money; the seller doesn't get it yet.
5. The seller hands the website over (domain, code, hosting and logins) and marks it handed over.
6. Check everything, then press **I have the website — pay the seller** in **My account → Marketplace**.

Something wrong? Press **Something's wrong** and **Open dispute**: our team reads both sides and decides. If you neither confirm nor dispute within 3 days of the handover, the money goes to the seller, so check promptly.

Figures like visitors and income come from the seller. Ask for proof (analytics, bank statements) before you pay.

## Selling a website
1. Open **My account → Marketplace** and press **List a website for sale**.
2. Fill in the name, address, category, asking price, income and visitors per month (optional), a one-line summary, the full description, what it is built with and **What the buyer gets**.
3. Tick **Buyers can make offers below my price** if you are open to offers.
4. Send it. Our team checks every listing, usually the same day, before it shows.

When it sells, hand the website over as listed and press **I've handed it over**, saying what you did (for example "domain moved, code sent to their GitHub"). Once the buyer confirms, your money is ready to withdraw to your bank from **Payment links → Withdraw**.

## Be honest
Only list a website you own, and be truthful about income and visitors. Buyers can dispute a sale that doesn't match the listing.
`,
    faq: [
      { q: "How does the marketplace protect buyers?", a: "Royalman holds the buyer's money until they confirm they have the website. If something is wrong, they open a dispute and our team decides." },
      { q: "What does it cost to sell a website?", a: "Sellers pay 5% of the price (minimum ₦5,000) when the sale completes. Listing is free and buyers pay nothing extra." },
      { q: "How long does the buyer have to check the website?", a: "3 days after the seller marks it handed over. Without a confirmation or dispute in that time, the seller is paid." },
    ],
  },
  {
    service: "Marketplace & LeadFinder",
    slug: "how-to-find-web-design-clients-with-leadfinder-ai",
    keyword: "how to find web design clients in nigeria",
    title: "How to find web design clients with LeadFinder AI",
    description: "For web developers and agencies: get businesses whose websites need work, with the problems we found, and an AI draft to contact them yourself.",
    page: "/leadfinder",
    body: `
## Quick answer
LeadFinder AI finds businesses whose websites need work (or who have none), checks each one and gives it a score from 0 to 100 with the reasons. Apply as a developer at [LeadFinder](/leadfinder). Once approved, claim a lead in **My account → LeadFinder AI**: your first lead is free, then **₦1,000 per lead** from your wallet. You see the business's public contact details and an AI-drafted message that you edit and send yourself.

## Who can join
Web developers, programmers, app developers, SEO specialists and digital agencies. We review every application.

## Step 1: Apply
1. Sign in, confirm your email and open **My account → LeadFinder AI**.
2. Press **Apply as a developer**.
3. Say what you build, a little about you, your city and state, and a portfolio link.
4. Press **Send application**. We email you when it's approved.

## Step 2: Choose a lead
New batches are released every 3 days. Filter by industry, city or service (for example SEO), and by score: **50+ moderate**, **75+ high potential** or **90+ excellent**. Each lead shows the problems our check found (speed, SSL, mobile view, Google visibility, broken pages, no way to contact them) and the services **We'd suggest**.

Tip: link Telegram or WhatsApp in **Settings** to be told the moment a new batch is out.

## Step 3: Claim it
Press **Claim free** (your first) or **Claim** with the price shown. Most leads go to one developer only. The business's name, website and published contact details then show under **My leads**. Contact them within the time shown, or the lead goes back to other developers.

## Step 4: Contact them yourself
Open the **AI draft**: a WhatsApp message, email or proposal written from what we found. Only problems our check confirmed are in it. Edit it, then press **Open in WhatsApp** or **Open in email** and send it yourself. If they say no, stop.

## Step 5: Track it
Record each step under **Stage** (contacted, proposal, won), the price, what the client said and a **Next follow-up** date for a reminder. If a lead is wrong, press **Report a problem**; if you can't use it, **Give back**.

## What we promise, and what we don't
We only use what a business publishes openly on its own website, never private data. We never message businesses for you, and never in bulk. We can't promise a lead becomes a client: that's up to your pitch.
`,
    faq: [
      { q: "How much does a LeadFinder lead cost?", a: "Your first lead is free. After that each lead is ₦1,000 from your Royalman wallet; the price is shown before you claim." },
      { q: "Does LeadFinder contact businesses for me?", a: "No. We draft a message from what our check found; you edit it and send it yourself, one business at a time." },
      { q: "Where do the leads come from?", a: "Businesses' own public websites and the contact details they publish there. We never collect private or personal data." },
    ],
  },
  {
    service: "Done-for-you services",
    slug: "how-to-order-a-done-for-you-service",
    keyword: "business email setup cac registration nigeria",
    title: "How to order a done-for-you service (business email, CAC, logo and more)",
    description: "Let our team set things up for you: business email, CAC registration, Google Maps listing, logo and website. How to order and follow your order.",
    page: "/services",
    body: `
## Quick answer
Go to [royalmancloud.com/services](/services), choose the service, fill in the short form (business name, WhatsApp number and, if needed, your domain), press **Add to cart** and pay. Follow your order in **My account → Services**; our team messages you there and on WhatsApp.

## Popular services and prices
- **Business email setup:** ₦10,000, ready in about 2 days. info@yourbusiness, set up and working on your phone.
- **Google Maps listing:** ₦8,000, ready in about 3 days.
- **WhatsApp Business setup:** ₦10,000, ready in about a day.
- **Logo & brand pack:** ₦20,000, ready in about 4 days.
- **One-page business website:** ₦35,000, ready in about 5 days.
- **CAC Business Name registration:** ₦35,000, government fees included.
- **CAC Limited Company (Ltd) registration:** ₦120,000, government fees included.

See every service and its current price on [the services page](/services).

## Step by step
1. Open [the services page](/services) and choose a service.
2. Fill in the form. Most services ask for your **Business name** and a **WhatsApp number** we can reach you on; some also ask for the **Domain this is for**.
3. Press **Add to cart**. You can add several services and a domain to the same order.
4. Sign in (or create an account and confirm your email), then press **Place order & pay with Korapay**, or pay from your wallet.
5. Open **My account → Services** to follow it. Our team messages you on WhatsApp if we need anything from you.

## CAC registration: what to have ready
The price is one-off with government fees included. After you pay, we message you on WhatsApp to collect:
- two or three name choices, in order of preference;
- what the business does, and its address;
- for each owner or director: full name, phone, email, home address, date of birth, a valid ID (NIN slip, voter's card, driver's licence or passport), a passport photo and signature.

It is usually ready in about 7 working days for a Business Name and 14 for a Limited Company after we have your details, and the certificate comes by email. Read more on [CAC registration](/cac-registration).

## Business email: what to have ready
You need a domain, for example yourbusiness.com.ng. No domain yet? [Register one](/blog/how-to-register-a-ng-domain-name-in-nigeria) in the same order. Tell us the addresses you want (for example info@ and sales@) and we set them up and help you add them to your phone.

## Everything at once
Starting a business? [Business-in-a-box](/business-in-a-box) puts CAC registration, a .com.ng domain, a website and business email together in one order.
`,
    faq: [
      { q: "How long does CAC registration take with Royalman Cloud?", a: "Usually about 7 working days for a Business Name and 14 for a Limited Company, after we have your details. Follow it in My account → Services; the certificate comes by email." },
      { q: "Do I need a domain for business email?", a: "Yes, business email works on your own domain, such as info@yourbusiness.com.ng. You can register the domain in the same order." },
      { q: "How do I follow my order?", a: "Open My account → Services. Our team posts updates there and contacts you on the WhatsApp number you gave." },
    ],
  },
  {
    service: "Done-for-you services",
    slug: "how-to-get-a-quote-for-custom-work",
    keyword: "website design quote nigeria",
    title: "How to get a quote for custom work and pay for it",
    description: "Need something not on the services page? Ask in a support ticket, get a priced quotation, accept and pay from your wallet, and follow the work to completion.",
    page: "/services",
    body: `
## Quick answer
Open **My account → Support** and start a ticket describing what you need. Our team replies with a **quotation** on the ticket: each item, the total and how long it is valid. Press **Accept and pay** to pay from your Royalman wallet, or **Decline**. You then see the work move from **In progress** to **Completed** on the same ticket.

## Step 1: Ask for what you need
1. Sign in and open **My account → Support**.
2. Start a new ticket. Say what you want built or done, your deadline and any examples you like. The more detail, the more exact the quote.

## Step 2: Read the quotation
You get an email and see the quotation on the ticket, marked **Quotation sent · awaiting payment**:
- each item and its price, and the **Total**,
- a note from the team, such as how long it takes,
- the date it is **valid until**.

Nothing is charged until you accept. Questions about it? Reply on the ticket.

## Step 3: Accept and pay, or decline
- **Accept and pay** takes the total from your wallet. If your wallet is short, [top it up](/blog/how-to-use-your-royalman-cloud-wallet) first by card or bank transfer, then come back.
- **Decline** if it isn't right for you. You can ask for a new quote on the same ticket.

A quote that has expired can't be paid; ask the team for a new one.

## Step 4: Follow the work
The quotation shows where the job is: **Approved and paid**, **In progress**, then **Completed**, and the team posts each step on the ticket and by email. If the team cancels a job you paid for, the money goes straight back to your wallet.
`,
    faq: [
      { q: "Am I charged when I get a quote?", a: "No. You pay only if you press Accept and pay, from your Royalman wallet." },
      { q: "What if my wallet doesn't have enough?", a: "Top up your wallet by card or bank transfer, then accept the quotation." },
      { q: "What happens if a paid job is cancelled?", a: "The full amount goes back to your Royalman wallet straight away." },
    ],
  },
  {
    service: "Developers",
    slug: "how-to-generate-ai-images-with-an-api-in-nigeria",
    needs: "ai_api",
    keyword: "ai image generation api nigeria",
    title: "How to make AI images in your app with an API, paid in naira",
    description: "Send a prompt, get 1 to 4 AI pictures back. Free test key, then pay per image from a naira wallet: no dollar card, refunds for pictures not made.",
    page: "/ai-api",
    body: `
## Quick answer
Create a free Royalman Cloud account, open **My account → Developer** and make a key. Send a prompt to \`POST https://royalmancloud.com/api/v1/ai/images\` and you get 1 to 4 AI pictures back. Each picture is paid from your naira wallet: ₦15 up to 1 megapixel (1024×1024), ₦30 for larger ones. No dollar card, no monthly fee, and pictures that aren't made are refunded.

## Step 1: Get a test key (free)
1. Sign in and open **My account → Developer**. Confirm your email first if asked.
2. Choose **Test (sandbox)**, type a name like *My shop app* and press **Create key**.
3. Copy the key (it starts \`rc_test_\`). It is shown once.

A test key answers exactly like the real API, but returns a sample picture and costs nothing, so you can build and test your app first.

## Step 2: Make your first picture
\`\`\`
curl -X POST https://royalmancloud.com/api/v1/ai/images \\
  -H "Authorization: Bearer rc_test_..." \\
  -H "Idempotency-Key: first-test-0001" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt": "a bright fashion boutique in Lekki, product photo", "count": 2}'
\`\`\`
The answer has an \`images\` list with a link for each picture, the \`cost\` in kobo and your wallet balance.

## Step 3: Choose the size and format
- \`width\` and \`height\`: 128 to 2048, in steps of 64. The default is 1024×1024.
- \`count\`: 1 to 4 pictures per call.
- \`format\`: \`webp\` (smallest), \`png\` or \`jpg\`.
- \`seed\`: send the same seed and prompt again to get the same picture.

## Step 4: Go live
1. Top up your wallet by card, bank transfer or USSD.
2. Create a **Live** key in **My account → Developer** and use it in place of the test key.
3. Save each picture to your own storage: links work for 7 days.

## Good to know
- Always send an \`Idempotency-Key\`. If your app retries a request, you get the first answer back and aren't charged twice.
- A prompt the safety check refuses, or a picture that fails, isn't charged.
- Each account has a daily spending limit so a bug or a stolen key can't empty your wallet. Ask support to raise it.
- Keep live keys on your server only, never inside a phone app or website code people can download.
`,
    faq: [
      { q: "Can I pay for an AI image API in naira?", a: "Yes. The Royalman AI API is paid per image from your Royalman Cloud wallet, topped up by card, bank transfer or USSD. No dollar card needed." },
      { q: "Is there a free way to test it?", a: "Yes. A test key (rc_test_…) answers like the real API with a sample picture and costs nothing." },
      { q: "Can I use the pictures commercially?", a: "Yes. The FLUX.1 [schnell] model is open source under the Apache 2.0 licence, which allows commercial use." },
    ],
  },
];
