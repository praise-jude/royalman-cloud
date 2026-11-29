import Link from "next/link";
import { Info } from "@/components/info";
export const metadata = { title: "Deploy your website from GitHub", description: "Connect a GitHub repository to your Royalman Cloud hosting: we build it, every push goes live by itself, with one-click rollback, deploy logs, secret keys and preview links." };
export default function Page() {
  return (
    <Info title="Deploy your website from GitHub" lead="Connect a GitHub repository to a website on your hosting plan. We build it and put it live, and every push updates it by itself.">
      <h2>What you get</h2>
      <ul>
        <li><b>Builds on our servers</b>: we run <code>npm</code>, <code>pnpm</code> or <code>yarn</code> (and <code>pip</code> for Python), so you push your source code, not a built folder.</li>
        <li><b>Websites and apps</b>: plain HTML and PHP, React, Vue, Vite, Astro, Angular and other built sites are served as files. Next.js, Nuxt, SvelteKit, Express, NestJS, Flask, FastAPI and Django run as an app.</li>
        <li><b>Deploy history and one-click rollback</b>: the newest 3 versions are kept, so you can put an earlier one back in seconds.</li>
        <li><b>Deploy logs</b>: see exactly what happened during each install and build, and your app&apos;s own output.</li>
        <li><b>Secret keys</b> (environment variables) for your build and app, stored encrypted.</li>
        <li><b>Preview links</b>: every other branch gets its own address to try changes before they go live.</li>
        <li><b>Global CDN</b>: one switch and Cloudflare serves your website from servers near your visitors, everywhere in the world — cleared by itself on every deploy.</li>
      </ul>

      <h2 id="connect">Connect your repository</h2>
      <ol>
        <li>You need a <Link href="/hosting">hosting plan</Link>. Log in and open <Link href="/account/hosting">My account → Hosting</Link>.</li>
        <li>Under <b>Your websites</b>, press <b>Deploy from GitHub</b> next to the website.</li>
        <li>Enter your <b>repository</b> (<code>name/project</code> or its link, e.g. <code>https://github.com/ada/my-shop</code>) and the <b>branch</b> (usually <code>main</code>).</li>
        <li>If the repository is private, tick <b>It&apos;s a private repository</b> and paste a GitHub token (see below).</li>
        <li>Press <b>Connect and deploy</b>. We work out what your project needs, build it and put it live, usually in 1 to 5 minutes.</li>
      </ol>
      <p>Most projects need nothing more. If yours is unusual, open <b>Build settings</b> and enter the install, build or start command, or the folder your build makes (e.g. <code>dist</code>).</p>

      <h2 id="token">Private repository: make a read-only token</h2>
      <ol>
        <li>On GitHub, open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">Settings → Developer settings → Fine-grained tokens → Generate new token</a>.</li>
        <li>Under <b>Repository access</b>, choose <b>Only select repositories</b> and pick just this repository.</li>
        <li>Under <b>Repository permissions</b>, set <b>Contents</b> to <b>Read-only</b>. Nothing else is needed.</li>
        <li>Generate it, copy the token (it starts with <code>github_pat_</code>) and paste it into the form.</li>
      </ol>
      <p>We keep the token encrypted and only use it to read your code. When it expires, open <b>Settings</b> and paste a new one.</p>

      <h2 id="apps">Apps (Node.js and Python)</h2>
      <ul>
        <li>Your app must listen on the port in the <code>PORT</code> environment variable. We set it, and Next.js and Nuxt use it by themselves. In Express: <code>app.listen(process.env.PORT)</code>.</li>
        <li>We start it with your <code>start</code> script, a <code>Procfile</code> (<code>web: …</code>), or the usual command for your framework. You can set your own in Build settings.</li>
        <li>If a new version doesn&apos;t start, the one before it keeps running, and the deploy log shows the app&apos;s error.</li>
        <li>Apps get your plan&apos;s memory and CPU and restart by themselves if they stop. Choose <b>App output</b> under Logs to see what yours prints.</li>
        <li>Files your app writes are replaced on each deploy. Keep data in a database.</li>
      </ul>

      <h2 id="keys">Secret keys</h2>
      <p>Open <b>Secret keys</b> under the GitHub box and add a name and value, such as <code>DATABASE_URL</code> or <code>VITE_API_URL</code>. They are passed to your build and your app. Values are never shown again. A change applies from the next deploy, so press <b>Deploy now</b>.</p>

      <h2 id="updates">Pushes, history and rollback</h2>
      <ul>
        <li>Every push to your branch goes live within about 3 minutes. To make it instant, open <b>Make it instant</b>, copy the link and add it in GitHub under your repository → <b>Settings → Webhooks → Add webhook</b> as the <b>Payload URL</b>.</li>
        <li><b>Deploys</b> lists every deploy with its commit, time and log. Press <b>Roll back to this</b> on an earlier version to put it back live. Your next push goes live as usual.</li>
        <li>If a push breaks the build, the website keeps the last version that worked, and we email you what went wrong.</li>
      </ul>

      <h2 id="previews">Preview links</h2>
      <p>Tick <b>Preview link for every other branch</b> in Settings. Each branch you push (up to 5) gets its own address, like <code>my-feature--abc123.royalmancloud.com</code>, that updates on every push and goes away when you delete the branch. Previews are for websites that build to files (React, Vue, Astro…), and search engines don&apos;t index them.</p>

      <h2 id="cdn">Global CDN</h2>
      <p>Under each website in your hosting panel, press <b>Turn on</b> next to <b>Global CDN</b> and choose how long pages are kept (1 minute to 1 day). Cloudflare then answers your visitors from a server near them, in Lagos, London, New York or anywhere else. It&apos;s free on every plan.</p>
      <ul>
        <li>The cache is cleared by itself on every deploy. After uploading files by SFTP, press <b>Clear cache</b>.</li>
        <li>PHP pages, WordPress pages and its admin always come fresh, so forms, carts and logins keep working. Apps decide for themselves (Next.js static pages are kept).</li>
      </ul>

      <h2 id="good-to-know">Good to know</h2>
      <ul>
        <li><b>Connecting replaces whatever is in the website&apos;s folder</b>. If there&apos;s something to keep, press <b>Back up now</b> in the panel first.</li>
        <li>Builds get 15 minutes and 1.5 GB of memory. A repository can be up to 1 GB, and a built app up to 2 GB.</li>
        <li><b>Disconnect</b> stops the updates and leaves the website as it is.</li>
        <li>It isn&apos;t available on websites running <Link href="/hosting/wordpress">WordPress</Link>.</li>
      </ul>
      <p><Link href="/hosting" className="btn primary">See hosting plans</Link> <Link href="/account/hosting" className="btn">Open my hosting</Link></p>
      <p>Still stuck? <Link href="/contact">Contact support</Link>.</p>
    </Info>
  );
}
