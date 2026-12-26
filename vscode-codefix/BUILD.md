# Building and publishing (for Royalman Cloud only)

1. Raise "version" in package.json.
2. Run `npx @vscode/vsce package --allow-missing-repository` in this folder. It makes `royalman-codefix-<version>.vsix`.
3. On https://marketplace.visualstudio.com/manage (publisher royalmancloud) press ⋮ → Update next to Royalman CodeFix and upload the file.
