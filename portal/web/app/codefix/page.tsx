import Link from "next/link";
import { Info } from "@/components/info";
import { CodeFixOpen } from "./open";

const BASE = "https://royalmancloud.com";
const VSCODE = "https://marketplace.visualstudio.com/items?itemName=royalmancloud.royalman-codefix";
const CHROME = "https://chromewebstore.google.com/detail/royalman-codefix/bomhjlgchmmhhnegglglohmijgepoaih";
// The Windows app installer, a GitHub Release (downloaded from GitHub, so it costs our server nothing). Empty = "opens soon".
const WINDOWS = "https://github.com/praise-jude/royalman-cloud/releases/download/codefix-desktop-v0.2.1/Royalman-CodeFix-Setup-0.2.1.exe";

export const metadata = {
  title: "CodeFix: free AI coding assistant to fix code errors in any language (VS Code, Chrome, web)",
  description: "Paste your code and the error, or chat in VS Code. CodeFix finds the real cause, fixes it with every change shown, builds features and whole apps step by step, checks its own changes and reads your terminal. PHP, JavaScript, Python, WordPress and more. Free to start.",
  keywords: ["AI coding assistant", "fix code errors with AI", "AI code fixer", "free AI coding assistant", "VS Code AI extension", "AI for PHP JavaScript Python", "fix WordPress errors", "AI coding assistant Nigeria", "debug code online"],
  alternates: { canonical: `${BASE}/codefix` },
  openGraph: { title: "Royalman CodeFix: AI coding assistant", description: "Fix code errors, build features and whole apps, in every language. On the web, in VS Code, in Chrome and on GitHub.", url: `${BASE}/codefix`, type: "website", images: [{ url: "/og-image.png", width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image", title: "Royalman CodeFix: AI coding assistant", description: "Fix code errors, build features and whole apps, in every language. Free to start.", images: ["/og-image.png"] },
};

// Answers people search for; shown on the page and given to Google and AI assistants as an FAQ.
const FAQ: [string, string][] = [
  ["Is CodeFix free?", "Yes, to start. Every Royalman Cloud account gets free repairs and AI tokens each day, plus a one-time gift of extra tokens. Student and Pro plans give much more each day; the prices are on this page."],
  ["How do I fix a code error with AI?", "Open CodeFix, paste the code and the error message (or open the file in VS Code), and press Send. CodeFix explains the real cause in plain words, gives the corrected code with only the changed lines shown, and tells you how to test it."],
  ["Which programming languages does CodeFix know?", "Every common one: PHP, JavaScript, TypeScript, Python, HTML and CSS, SQL, Java, C#, Go, Rust, Dart and Flutter, Kotlin, Swift, and frameworks like React, Next.js, Laravel, Django, Express and WordPress. It finds the language from the code by itself."],
  ["Does CodeFix work in VS Code?", "Yes. Install Royalman CodeFix from the VS Code Marketplace. It opens as a chat in the side bar, reads the open file and your project's file list, writes changes into your files (you choose: ask first or edit automatically), runs commands in the terminal when you press Run and opens your app's preview inside VS Code."],
  ["Can CodeFix build a whole app or website?", "Yes. Describe what you want and it recommends a simple way to build it, shows its plan (the files it will write), writes each file and carries on step by step until the job is done. When a request is unclear it asks one short question first."],
  ["What if CodeFix's change breaks something?", "In VS Code, CodeFix checks every change it makes: it looks at the errors VS Code reports in that file before and after. If its change added an error, it says so, fixes it by itself in Edit automatically mode or offers Fix them, and Undo my change puts the file back as it was."],
  ["Can CodeFix design screens, read screenshots and test with real users?", "Yes. In Design it builds pages, app screens, logos, flyers and more, and can give you the design as an SVG file that Figma, Adobe XD, Illustrator and Canva open with every layer editable. You can paste up to 3 screenshots or photos in a message (an error on screen, a design to copy, a page to improve) and CodeFix looks at them. Under Test with people you write tasks, share a link, and real customers try your website: you see who managed each task, how easy it was, how long it took and what they said, and CodeFix sums up what to fix first."],
  ["Is my code safe with CodeFix?", "Passwords, API keys and tokens in your code are replaced with placeholders before the AI sees them and put back in the answer. Nothing changes on your website or GitHub until you apply it. You can see and delete what CodeFix remembers about your projects."],
  ["Can CodeFix fix my WordPress website?", "Yes. Say what's wrong (a blank page, a database error, a broken form) and CodeFix checks the website with our Website Doctor, then gives the exact steps for WordPress or your hosting, or the fixed code."],
];
const LD = [
  { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Royalman CodeFix", applicationCategory: "DeveloperApplication", operatingSystem: "Web, Windows, macOS, Linux (VS Code), Chrome",
    description: "AI coding assistant that finds and fixes code errors, builds features and whole apps, checks its own changes and reads the terminal, in every programming language.",
    url: `${BASE}/codefix`, downloadUrl: [VSCODE, CHROME, WINDOWS], offers: { "@type": "Offer", price: "0", priceCurrency: "NGN", description: "Free daily allowance with a Royalman Cloud account" },
    publisher: { "@type": "Organization", name: "Royalman Cloud", url: BASE } },
];

export default function Page() {
  return (
    <Info title="Royalman CodeFix" badge="New" lead="An AI coding assistant that works next to you. Paste your code and the error, or chat in VS Code: CodeFix finds the real cause, fixes it with every change shown, builds new features and whole apps step by step, and checks its own work. For developers, students and business owners.">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LD).replace(/</g, "\\u003c") }} />
      <CodeFixOpen />
      <h2>Start free in 3 steps</h2>
      <ol>
        <li><Link href="/register">Create a free Royalman Cloud account</Link> (or <Link href="/login">sign in</Link>). You get free repairs every day and a welcome gift of extra AI tokens. No card needed.</li>
        <li>Choose where you code: <Link href="/account/codefix">on the website</Link>, <a href={VSCODE} target="_blank" rel="noopener noreferrer">in VS Code</a> or <a href={CHROME} target="_blank" rel="noopener noreferrer">in Chrome</a>.</li>
        <li>Paste your code and the error, or just say what you want built, and press Send.</li>
      </ol>
      <h2>What it does</h2>
      <ul>
        <li><b>Fixes code in every language</b>: PHP, JavaScript, TypeScript, Python, HTML and CSS, SQL, Java, C#, Go, Rust, Dart and Flutter, Kotlin, Swift, React, Laravel, Django, WordPress and more.</li>
        <li><b>Shows every change</b>: a before and after of only the lines that changed, so you see exactly what was wrong. Copy or download the fixed file.</li>
        <li><b>Builds with a plan</b>: describe an app, a website or a feature. CodeFix shows the files it will write, writes each one (&quot;2 of 3&quot;), then tells you honestly what it made and what is still to do, and carries on.</li>
        <li><b>Asks when it matters</b>: when a request is unclear, one short question with answers to press, instead of guessing.</li>
        <li><b>Teach me</b>: for students and anyone learning, it also explains why the code broke and the rule to remember next time.</li>
        <li><b>Design</b>: builds new pages or makes yours look professional, in your own framework and colours, good on phones and usable by everyone.</li>
        <li><b>Remembers each project</b>: its folders, how it starts and its framework, so commands and paths are right next time. You can see and delete the notes.</li>
        <li><b>My website</b>: say what&apos;s wrong with your website (a blank page, a database error, a broken form). CodeFix checks the website, then gives you the exact steps for your hosting or WordPress.</li>
        <li><b>Looks things up</b>: for new library versions and unfamiliar errors it searches Google and lists the pages it used.</li>
      </ul>
      <h2>In VS Code: a coding partner in your editor</h2>
      <ul>
        <li><b>Chat in the side bar</b>, with the open file and your project&apos;s file list; it asks for the files it needs.</li>
        <li><b>Watch it work</b>: the files it read, its plan and each file as it writes it, with the seconds and tokens counting.</li>
        <li><b>Checks its own work</b>: after every change it looks for new errors in that file. If it broke something it says so and fixes it, and <b>Undo my change</b> puts the file back.</li>
        <li><b>Reads your terminal</b>: when <code>npm run dev</code> or a build fails, even while it is still running, CodeFix sees the error and offers the fix.</li>
        <li><b>Runs and previews</b>: ▶ Run sends its commands to a terminal in the right folder and shows each one as a step (Running, then Done or Failed, with the time and the output). Open preview shows your app inside VS Code once it is running.</li>
        <li><b>Type /</b> for every command: /fix, /teach, /design, /run, /preview, /problems, /usage and more.</li>
      </ul>
      <p><a className="btn" href={VSCODE} target="_blank" rel="noopener noreferrer">Get CodeFix for VS Code</a> <span className="small">Free, or search &quot;Royalman CodeFix&quot; in VS Code&apos;s Extensions.</span></p>
      <p><a className="btn" href={CHROME} target="_blank" rel="noopener noreferrer">Add CodeFix to Chrome</a> <span className="small">Free from the Chrome Web Store. Works in Chrome, Edge and Brave.</span></p>
      <h2>On Windows: CodeFix works your computer for you</h2>
      <ul>
        <li><b>The CodeFix chat in its own window</b>, signed in with your Royalman Cloud account in one click.</li>
        <li><b>Do it on my computer</b> (CodeFix Student and Pro): say what you want done, like &quot;open my project in VS Code and run it&quot; or &quot;make a folder called Invoices on the Desktop&quot;. CodeFix looks at your screen and uses the mouse and keyboard one step at a time, while you watch each step in a timeline.</li>
        <li><b>You stay in charge</b>: you allow each job first, an orange frame shows while CodeFix works, and <b>Esc</b> or <b>Stop</b> ends it at once. It never types passwords, PINs, codes, card or bank numbers, and it asks before deleting, sending, paying, installing or changing settings.</li>
      </ul>
      {WINDOWS ? (
        <>
          <p><a className="btn" href={WINDOWS}>Download CodeFix for Windows</a> <span className="small">Windows 10 and 11, free to install.</span></p>
          <p className="small">Windows may show &quot;Windows protected your PC&quot; the first time, because the app is new. Press <b>More info</b>, then <b>Run anyway</b>. The app only talks to royalmancloud.com.</p>
        </>
      ) : <p className="small">The Windows app download opens soon.</p>}
      <h2>Where it works</h2>
      <ul>
        <li><b>On the website</b>: paste code or upload files from your phone or computer. On a phone, install CodeFix as an app.</li>
        <li><b>In VS Code</b>: everything above.</li>
        <li><b>On Windows</b>: the CodeFix app, which can also work your computer for you on Student and Pro.</li>
        <li><b>In Chrome</b>: a CodeFix panel beside any website. It reads the page you&apos;re on (its code, broken pictures and errors), fixes it, and lets you try the fix on the page straight away. Ask it in plain words to mute a tab, open a site or find a Chrome setting and it does it.</li>
        <li><b>On GitHub</b>: pick the files in your repository and CodeFix opens a pull request with the fix on a new branch. Your main branch isn&apos;t touched until you merge it.</li>
      </ul>
      <h2>Safe by design</h2>
      <ul>
        <li>Passwords, API keys and tokens in your code are replaced with placeholders before the AI sees them, and put back in the answer.</li>
        <li>You stay in control. Nothing is changed on your website or GitHub until you apply it; in VS Code, CodeFix writes into your files by itself only if you switch on Edit automatically (Ctrl+Z undoes each change).</li>
        <li>CodeFix says how sure it is of each fix, and never claims success when its change added errors. When a fix doesn&apos;t work, it says so plainly and tries a different way.</li>
        <li>Press <b>It worked</b> under an answer and CodeFix remembers what fixed it. You can switch off sharing on your Memory tab.</li>
      </ul>
      <h2>Questions people ask</h2>
      {FAQ.map(([q, a]) => <details key={q}><summary><b>{q}</b></summary><p>{a}</p></details>)}
      <p>Step by step: <Link href="/blog/how-to-fix-code-errors-with-ai-codefix">how to fix code errors with CodeFix</Link>. Privacy: <Link href="/legal/codefix-privacy">CodeFix privacy policy</Link>. Real numbers: <Link href="/codefix/results">CodeFix results, live</Link>.</p>
    </Info>
  );
}
