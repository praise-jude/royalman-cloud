// The only things the CodeFix window may ask of the app. The CodeFix key never reaches the window.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("codefix", {
  signed: () => ipcRenderer.invoke("signed"),
  updateCheck: () => ipcRenderer.invoke("update-check"),
  signIn: () => ipcRenderer.invoke("sign-in"),
  signOut: () => ipcRenderer.invoke("sign-out"),
  open: (url) => ipcRenderer.invoke("open", url),
  api: (method, route, body) => ipcRenderer.invoke("api", method, route, body),
  start: (goal, reply) => ipcRenderer.invoke("job-start", goal, reply),
  answer: (text) => ipcRenderer.invoke("job-answer", text),
  stop: () => ipcRenderer.invoke("job-stop"),
  onJob: (fn) => ipcRenderer.on("job", (_e, ev) => fn(ev)),
  onSignedIn: (fn) => ipcRenderer.on("signed-in", () => fn()),
  // The orange bar on the screen.
  onLabel: (fn) => ipcRenderer.on("overlay-label", (_e, t) => fn(t)),
  hover: (on) => ipcRenderer.send("overlay-hover", on),
  overlayStop: () => ipcRenderer.send("overlay-stop"),
});
