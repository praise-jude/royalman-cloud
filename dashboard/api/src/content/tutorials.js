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
- **Google, links & mobile (SEO):** title, description, headings, structured data, sitemap, broken links, phones.
- **AI answers (GEO & AEO):** whether ChatGPT, Gemini and other assistants can read your website and recommend you.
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

## Step 3 (optional): Make it yours
Add these to the line if you like:
- **data-color="#1f6feb"** for the bubble colour,
- **data-label="Chat with us"** for the text on hover,
- **data-position="left"** to put the bubble on the left.

## Free or Chatbot Pro?
- **Free:** up to 300 website chat messages a month, with a small "Powered by Royalman Cloud" line. Above that, visitors are sent to your WhatsApp and we email you once that month.
- **Chatbot Pro (₦5,000 a month or ₦50,000 a year):** no monthly limit, up to 1,000 replies a day, and no "Powered by" line. Order it in **My account → Shop assistant**.

Your Royalman shop page stays free either way. The payment link fee applies to money paid online.
`,
    faq: [
      { q: "Does the chatbot work on WordPress?", a: "Yes. Paste the one line in your theme's footer scripts setting, or in a header-and-footer plugin." },
      { q: "How much does the website chatbot cost?", a: "It is free for up to 300 website messages a month. Chatbot Pro is ₦5,000 a month or ₦50,000 a year, with no monthly limit and no \"Powered by\" line." },
      { q: "Can customers pay through the chatbot?", a: "Yes. When they order, payment opens Korapay in a new tab and the money goes to your Royalman wallet." },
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
- Pay for renewals, domains, numbers, SMS and more in one tap.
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
      { q: "Can I use wallet money for any order?", a: "Yes, for renewals, domains, numbers, SMS, services and more. Wallet top-ups themselves are paid by card or transfer." },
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
];
