const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

function watchMusic(onPlayback, onUnavailable) {
  const script = fs.readFileSync(path.join(__dirname, "windows-music.ps1"), "utf8");
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows",
    "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const child = spawn(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    env: { ...process.env, PIPA_MEDIA_OWNER: String(process.pid) },
    stdio: ["ignore", "pipe", "ignore"]
  });
  let active = true;
  const output = readline.createInterface({ input: child.stdout });
  output.on("line", (line) => {
    if (active && ["playing", "paused", "stopped"].includes(line)) onPlayback(line);
  });
  const reportUnavailable = () => {
    if (!active) return;
    active = false;
    onUnavailable();
  };
  child.once("error", reportUnavailable);
  child.once("exit", reportUnavailable);
  return () => {
    active = false;
    output.close();
    child.kill();
  };
}

module.exports = { watchMusic };
