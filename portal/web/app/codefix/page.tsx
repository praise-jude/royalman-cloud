import Link from "next/link";
import { Info } from "@/components/info";
import { CodeFixOpen } from "./open";

export const metadata = {
  title: "CodeFix: AI code repair for PHP, JavaScript, Python and WordPress",
  description: "Paste your code and the error. CodeFix finds the problem, shows the fixed code line by line and how to test it. Works on the web, in VS Code, in Chrome and on GitHub, in every programming language.",
};

export default function Page() {
  return (
    <Info title="Royalman CodeFix" badge="New" lead="Paste your code and the error message. CodeFix finds the problem, gives you the corrected code with every change shown, and tells you how to test it. For business owners, developers and students.">
      <CodeFixOpen />
      <h2>What it does</h2>
      <ul>
        <li><b>Fixes code in every language</b>: PHP, JavaScript, TypeScript, Python, HTML and CSS, SQL, Java, C#, Go, Rust, Dart and Flutter, Kotlin, Swift, React, Laravel, Django, WordPress and more.</li>
        <li><b>Shows every change</b>: a before and after of only the lines that changed, so you see exactly what was wrong. Copy or download the fixed file.</li>
        <li><b>Teach me</b>: for students and anyone learning, it also explains why the code broke and the rule to remember next time.</li>
        <li><b>Design</b>: builds new pages or makes yours look professional, in your own framework and colours, good on phones and usable by everyone.</li>
        <li><b>Remembers your project</b>: it keeps short notes about your framework and style and uses them next time. You can see and delete them.</li>
        <li><b>My website</b>: say what&apos;s wrong with your website (a blank page, a database error, a broken form). CodeFix checks the website, then gives you the exact steps for your hosting or WordPress.</li>
        <li><b>Follow-ups</b>: still not working? Tell it what happened and it carries on from where it stopped.</li>
      </ul>
      <h2>Where it works</h2>
      <ul>
        <li><b>On the website</b>: paste code or upload files from your phone or computer.</li>
        <li><b>In VS Code</b>: a CodeFix chat in the side bar. Open the file, say what&apos;s wrong and apply the fix in one click. <a href="https://marketplace.visualstudio.com/items?itemName=royalmancloud.royalman-codefix" target="_blank" rel="noopener noreferrer">Get the extension</a> (free; or search Royalman CodeFix in VS Code&apos;s Extensions).</li>
        <li><b>In Chrome</b>: a CodeFix panel beside any website. It reads the page you&apos;re on (its code, broken pictures and errors), fixes it, and lets you try the fix on the page straight away. Point at any part of the page to change it, check how it looks on phones and how fast it loads, or check several pages at once and download every fix in one zip. Right-click code on any page to fix it.</li>
        <li><b>On GitHub</b>: pick the files in your repository and CodeFix opens a pull request with the fix on a new branch. Your main branch isn&apos;t touched until you merge it.</li>
      </ul>
      <h2>Safe by design</h2>
      <ul>
        <li>Passwords, API keys and tokens in your code are replaced with placeholders before the AI sees them, and put back in the answer.</li>
        <li>You stay in control. Nothing is changed on your website or GitHub until you apply it; in VS Code, CodeFix writes into your files by itself only if you switch on Edit automatically (Ctrl+Z undoes each change).</li>
        <li>CodeFix says how sure it is of each fix, and how to test it before you use it.</li>
      </ul>
      <p>Step by step: <Link href="/blog/how-to-fix-code-errors-with-ai-codefix">how to fix code errors with CodeFix</Link>. Privacy: <Link href="/legal/codefix-privacy">CodeFix privacy policy</Link>.</p>
    </Info>
  );
}
