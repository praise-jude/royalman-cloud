import Link from "next/link";
import { Info } from "@/components/info";
export const metadata = { title: "Deploy your website from GitHub", description: "Connect a GitHub repository to your Royalman Cloud hosting: every push goes live by itself, private repositories included." };
export default function Page() {
  return (
    <Info title="Deploy your website from GitHub" lead="Connect a GitHub repository to a website on your hosting plan. Every time you push, the website updates by itself.">
      <h2>Before you start</h2>
      <ul>
        <li>You need a <Link href="/hosting">hosting plan</Link>: the GitHub option is in your hosting panel, next to each website.</li>
        <li>HTML, CSS, JavaScript and PHP sites work as they are. For React, Vue or other apps that need a build, build them on your computer and commit the built folder (for example <code>dist</code> or <code>build</code>).</li>
      </ul>

      <h2 id="connect">Connect your repository</h2>
      <ol>
        <li>Log in and open <Link href="/account/hosting">My account → Hosting</Link>.</li>
        <li>Under <b>Your websites</b>, press <b>Deploy from GitHub</b> next to the website.</li>
        <li>Fill in the form:
          <ul>
            <li><b>Repository</b>: your GitHub project as <code>name/project</code> or its link, for example <code>https://github.com/ada/my-shop</code>.</li>
            <li><b>Branch</b>: usually <code>main</code>.</li>
            <li><b>Folder</b>: leave it empty to publish the whole repository, or enter the folder with your built site, such as <code>dist</code> or <code>build</code>.</li>
          </ul>
        </li>
        <li>If the repository is private, tick <b>It&apos;s a private repository</b> and paste a GitHub token (see below).</li>
        <li>Press <b>Connect and deploy</b>. Your website is live in about a minute.</li>
      </ol>

      <h2 id="token">Private repository: make a read-only token</h2>
      <ol>
        <li>On GitHub, open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">Settings → Developer settings → Fine-grained tokens → Generate new token</a>.</li>
        <li>Under <b>Repository access</b>, choose <b>Only select repositories</b> and pick just this repository.</li>
        <li>Under <b>Repository permissions</b>, set <b>Contents</b> to <b>Read-only</b>. Nothing else is needed.</li>
        <li>Generate it, copy the token (it starts with <code>github_pat_</code>) and paste it into the form.</li>
      </ol>
      <p>We keep the token encrypted and only use it to read your code. It is never shown again, not even to you. When it expires, press <b>Change</b> and paste a new one.</p>

      <h2 id="updates">After that: push and it goes live</h2>
      <p>Every time you push to the branch, the website updates by itself within about 3 minutes. The panel shows which commit is live.</p>
      <p><b>To make it instant</b>: in the panel, open <b>Make it instant</b> under the GitHub box and copy the link shown there. In GitHub, open your repository → <b>Settings → Webhooks → Add webhook</b>, paste the link as the <b>Payload URL</b> and save (leave everything else as it is).</p>
      <p>Turned automatic deploys off? Press <b>Deploy now</b> after you push.</p>

      <h2 id="good-to-know">Good to know</h2>
      <ul>
        <li><b>Connecting replaces whatever is in the website&apos;s folder</b> with the files from GitHub. If there&apos;s something there to keep, press <b>Back up now</b> in the panel first.</li>
        <li><b>If a push breaks the deploy</b>, the website keeps the last version that worked, and we email you what went wrong. Fix it and push again, or press <b>Deploy now</b> to retry.</li>
        <li><b>Disconnect</b> stops the updates and leaves the website as it is.</li>
        <li>It isn&apos;t available on websites running <Link href="/hosting/wordpress">WordPress</Link>.</li>
        <li>A repository can be up to 1 GB.</li>
      </ul>
      <p><Link href="/hosting" className="btn primary">See hosting plans</Link> <Link href="/account/hosting" className="btn">Open my hosting</Link></p>
      <p>Still stuck? <Link href="/contact">Contact support</Link>.</p>
    </Info>
  );
}
