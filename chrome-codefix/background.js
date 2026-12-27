// Royalman CodeFix for Chrome: the toolbar icon opens the side panel; "Fix this code with CodeFix" on selected text sends it there.
// The sign-in key arrives from royalmancloud.com/account/codefix/connect (connect.js) and is checked against the code we started with.
const KEY_RE = /^cfx_[A-Za-z0-9]{40}$/;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.create({ id: "codefix-fix", title: "Fix this code with CodeFix", contexts: ["selection"] });
  chrome.contextMenus.create({ id: "codefix-teach", title: "Fix and explain it (CodeFix)", contexts: ["selection"] });
  chrome.contextMenus.create({ id: "codefix-site", title: "Check this website with CodeFix", contexts: ["page"] });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Opening the panel must happen straight away (it needs the click); the request waits in session storage for the panel.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  const job = info.menuItemId === "codefix-site"
    ? { kind: "site", url: tab.url, at: Date.now() }
    : { kind: "code", code: info.selectionText ?? "", mode: info.menuItemId === "codefix-teach" ? "teach" : "fix", from: tab.url, at: Date.now() };
  chrome.storage.session.set({ job });
});

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.type !== "codefix-key") return;
  if (!sender.url?.startsWith("https://royalmancloud.com/account/codefix/connect")) return;
  chrome.storage.session.get("signInState").then(async ({ signInState }) => {
    if (!signInState || m.state !== signInState || !KEY_RE.test(m.key ?? "")) return reply({ ok: false });
    await chrome.storage.local.set({ key: m.key });
    await chrome.storage.session.remove("signInState");
    reply({ ok: true });
  });
  return true;
});

// "Keep new tabs muted" (Extension settings → Sound): every new tab starts muted while it is on.
chrome.tabs.onCreated.addListener(async (tab) => {
  const { keepMuted } = await chrome.storage.local.get("keepMuted");
  if (keepMuted && tab.id != null) chrome.tabs.update(tab.id, { muted: true }).catch(() => {});
});
