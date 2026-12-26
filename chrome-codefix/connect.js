// Runs only on royalmancloud.com/account/codefix/connect: passes the new CodeFix key to the extension.
window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== window || e.data?.source !== "royalman-codefix") return;
  chrome.runtime.sendMessage({ type: "codefix-key", state: e.data.state, key: e.data.key });
});
