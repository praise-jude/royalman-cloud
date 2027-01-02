# Royalman CodeFix for VS Code

Chat with AI that fixes your code, right inside VS Code.

1. Click the **CodeFix** icon (**</>**) on the left side of VS Code.
2. Press **Sign in with Royalman Cloud**. Your browser opens: sign in (or create a free account), press **Connect VS Code**, and allow it to open VS Code.
3. Open the file with the problem, type what's wrong in the CodeFix chat (or just press **Send**), and press **Apply fix**. Ctrl+Z undoes it.

- Press **+** to add more files: search and tick files from your project, or browse your computer. The **×** on the open file leaves it out.
- Ask about your project too, like "what does this app do?" or "continue fixing the login" — CodeFix sees your project's file names, opens the files it needs by itself, and then answers.
- **⚠ Fix all problems** appears when VS Code shows errors in your files: one press sends every file with errors to CodeFix.
- **Manual / Auto**: Manual waits for you to press **Apply fix**; Auto puts the fix in your file straight away (Ctrl+Z undoes it).
- **🎤 Voice**: press the microphone, then **Windows + H** (Mac: **Fn** twice) and talk instead of typing.
- A timer shows how long CodeFix has been working.
- **Show changes** puts your code and the fix side by side.
- **Fix and teach me** also explains why the code broke, for students and anyone learning.
- **Types its answer live**: you watch the words appear as CodeFix writes them, with the seconds and tokens counting, and "Writing app/src/Login.tsx" while it writes a file.
- **Usage, like Claude Code**: the box shows repairs left and how much of today's AI tokens you've used. **/usage** shows the details, the gift tokens left and when it all resets. CodeFix tells you at 80% and when the tokens run out.
- **/ commands**: type **/** in the box and a menu shows every command with what it does: /fix, /teach, /design, /auto, /ask, /new, /continue, /stop, /files, /picture, /figma, /terminal, /run <command>, /preview, /problems, /usage, /plan, /memory, /update, /signout and /help. Arrow keys choose, Enter runs, Esc closes.
- **▶ Run and 🌐 Open preview**: commands in an answer get a Run button (they go to a CodeFix terminal in the right folder; commands that can delete things ask first), and an address like http://localhost:5173 gets Open preview, which shows your app inside VS Code.
- **Keeps working until the job is done**: ask for something big ("build a new version", "add a shop with a cart") and CodeFix does it step by step. With **⚡ Edit automatically** it writes and creates the files and carries on by itself (up to 10 steps, then it checks with you); with **✋ Ask before edits** you press **Continue** for each step. **■** stops it at any time.
- **Queue messages**: type while CodeFix works; your message waits its turn, like in Claude Code.
- **Looks at pictures**: paste a screenshot into the box (Windows + Shift + S, then Ctrl+V), drop one on it, or press **+ → Add a picture**. Up to 3 a message: an error on screen, a design to copy, or a page to improve. Groq can't see pictures, so Claude or Gemini answers.
- **Figma and Adobe XD**: in Design, press **Make a Figma / XD file** (or type /figma) and CodeFix writes the design as an SVG that Figma, Adobe XD, Illustrator and Canva open with every shape and text editable.
- **Reads your terminal**: press **⌨** and CodeFix reads what your last command printed (npm, pip, git, flutter, php…) and tells you what went wrong. When a command fails, a **⚠ Fix it** button appears. Passwords and keys in the output are hidden before the AI sees them.
- **Updates itself**: when a new CodeFix is out, a message offers **Update now**, which updates and restarts CodeFix in one press.
- **Design / improve the look** builds new pages and components or makes yours look professional, in your own framework and colours. Pick what to design (website, logo, flyer, social media post, business card, invoice, menu and more) and it comes at the right size.
- **Runs the checks itself while it works, like Claude Code**: before it fixes a failing build or test, CodeFix runs it to see the real errors, and in a big job it runs the type check or tests between steps before building on them. Each check shows as a card with its output. Only checks that change nothing run by themselves (tests, type check, build, lint, git status / diff / log); installs, starting the app, commits and pushes never do. A check that hangs stops after 3 minutes, and a test runner in watch mode stops once it has printed its results.
- **CodeFix checks its own work**: after each change it looks at VS Code's errors in that file. If its change added any, it says so, fixes them by itself in Edit automatically mode (or offers **Fix them**), and **Undo my change** puts the file back as it was. Open preview first checks that the app is running.
- **Reads your terminal**: when a command fails, or `npm run dev` prints an error while it keeps running, CodeFix shows **⚠ Fix it** at once. After its own ▶ Run in Edit automatically mode, it reads the error and fixes it by itself.
- CodeFix shows what it is doing as it works: the files it read, its plan ("📋 Plan: 3 files") and each file as it writes it ("✍ Writing Shop.tsx (2 of 3)"), then what it really did. When a request is unclear it asks one short question with answers to press.
- CodeFix knows every programming language and framework, and **remembers each project on its own** (its folders, how it starts, its stack) plus how you like to work, as it works. See or delete what it remembers at royalmancloud.com/account/codefix → Memory.
- Select some lines first to fix only those. The editor's own error messages are sent along for you.
- Still not working? Type what happened in the same chat. The **+** at the top starts a new chat.
- You can also right-click in a file and choose **CodeFix: Fix this**.

Your passwords, API keys and tokens in the code are replaced with placeholders before the AI sees them. VS Code can only ask CodeFix for repairs; it can't open your account or pay for anything.

Free repairs every day with a Royalman Cloud account. More: https://royalmancloud.com/codefix
