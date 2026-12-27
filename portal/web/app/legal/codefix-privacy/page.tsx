import { Info } from "@/components/info";

export const metadata = {
  title: "Royalman CodeFix privacy policy",
  description: "What CodeFix (website, VS Code, Chrome and GitHub) sends, stores and never keeps, and how to delete it.",
};

export default function Page() {
  return (
    <Info title="Royalman CodeFix privacy policy" lead="Royalman CodeFix is run by Royalman Digital Concepts (CAC BN 8040965), Nigeria. It covers CodeFix on royalmancloud.com, the VS Code extension, the Chrome extension and the GitHub connection. In short: CodeFix only sees the code and pages you send it, hides passwords and keys before the AI sees them, and never sells your data.">
      <h2>What CodeFix receives</h2>
      <ul>
        <li><b>What you send:</b> your question, error messages, and the code or files you paste, upload, attach or choose.</li>
        <li><b>In VS Code:</b> the open file (you can leave it out), files you add, files CodeFix asks for from your project, VS Code&apos;s error messages for those files, and the <i>names</i> of your project&apos;s files (not their contents) so it understands the project.</li>
        <li><b>In Chrome:</b> code you select and send with a right-click, files you add, and — only when you press <b>📄 Read this page</b> or ask a question while a website is open — that page&apos;s address, HTML, images and files that failed to load, and JavaScript errors on it. <b>🎯 Point &amp; fix</b> sends the part of the page you click (its HTML and styles). <b>📱 Phone view</b> opens the page in a phone-size window and sends what it measured there; the picture of that window stays on your computer. <b>⚡ Speed</b> sends the page&apos;s load times and file sizes. <b>🗂 Whole site</b> also reads a few other pages of the same website and checks its links, the way a visitor would (without your cookies or logins). <b>🌐 Check site</b> sends only the website&apos;s address. The extension doesn&apos;t read pages in the background, doesn&apos;t record your browsing history, and doesn&apos;t read pages you don&apos;t ask about.</li>
        <li><b>On GitHub:</b> the files you tick in the repository you choose, read with the token you give.</li>
      </ul>

      <h2>Passwords and keys are hidden</h2>
      <p>Before anything goes to the AI, CodeFix replaces passwords, API keys, tokens, private keys and passwords in database addresses with placeholders, and puts them back only in the answer you get. Even so, please don&apos;t send live passwords.</p>

      <h2>Who processes it</h2>
      <p>The answer is written by an AI model run by one of these providers, depending on which is available at the time: Anthropic (Claude), Google (Gemini) or Groq. Your request (with secrets hidden) is sent to that provider only to produce the answer. On free AI plans the provider may keep and use what it receives to improve its services under its own terms, so don&apos;t send code you are not allowed to share. When CodeFix needs to look something up, it sends a few short search words (for example an error message or a framework version, never your code, passwords or personal details) to Google through Serper.dev; the search words and the sources it used are shown with the answer. Payments are handled by our payment providers; we never see card details.</p>

      <h2>What we store</h2>
      <ul>
        <li><b>Your conversations:</b> the questions, code and answers of each repair, so you can read them again and continue them. They stay until you delete them (<b>Delete</b> next to each repair in My account → CodeFix).</li>
        <li><b>Memory:</b> short notes CodeFix keeps about your projects (like &ldquo;Laravel 10 app&rdquo; or &ldquo;uses Tailwind&rdquo;) to answer better next time — never passwords, keys, emails, phone numbers or code. See and delete them in My account → CodeFix → <b>Memory</b>.</li>
        <li><b>Lessons from fixes that worked:</b> when you press <b>It worked</b> on an answer, CodeFix writes a one- or two-sentence lesson in general words (the kind of problem and what fixed it) and uses it as a hint for other CodeFix users with the same problem. It is written from your question and the answer only, never your files, and is kept only if it contains no code, file paths, names, emails, phone numbers, web addresses or keys. Nobody can see who a lesson came from. Switch sharing off in My account → CodeFix → <b>Memory</b>; the lessons you gave are then deleted.</li>
        <li><b>Daily count:</b> how many repairs you made each day, for your plan&apos;s allowance.</li>
        <li><b>Connected editors:</b> each VS Code or Chrome key is stored only as a one-way hash, with its name and when it was last used. Remove a key in My account → CodeFix → VS Code and that editor stops working at once. The Chrome extension keeps its key in Chrome&apos;s storage on your computer; <b>Sign out</b> in the panel, or removing the extension, deletes it there.</li>
        <li><b>GitHub:</b> your GitHub token is stored encrypted and used only for the repositories and actions you choose (reading files and opening pull requests). Disconnect it any time on the GitHub tab.</li>
        <li><b>Website requests:</b> like any website, our servers keep standard request logs (IP address, time, address) for up to 30 days for security.</li>
      </ul>

      <h2>What CodeFix never does</h2>
      <ul>
        <li>It never changes your files, website or GitHub by itself: you apply a fix, or merge a pull request, yourself. In Chrome, <b>▶ Try it on the page</b> changes only what your browser shows until you reload.</li>
        <li>It doesn&apos;t sell your data, show you ads, or use your code to advertise to you.</li>
        <li>The VS Code and Chrome keys can only ask for repairs: they can&apos;t open your account, pay or change anything else.</li>
      </ul>

      <h2 id="delete">Deleting your data</h2>
      <ul>
        <li>Delete a conversation, a memory note or all memory in My account → CodeFix.</li>
        <li>Stop sharing lessons from your fixes (and delete those you shared) in My account → CodeFix → Memory.</li>
        <li>Remove VS Code or Chrome keys, and disconnect GitHub, in My account → CodeFix.</li>
        <li>To delete everything, write to <a href="mailto:info@royalmancloud.com?subject=Delete%20my%20CodeFix%20data">info@royalmancloud.com</a> from your account email; we delete it within 7 days.</li>
      </ul>

      <h2>Children</h2>
      <p>CodeFix isn&apos;t meant for children under 13. Students under 18 should use it with a parent&apos;s or school&apos;s permission.</p>

      <h2>Contact</h2>
      <p>Questions about privacy: <a href="mailto:info@royalmancloud.com">info@royalmancloud.com</a>. We will update this page if anything changes; the date below shows the latest version.</p>
      <p className="small muted">Last updated 27 December 2026.</p>
    </Info>
  );
}
