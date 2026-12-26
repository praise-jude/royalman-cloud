# Royalman CodeFix for VS Code

Fix code errors with AI without leaving VS Code.

1. Make a CodeFix key at **royalmancloud.com → My account → CodeFix → VS Code**.
2. Press Ctrl+Shift+P (Cmd+Shift+P on a Mac) and run **CodeFix: Set my key**.
3. Select the broken code (or nothing, for the whole file), right-click and choose **CodeFix: Fix this** or **CodeFix: Fix and teach me**.
4. Paste the error message if you have one (the editor's own error is filled in for you) and say what's wrong.
5. The fix opens side by side with your code. Press **Apply** to keep it (Ctrl+Z undoes it) or **Reject** to leave your file as it was.

The problem, the fix, how to test it and (with Teach me) the lesson appear in the **CodeFix** output panel.

- Your key is kept in VS Code's secret storage. It can only ask for repairs: it can't open your account or pay.
- Passwords, API keys and tokens in your code are replaced with placeholders before the AI sees it.
- Repairs count in the same daily allowance as the website.

## Build the extension file

    npx @vscode/vsce package

This makes `royalman-codefix-0.1.0.vsix`. Install it with **Extensions → … → Install from VSIX**, or publish it to the Marketplace with `npx @vscode/vsce publish` (needs the `royalmancloud` publisher account).
