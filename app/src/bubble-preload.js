const { ipcRenderer } = require("electron");

window.addEventListener("DOMContentLoaded", () => {
  const bubble = document.getElementById("bubble");
  ipcRenderer.on("bubble:text", (_event, { id, text }) => {
    bubble.textContent = text;
    ipcRenderer.send("bubble:measure", id, bubble.offsetWidth, bubble.offsetHeight);
  });
});
