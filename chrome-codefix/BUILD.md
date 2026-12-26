# Royalman CodeFix for Chrome — build notes

- Try it: chrome://extensions → turn on Developer mode → Load unpacked → choose this folder.
- Chrome Web Store: zip the files (manifest.json, background.js, connect.js, panel.html, panel.css, panel.js, icons/) with manifest.json at the top of the zip, then upload it at https://chrome.google.com/webstore/devconsole.
- Raise "version" in manifest.json for every new upload.
- Talks only to https://royalmancloud.com: /api/codefix/v1/me and /api/codefix/v1/fix with the CodeFix key (header x-codefix-client: chrome).
  Sign-in: /account/codefix/connect?state=…&scheme=chrome posts the key to connect.js, which hands it to background.js (checked against the state).
