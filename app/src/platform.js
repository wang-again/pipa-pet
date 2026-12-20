// platform.js — 双平台差异适配层。主进程其他代码禁止出现 process.platform 判断。
const { app } = require("electron");
const path = require("path");
const fs = require("fs");

const IS_MAC = process.platform === "darwin";
const IS_WIN = process.platform === "win32";

function alwaysOnTopLevel() {
  // macOS: screen-saver 级盖过全屏应用；Windows 仅支持 normal/floating，用 floating
  return IS_MAC ? "screen-saver" : "floating";
}

function trayIconPath() {
  const name = IS_MAC ? "trayTemplate.png" : "tray.png";
  const p = path.join(__dirname, "..", "assets", "tray", name);
  return fs.existsSync(p) ? p : undefined; // Electron 无图标时用默认
}

function windowSize(display, devicePx) {
  // 入参是「希望角色占据的设备像素边长」，窗口 API 用的是 DIP，所以按缩放比换算回 DIP。
  // 注意方向：绝不能再乘 scaleFactor —— 那会把 256 的画布拉到 288 设备像素，等于凭空放大一圈变糊。
  // devicePx ≤ 256（素材画布）时浏览器做降采样，边缘反而更锐利。
  const sf = display.scaleFactor || 1;
  return Math.max(16, Math.round(devicePx / sf));
}

function screenshotSupported() {
  // 双平台统一走主进程的 app:capture（win.capturePage），无需外部命令
  return true;
}

function screenshotCommand(outPath) {
  // 保留接口占位；实际取证由 app:capture IPC 完成（跨平台一致）
  return null;
}

function setLoginItem(enabled) {
  app.setLoginItemSettings({ openAtLogin: enabled });
}

function getLoginItem() {
  return app.getLoginItemSettings().openAtLogin;
}

module.exports = {
  IS_MAC,
  IS_WIN,
  alwaysOnTopLevel,
  trayIconPath,
  windowSize,
  screenshotSupported,
  screenshotCommand,
  setLoginItem,
  getLoginItem
};
