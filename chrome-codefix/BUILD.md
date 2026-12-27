# Royalman CodeFix for Chrome — build notes

- Try it: chrome://extensions → turn on Developer mode → Load unpacked → choose this folder.
- Chrome Web Store: zip the files (manifest.json, background.js, connect.js, panel.html, panel.css, panel.js, page-tools.js, browser-actions.js, zip.js, icons/) with manifest.json at the top of the zip, then upload it at https://chrome.google.com/webstore/devconsole.
- Raise "version" in manifest.json for every new upload.
- Page reading: "scripting" plus optional access to all sites, asked once when the customer first presses a page button (📄 Read page, 🎯 Point & fix, 📱 Phone view, ⚡ Speed, 🗂 Whole site) or types a question about the open page. What runs inside the page is in page-tools.js. Phone view opens a popup window 400 px wide (chrome.windows, no extra permission). Whole site fetches a few same-site pages and HEAD-checks up to 40 same-site links, without cookies. The page is read only on those actions; "Try it on the page" only changes the open tab until it is reloaded.
- Talks only to https://royalmancloud.com: /api/codefix/v1/me and /api/codefix/v1/fix with the CodeFix key (header x-codefix-client: chrome).
  Sign-in: /account/codefix/connect?state=…&scheme=chrome posts the key to connect.js, which hands it to background.js (checked against the state).
