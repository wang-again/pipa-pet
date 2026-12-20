// main.js — 桌宠主进程：窗口、托盘、持久化、门禁记录。
// 平台差异一律调 platform.js，本文件零 process.platform 判断。
const { app, BrowserWindow, Tray, Menu, ipcMain, screen } = require("electron");
const path = require("path");
const fs = require("fs");
const platform = require("./platform");
const { resizedBounds, overlaps, fitBounds, beside } = require("./size");
const { DragTracker, stepMotion } = require("./motion");
const { watchMusic } = require("./music-monitor");

// 100% 对应 256 设备像素，用户可用滑动条连续调节。
const BASE_SIZE = 256;
const DEFAULT_SIZE_PERCENT = 60;
const MENU_WIDTH = 220;
const FOOT_RATIO = 230 / BASE_SIZE;
const STATE_FILE = "pet-state.json";
const GATE_LOG = ".gate.log";

let win = null;
let tray = null;
let sizeWindow = null;
let sizeWindowAnchor = null;
let sizeWindowHeight = 230;
let bubbleWindow = null;
let bubbleReady = false;
let bubbleId = 0;
let bubble = null;
let petWindowSize = 0;
let petScalePercent = DEFAULT_SIZE_PERCENT;
let gateReady = false;
let actionStatus = { state: "idle", busy: false };
let lastIgnore = false;
let jumpBaseY = null;
let sizeAnchor = null;
const walkTrace = [];
const jumpTrace = []; // 诊断用：记录跳跃每次下发的离地高度与实际窗口 y // 诊断用：记录每次散步步进的时刻与实际窗口 x
let settings = { alwaysOnTop: true, clickThrough: false, quiet: false, musicAuto: true };
let stopMusicWatch = null;
let pendingState = {};
let flightTimer = null;
let dragTracker = null;

function movePet(x, y) {
  sizeAnchor = null;
  // Never round-trip getBounds().width through setPosition at fractional DPI.
  // Use the user's requested size, not Chromium's outward-rounded native size.
  win.setBounds({ x: Math.round(x), y: Math.round(y), width: petWindowSize, height: petWindowSize });
  positionOverlays();
}

function sendRoom() {
  if (!gateReady || !win || win.isDestroyed()) return;
  const b = win.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  win.webContents.send("motion:room", {
    left: Math.max(0, b.x - area.x), right: Math.max(0, area.x + area.width - b.x - b.width),
    top: Math.max(0, b.y - area.y)
  });
}

function stopFlight(notify = true) {
  if (flightTimer !== null) {
    clearInterval(flightTimer);
    flightTimer = null;
    if (notify && win && !win.isDestroyed()) win.webContents.send("motion:landed");
  }
}

function releasePet() {
  if (!win || win.isDestroyed() || !dragTracker) return;
  const pointerBounds = win.getBounds();
  const velocity = dragTracker.release(pointerBounds.x, pointerBounds.y, performance.now());
  dragTracker = null;
  // 跨屏时在放手后换算目标 DIP，尺寸补偿不能计入投掷速度。
  syncDisplay();
  const bounds = { ...win.getBounds(), width: petWindowSize, height: petWindowSize };
  const work = screen.getDisplayMatching(bounds).workArea;
  let body = { x: bounds.x, y: bounds.y, ...velocity, bounced: false };
  let lastAt = performance.now();
  flightTimer = setInterval(() => {
    if (!win || win.isDestroyed()) { stopFlight(); return; }
    const now = performance.now();
    body = stepMotion(body, work, { ...bounds, footRatio: FOOT_RATIO, stopOnImpact: true }, (now - lastAt) / 1000);
    lastAt = now;
    movePet(body.x, body.y);
    if (body.approach) win.webContents.send("motion:approach");
    if (body.impact || body.landed) {
      // Once the feet touch, the authored compression/recovery animation owns
      // the rebound. Moving the whole window here would make its feet slide.
      stopFlight(false);
      sendRoom();
      win.webContents.send("motion:impact", { speed: body.impactSpeed || 0 });
      saveState({ x: Math.round(body.x), y: Math.round(body.y) });
    }
  }, 16);
}

function bringHome() {
  stopFlight();
  jumpBaseY = null;
  dragTracker = null;
  const display = screen.getPrimaryDisplay();
  petWindowSize = platform.windowSize(display, BASE_SIZE * petScalePercent / 100);
  const work = display.workArea;
  const x = work.x + Math.max(0, work.width - petWindowSize - 32);
  const y = work.y + Math.max(0, work.height - petWindowSize * FOOT_RATIO);
  movePet(x, y);
  win.show();
  win.webContents.send("pet:home");
  saveState({ x, y });
}

function syncDisplay(fit = false) {
  if (!win || win.isDestroyed() || dragTracker) return;
  const b = win.getBounds();
  const display = screen.getDisplayMatching(b);
  const size = platform.windowSize(display, BASE_SIZE * petScalePercent / 100);
  if (size === petWindowSize && !fit) return;
  const next = resizedBounds({ ...b, width: petWindowSize, height: petWindowSize }, display.workArea, size, FOOT_RATIO);
  stopFlight();
  jumpBaseY = null;
  petWindowSize = size;
  movePet(next.x, next.y);
  saveState({ x: next.x, y: next.y });
  sendRoom();
}

function updateSettings(patch) {
  for (const key of ["alwaysOnTop", "clickThrough", "quiet", "musicAuto"]) {
    if (typeof patch[key] === "boolean") settings[key] = patch[key];
  }
  win.setAlwaysOnTop(settings.alwaysOnTop, platform.alwaysOnTopLevel());
  bubbleWindow?.setAlwaysOnTop(settings.alwaysOnTop, platform.alwaysOnTopLevel());
  if (settings.quiet) dismissBubble();
  win.webContents.send("click-through-changed", settings.clickThrough);
  win.webContents.send("quiet-changed", settings.quiet);
  if (!settings.clickThrough) { lastIgnore = false; win.setIgnoreMouseEvents(false); }
  syncMusicWatch();
  saveState({ settings: { ...settings } });
  if (tray) tray.setContextMenu(buildTrayMenu());
  notifyMenu();
}

function menuSnapshot() {
  return { ...settings, musicSupported: platform.IS_WIN, startWithWindows: platform.getLoginItem(), ...actionStatus };
}
function notifyMenu() {
  if (sizeWindow && !sizeWindow.isDestroyed()) sizeWindow.webContents.send("menu:sync", menuSnapshot());
}
function setStartup(value) {
  platform.setLoginItem(value);
  if (tray) tray.setContextMenu(buildTrayMenu());
  notifyMenu();
}

function syncMusicWatch() {
  if (!gateReady || !platform.IS_WIN || !win || win.isDestroyed()) return;
  const send = (state) => { if (!win.isDestroyed()) win.webContents.send("music:playback", state); };
  if (!settings.musicAuto || settings.quiet) {
    stopMusicWatch?.();
    stopMusicWatch = null;
    send("disabled");
  } else if (!stopMusicWatch) {
    stopMusicWatch = watchMusic(send, () => {
      send("disabled");
      gateLog("[music] Windows media-session access unavailable; manual listening is available");
    });
  }
}

// ---------- 持久化 ----------
function statePath() {
  return path.join(app.getPath("userData"), STATE_FILE);
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(statePath(), "utf8"));
  } catch {
    return {};
  }
}

let saveTimer = null;
function saveState(patch) {
  pendingState = { ...pendingState, ...patch };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushState, 500);
}

function flushState() {
  if (!Object.keys(pendingState).length) return;
  const next = { ...loadState(), ...pendingState };
  fs.mkdirSync(path.dirname(statePath()), { recursive: true });
  fs.writeFileSync(statePath(), JSON.stringify(next, "utf8"), "utf8");
  pendingState = {};
}

// ---------- 门禁记录 ----------
function gateLog(line) {
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), GATE_LOG), line + "\n", "utf8");
  } catch { /* 日志不可写也不影响运行 */ }
  console.log(line);
}

// ---------- 窗口 ----------
function createWindow() {
  const saved = loadState();
  const hasPosition = Number.isFinite(saved.x) && Number.isFinite(saved.y);
  const display = hasPosition ? screen.getDisplayNearestPoint({ x: saved.x, y: saved.y }) : screen.getPrimaryDisplay();
  const previousPercent = Number.isFinite(saved.scalePercent)
    ? saved.scalePercent
    : Number.isFinite(saved.width) && saved.width > 0
      ? Math.round(saved.width * (display.scaleFactor || 1) / BASE_SIZE * 100)
      : DEFAULT_SIZE_PERCENT;
  const firstCompactStart = saved.compactSizeApplied !== true;
  petScalePercent = Math.max(25, Math.min(firstCompactStart ? DEFAULT_SIZE_PERCENT : 200, previousPercent));
  const size = platform.windowSize(display, BASE_SIZE * petScalePercent / 100);
  const wa = display.workArea;

  // 计算初始位置；若保存位置不在任何显示器内（如显示器已断开），回退到主屏右下角
  let x = Number.isFinite(saved.x) ? saved.x : wa.x + wa.width - size - 40;
  let y = Number.isFinite(saved.y) ? saved.y : wa.y + wa.height - size - 20;
  const onAnyScreen = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return x >= a.x - size && x < a.x + a.width && y >= a.y - size && y < a.y + a.height;
  });
  if (!onAnyScreen) {
    x = wa.x + wa.width - size - 40;
    y = wa.y + wa.height - size - 20;
  } else if (hasPosition && firstCompactStart && previousPercent > petScalePercent) {
    const oldSize = platform.windowSize(display, BASE_SIZE * Math.min(200, previousPercent) / 100);
    ({ x, y } = resizedBounds({ x, y, width: oldSize, height: oldSize }, wa, size, FOOT_RATIO));
  }
  if (firstCompactStart) saveState({ x, y, scalePercent: petScalePercent, compactSizeApplied: true });

  win = new BrowserWindow({
    width: size,
    height: size,
    x,
    y,
    transparent: true,
    frame: false,
    hasShadow: false,
    // Fixed native min/max constraints (resizable:false) also drift at fractional
    // DPI. No thick frame + canceling user resize keeps our slider in control.
    resizable: true,
    thickFrame: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: settings.alwaysOnTop,
    focusable: false, // 不抢焦点：绝不打断打字办公
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  petWindowSize = size;
  // Apply the requested size after native creation, which can round up small windows at fractional DPI.
  movePet(x, y);
  win.on("will-resize", (event) => event.preventDefault());
  // Moving/holding the pet must never resize its transparent native window.
  // Only resizePet is allowed to change the requested size.
  win.on("resize", () => {
    if (win.isDestroyed()) return;
    const b = win.getBounds();
    // Chromium may report one extra DIP when an origin falls between physical
    // pixels. Do not trigger another rounding cycle for that reporting error.
    if (Math.abs(b.width - petWindowSize) > 1 || Math.abs(b.height - petWindowSize) > 1) {
      win.setSize(petWindowSize, petWindowSize);
    }
  });

  win.setAlwaysOnTop(settings.alwaysOnTop, platform.alwaysOnTopLevel());
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(false);
  win.loadFile(path.join(__dirname, "renderer", "index.html"));

  // G3 自检：ready 后 2s
  setTimeout(() => {
    const b = win.getBounds();
    const inScreen = screen.getAllDisplays().some((d) => {
      const wa2 = d.workArea;
      return b.x >= wa2.x - b.width && b.x < wa2.x + wa2.width &&
             b.y >= wa2.y - b.height && b.y < wa2.y + wa2.height;
    });
    const checks = {
      visible: win.isVisible(),
      alwaysOnTop: win.isAlwaysOnTop(),
      notFocusable: !win.isFocusable(),
      inScreen
    };
    const pass = Object.values(checks).every(Boolean);
    gateLog(`[gate] G3 ${pass ? "PASS" : "FAIL"} ${JSON.stringify(checks)}`);
  }, 2000);

  win.on("moved", () => {
    const b = win.getBounds();
    saveState({ x: b.x, y: b.y });
    if (!dragTracker && !flightTimer) sendRoom();
    positionOverlays();
  });
  win.on("hide", () => {
    dismissBubble();
    win.webContents.send("pet:visible", false);
  });
  win.on("show", () => {
    sendRoom();
    win.webContents.send("pet:visible", true);
  });
  win.on("closed", () => bubbleWindow?.destroy());
}

// ---------- 外置菜单与台词 ----------
function menuBounds(cursor, contentHeight) {
  const work = screen.getDisplayNearestPoint(cursor).workArea;
  const bounds = fitBounds({ ...cursor, width: MENU_WIDTH, height: Math.ceil(contentHeight) }, work);
  if (!win.isVisible()) return bounds;
  const pet = win.getBounds();
  const margin = { x: pet.x - 2, y: pet.y - 2, width: pet.width + 4, height: pet.height + 4 };
  if (!overlaps(bounds, margin)) return bounds;
  const sides = cursor.x < pet.x + pet.width / 2 ? ["left", "right"] : ["right", "left"];
  const directions = [...sides, "above", "below"];
  return beside(bounds, pet, work, directions) ||
    beside(bounds, pet, work, ["above", "below", ...sides], { width: 138, height: 48 });
}

function applyOverlayBounds(window, bounds) {
  const current = window.getBounds();
  // Native bounds can report an extra DIP at fractional display scales.
  if (Object.keys(bounds).some((key) => Math.abs(current[key] - bounds[key]) > 1)) window.setBounds(bounds);
}

function positionOverlays() {
  if (sizeWindow) {
    const bounds = menuBounds(sizeWindowAnchor, sizeWindowHeight);
    if (bounds) applyOverlayBounds(sizeWindow, bounds);
    else sizeWindow.close();
  }
  positionBubble();
}

function openSizeWindow(x, y, page = "home") {
  if (sizeWindow && !sizeWindow.isDestroyed()) sizeWindow.close();
  sizeWindowAnchor = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : screen.getCursorScreenPoint();
  sizeWindowHeight = 230;
  const bounds = menuBounds(sizeWindowAnchor, sizeWindowHeight);
  if (!bounds) return;
  sizeWindow = new BrowserWindow({
    ...bounds, title: "桌宠菜单",
    frame: false, thickFrame: false, resizable: true, maximizable: false, skipTaskbar: true, show: false,
    autoHideMenuBar: true, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, "size-preload.js"), contextIsolation: true, nodeIntegration: false }
  });
  positionBubble();
  const popup = sizeWindow;
  sizeAnchor = null;
  win.webContents.send("menu:open", true);
  popup.on("will-resize", (event) => event.preventDefault());
  popup.loadFile(path.join(__dirname, "renderer", "size.html"), { query: { page } });
  popup.once("ready-to-show", () => { if (!popup.isDestroyed()) { popup.show(); popup.focus(); } });
  popup.on("blur", () => { if (!popup.isDestroyed()) popup.close(); });
  popup.on("closed", () => {
    if (sizeWindow === popup) {
      sizeWindow = null;
      if (win && !win.isDestroyed()) win.webContents.send("menu:open", false);
      positionBubble();
    }
  });
}

function positionBubble() {
  if (!bubbleWindow) return;
  let bounds = null;
  if (bubble?.size && !settings.quiet && !sizeWindow && win && !win.isDestroyed() && win.isVisible()) {
    const pet = win.getBounds();
    const work = screen.getDisplayMatching(pet).workArea;
    const { width, height } = bubble.size;
    bounds = beside({ x: pet.x + (pet.width - width) / 2, y: pet.y + 8, width, height },
      pet, work, ["above", "right", "left", "below"]);
  }
  if (!bounds) {
    if (bubbleWindow.isVisible()) bubbleWindow.hide();
    return;
  }
  applyOverlayBounds(bubbleWindow, bounds);
  if (!bubbleWindow.isVisible()) bubbleWindow.showInactive();
}

function dismissBubble() {
  bubble = null;
  if (bubbleWindow?.isVisible()) bubbleWindow.hide();
}

function showBubble(text) {
  if (settings.quiet || !win.isVisible()) return;
  bubble = { id: ++bubbleId, text, size: null };
  if (bubbleWindow?.isVisible()) bubbleWindow.hide();
  if (!bubbleWindow) {
    bubbleWindow = new BrowserWindow({
      width: 224, height: 68, title: "噼啪台词", show: false, frame: false, thickFrame: false,
      transparent: true, hasShadow: false, focusable: false, skipTaskbar: true, maximizable: false,
      webPreferences: { preload: path.join(__dirname, "bubble-preload.js"), contextIsolation: true, nodeIntegration: false }
    });
    bubbleWindow.setIgnoreMouseEvents(true);
    bubbleWindow.setAlwaysOnTop(settings.alwaysOnTop, platform.alwaysOnTopLevel());
    bubbleWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    bubbleWindow.on("closed", () => { bubbleWindow = null; bubbleReady = false; });
    bubbleWindow.webContents.once("did-finish-load", () => {
      bubbleReady = true;
      if (bubble) bubbleWindow.webContents.send("bubble:text", bubble);
    });
    bubbleWindow.loadFile(path.join(__dirname, "renderer", "bubble.html"));
  } else if (bubbleReady) {
    bubbleWindow.webContents.send("bubble:text", bubble);
  }
}

function resizePet(devicePx) {
  if (!win || win.isDestroyed() || !Number.isFinite(devicePx)) return;
  devicePx = Math.max(BASE_SIZE * 0.25, Math.min(BASE_SIZE * 2, devicePx));
  stopFlight();
  const b = win.getBounds();
  const display = screen.getDisplayMatching(b);
  const size = platform.windowSize(display, devicePx);
  // Keep the pet's feet and horizontal center in place while resizing.
  // 同一次拖动滑条只从原始中心、脚底计算，避免每一档都累积原生取整误差。
  if (!sizeWindow || !sizeAnchor) sizeAnchor = { ...b, width: petWindowSize, height: petWindowSize };
  const resized = resizedBounds(sizeAnchor, display.workArea, size, FOOT_RATIO);
  if (jumpBaseY !== null) jumpBaseY += resized.y - b.y;
  petWindowSize = size;
  petScalePercent = Math.round(devicePx / BASE_SIZE * 100);
  win.setBounds(resized);
  sendRoom();
  positionOverlays();
  saveState({ ...resized, scalePercent: petScalePercent });
}

function makeTrayIcon() {
  // 无图标资源时，用代码内嵌的橙色圆点作为托盘图标（避免 macOS 缺失图标崩溃）
  const { nativeImage } = require("electron");
  const S = 32, cx = (S - 1) / 2, cy = (S - 1) / 2, r = 13;
  const buf = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r * r) {
        buf[i] = 255; buf[i + 1] = 150; buf[i + 2] = 40; buf[i + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBuffer(buf, { width: S, height: S });
}

function createTray() {
  const icon = platform.trayIconPath() || makeTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip("噼啪桌宠");
  tray.setContextMenu(buildTrayMenu());
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: "回到屏幕右下角", click: bringHome },
    { label: "显示 / 隐藏", click: () => { stopFlight(); if (win.isVisible()) win.hide(); else win.show(); } },
    { type: "separator" },
    {
      label: "窗口置顶",
      type: "checkbox",
      checked: settings.alwaysOnTop,
      click: (item) => {
        updateSettings({ alwaysOnTop: item.checked });
      }
    },
    {
      label: "鼠标穿透（空白处）",
      type: "checkbox",
      checked: settings.clickThrough,
      click: (item) => {
        updateSettings({ clickThrough: item.checked });
      }
    },
    {
      label: "安静模式（暂停自主互动和气泡）",
      type: "checkbox",
      checked: settings.quiet,
      click: (item) => {
        updateSettings({ quiet: item.checked });
      }
    },
    {
      label: "开机自启",
      type: "checkbox",
      checked: platform.getLoginItem(),
      click: (item) => setStartup(item.checked)
    },
    { type: "separator" },
    {
      label: "调整大小…",
      click: () => openSizeWindow(undefined, undefined, "settings")
    },
    { type: "separator" },
    { label: "退出", click: () => app.quit() }
  ]);
}

// 右键宠物本体弹出的快捷菜单（由渲染端坐标触发）
function showPetContextMenu(x, y) {
  if (!win) return;
  openSizeWindow(x, y);
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.on("pet:bubble", (event, text) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    if (text === null) dismissBubble();
    else if (typeof text === "string" && text.trim()) showBubble(text.slice(0, 200));
  });
  ipcMain.on("bubble:measure", (event, id, width, height) => {
    if (!bubbleWindow || event.sender !== bubbleWindow.webContents || !bubble || id !== bubble.id) return;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width > 224 || height < 1 || height > 68) return;
    bubble.size = { width, height };
    positionBubble();
  });
  ipcMain.on("drag:start", (event) => {
    if (event.sender !== win.webContents) return;
    stopFlight();
    jumpBaseY = null;   // 拖动接管位置，跳跃基准作废，避免松手后被拉回原高度
    dragTracker = new DragTracker();
    const b = win.getBounds();
    dragTracker.add(b.x, b.y, performance.now());
  });
  ipcMain.on("drag:release", (event) => {
    if (event.sender === win.webContents) releasePet();
  });
  ipcMain.handle("pet-menu:settings", menuSnapshot);
  ipcMain.on("pet:status", (event, state, busy) => {
    if (event.sender !== win.webContents || typeof state !== "string") return;
    actionStatus = { state, busy: !!busy };
    notifyMenu();
  });
  ipcMain.on("pet-menu:setting", (event, key, value) => {
    if (!sizeWindow || event.sender !== sizeWindow.webContents || typeof value !== "boolean") return;
    if (key === "startWithWindows") setStartup(value);
    else if (["alwaysOnTop", "clickThrough", "quiet", "musicAuto"].includes(key)) updateSettings({ [key]: value });
  });
  ipcMain.on("pet-menu:action", (event, action) => {
    if (!sizeWindow || event.sender !== sizeWindow.webContents) return;
    sendRoom();
    if (action === "home") bringHome();
    else if (action === "hide") { stopFlight(); win.hide(); }
    else if (action === "sleep") win.webContents.send("pet:sleep");
    else if (action === "chomp") win.webContents.send("pet:chomp");
    else if (action === "satisfied") win.webContents.send("pet:satisfied");
    else if (action === "hungry") win.webContents.send("pet:hungry");
    else if (action === "roll") win.webContents.send("pet:roll");
    else if (action === "rollLoop") win.webContents.send("pet:rollLoop");
    else if (action === "run") win.webContents.send("pet:run");
    else if (action === "curious") win.webContents.send("pet:curious");
    else if (action === "hug") win.webContents.send("pet:hug");
    else if (action === "jump") win.webContents.send("pet:jump");
    else if (action === "lick") win.webContents.send("pet:lick");
    else if (action === "toss") win.webContents.send("pet:toss");
    else if (action === "climb") win.webContents.send("pet:climb");
    else if (action === "slide") win.webContents.send("pet:slide");
    else if (action === "overload") win.webContents.send("pet:overload");
    else if (action === "dash") win.webContents.send("pet:dash");
    else if (action === "attract") win.webContents.send("pet:attract");
    else if (action === "bolttail") win.webContents.send("pet:bolttail");
    else if (action === "charge") win.webContents.send("pet:charge");
    else if (action === "zapfluff") win.webContents.send("pet:zapfluff");
    else if (action === "dock") win.webContents.send("pet:dock");
    else if (action === "respond") win.webContents.send("pet:respond");
    else if (action === "listen") win.webContents.send("pet:listen");
    else if (action === "quit") app.quit();
    if (sizeWindow && !sizeWindow.isDestroyed()) sizeWindow.close();
  });
  ipcMain.handle("size:get", () => ({ current: petScalePercent, defaultPercent: DEFAULT_SIZE_PERCENT }));
  ipcMain.on("pet-menu:measure", (event, height) => {
    if (!sizeWindow || event.sender !== sizeWindow.webContents || !Number.isFinite(height) || height <= 0) return;
    sizeWindowHeight = height;
    positionOverlays();
  });
  ipcMain.on("size:percent", (event, value) => {
    if (!sizeWindow || event.sender !== sizeWindow.webContents || !Number.isFinite(value)) return;
    resizePet(BASE_SIZE * value / 100);
  });
  ipcMain.on("renderer-ready", (_e, payload) => {
    gateReady = true;
    sendRoom();
    syncMusicWatch();
    gateLog(`[gate] G1 PASS frames=${JSON.stringify(payload && payload.frames)}`);
  });
  ipcMain.on("renderer-error", (_e, payload) => {
    gateLog(`[gate] G1 FAIL ${JSON.stringify(payload)}`);
  });
  ipcMain.on("window:moveBy", (_e, dx, dy) => {
    if (!win || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const b = win.getBounds();
    movePet(b.x + dx, b.y + dy);
    if (dragTracker) {
      const moved = win.getBounds();
      dragTracker.add(moved.x, moved.y, performance.now());
    }
  });
  ipcMain.handle("window:getMoveBounds", () => {
    const d = screen.getDisplayMatching(win.getBounds());
    return { win: win.getBounds(), work: d.workArea };
  });
  // ---- 自主散步：位移由渲染端按动画帧驱动，每帧固定整数像素 ----
  // 旧实现是主进程 setInterval(16)：实测实际周期 31ms（被节流且 29~33ms 抖动），
  // 每步 60px/s×31ms=1.86px 取整后在 1/2px 之间随机跳，走起来一瘸一拐。
  // 现在位移节奏 = 动画帧节奏（24fps 均匀），步幅固定，窗口匀速平移。
  ipcMain.on("walk:step", (_e, px) => {
    if (!win || !px || win.isDestroyed()) return;
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    let nx = b.x + px;
    let dir = 0;
    if (px < 0 && nx <= wa.x) { nx = wa.x; dir = 1; }
    else if (px > 0 && nx + b.width >= wa.x + wa.width) { nx = wa.x + wa.width - b.width; dir = -1; }
    if (nx !== b.x) movePet(nx, b.y);
    if (walkTrace.length < 240) walkTrace.push([Date.now(), nx, px]);
    if (dir) win.webContents.send("walk:bounce", dir);
  });
  // ---- 攀爬：渲染端逐帧给"向上几像素"，撞到工作区上沿就回信号收势 ----
  // 与 walk:step 对称，只是方向固定在竖直轴上；用 delta 而不是绝对目标，
  // 因为攀爬起点就是窗口当前位置，不存在"回原位"的需求。
  ipcMain.on("climb:step", (_e, py) => {
    if (!win || !py || win.isDestroyed()) return;
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    let ny = b.y + py;
    let hitEdge = false;
    if (py < 0 && ny <= wa.y) { ny = wa.y; hitEdge = true; }
    else if (py > 0 && ny + b.height >= wa.y + wa.height) { ny = wa.y + wa.height - b.height; hitEdge = true; }
    if (ny !== b.y) movePet(b.x, ny);
    if (hitEdge) win.webContents.send("climb:edge");
  });
  // ---- 跳跃：渲染端逐帧给出"离地高度"，主进程做绝对定位，结束精确回原位 ----
  // 用绝对目标而不是增量，避免屏幕顶边夹取后回程越跳越低。
  ipcMain.on("jump:at", (_e, offset, peak) => {
    if (!win || win.isDestroyed()) return;
    const b = win.getBounds();
    if (jumpBaseY === null) jumpBaseY = b.y;
    const wa = screen.getDisplayMatching(b).workArea;
    const ratio = peak > 0 ? Math.min(1, Math.max(0, jumpBaseY - wa.y) / peak) : 1;
    const target = Math.round(jumpBaseY - Math.max(0, Number(offset) || 0) * ratio);
    // Home positions the feet at the work-area edge, with transparent padding below.
    // The jump offset is nonnegative, so the original y already bounds the descent.
    const y = Math.max(wa.y, target);
    if (jumpTrace.length < 200) jumpTrace.push([Date.now(), y, Math.round(Number(offset) || 0)]);
    if (y !== b.y) movePet(b.x, y);
  });
  ipcMain.on("jump:end", () => {
    if (!win || win.isDestroyed() || jumpBaseY === null) { jumpBaseY = null; return; }
    const b = win.getBounds();
    movePet(b.x, jumpBaseY);
    jumpBaseY = null;
  });
  ipcMain.on("walk:start", () => {});   // 兼容旧调用，位移已改为逐帧驱动
  ipcMain.on("walk:stop", () => {});
  ipcMain.on("window:setSize", (_e, pt) => resizePet(pt));
  ipcMain.on("click-through:apply", (_e, on, forwardRect) => {
    // on: 空白处穿透；鼠标悬停在宠物本体上时渲染端会以 forwardRect 恢复可点
    // 必须去重：渲染端每次 mousemove 都会下发，重复 setIgnoreMouseEvents 会让
    // 窗口反复进出命中测试队列，在 Windows 上表现为画面偶尔闪一下/卡一拍。
    if (lastIgnore === on) return;
    lastIgnore = on;
    if (on) {
      win.setIgnoreMouseEvents(true, { forward: true });
    } else {
      win.setIgnoreMouseEvents(false);
    }
  });
  ipcMain.on("pet:contextmenu", (_e, x, y) => showPetContextMenu(x, y));
  ipcMain.handle("settings:get", () => settings);
  ipcMain.handle("app:onboarded", () => !!loadState().onboarded);
  ipcMain.on("app:onboarded", () => saveState({ onboarded: true }));
  // G4 取证：截取宠物窗口存到 userData，返回路径（双平台通用，替代外部截图命令）
  ipcMain.handle("app:capture", async () => {
    if (!win) return null;
    try {
      const img = await win.capturePage();
      const p = path.join(app.getPath("userData"), "pet-capture.png");
      fs.writeFileSync(p, img.toPNG());
      return p;
    } catch {
      return null;
    }
  });
}

// ---------- 应用生命周期 ----------
const gotLock = app.requestSingleInstanceLock();
app.on("before-quit", () => { stopMusicWatch?.(); stopFlight(); flushState(); });
if (!gotLock) {
  app.quit();
} else {
  app.whenReady().then(() => {
    // 恢复上次的设置（置顶/穿透/安静），让 config.json 的 persist.settings 名副其实
    const savedSettings = loadState().settings;
    if (savedSettings && typeof savedSettings === "object") {
      settings = { ...settings, ...savedSettings };
    }
    gateLog(`[gate] app starting ${app.getVersion()}`);
    registerIpc();
    createWindow();
    screen.on("display-removed", () => syncDisplay(true));
    screen.on("display-metrics-changed", (_event, _display, metrics) => {
      if (metrics.some(k => ["workArea", "bounds", "scaleFactor"].includes(k))) syncDisplay(true);
    });
    createTray();
    // G4 取证钩子：设置 PIPA_CAPTURE=<png 路径> 启动时自动抓取宠物窗口，仅供验收留证
    if (process.env.PIPA_CAPTURE) {
      const shot = async (file) => {
        try {
          const img = await win.capturePage();
          fs.writeFileSync(file, img.toPNG());
          gateLog(`[gate] G4 evidence -> ${file}`);
        } catch (e) {
          gateLog(`[gate] G4 capture FAIL ${e.message}`);
        }
      };
      const p = process.env.PIPA_CAPTURE;
      const p2 = p.replace(/\.png$/i, "_b.png");
      const shotAt = Math.max(0, Number(process.env.PIPA_CAPTURE_AT) || 4000);
      setTimeout(() => shot(p), shotAt);
      setTimeout(() => shot(p2), shotAt + 2500);
      // 顺带把渲染端的实测节奏打出来，用于判断"卡"到底发生在哪一层
      setTimeout(async () => {
        try {
          const s = await win.webContents.executeJavaScript("JSON.stringify(window.__pipaPerf||null)");
          gateLog(`[perf] ${s}`);
        } catch (e) {
          gateLog(`[perf] FAIL ${e.message}`);
        }
      }, 7000);
    }

    // 诊断钩子：PIPA_EVAL=<js> 在渲染端求值并把结果写进 gate.log（仅验收自检用）
    if (process.env.PIPA_EVAL) {
      setTimeout(async () => {
        try {
          const r = await win.webContents.executeJavaScript(process.env.PIPA_EVAL);
          gateLog(`[eval] ${JSON.stringify(r)}`);
        } catch (e) {
          gateLog(`[eval] FAIL ${e.message}`);
        }
      }, 2500);
    }

    // 诊断钩子：PIPA_ROPE=x,y 在画布坐标 x,y 处模拟"鼠标位"，用来截图核对悬挂绳子的接法（仅验收用）
    if (process.env.PIPA_ROPE) {
      const [rx, ry] = process.env.PIPA_ROPE.split(",").map(Number);
      setTimeout(async () => {
        try {
          await win.webContents.executeJavaScript(`window.__pipaRope && window.__pipaRope(${rx},${ry})`);
          gateLog(`[diag] rope preview at ${rx},${ry}`);
        } catch (e) {
          gateLog(`[diag] rope FAIL ${e.message}`);
        }
      }, 3200);
    }

    // 诊断钩子：PIPA_DIAG=<ms> 到点把渲染端落帧时间戳 dump 到 gate.log（仅排查用）
    if (process.env.PIPA_DIAG) {      const force = process.env.PIPA_FORCE;
      if (force && win) {
        // 首次加载可能还没挂好监听，多打几次
        const forceAt = Math.max(0, Number(process.env.PIPA_FORCE_AT) || 2000);
        [forceAt, forceAt + 1000, forceAt + 2000].forEach((ms) => setTimeout(() => {
          if (win && !win.isDestroyed()) win.webContents.send("diag:state", force);
        }, ms));
      }
      setTimeout(async () => {
        try {
          const s = await win.webContents.executeJavaScript("JSON.stringify(window.__pipaPerf||null)");
          gateLog(`[diag] ${s}`);
          gateLog(`[diag-walk] ${JSON.stringify(walkTrace.slice(0, 240))}`);
      gateLog(`[diag-jump] ${JSON.stringify(jumpTrace.slice(0, 200))}`);
        } catch (e) {
          gateLog(`[diag] FAIL ${e.message}`);
        }
      }, Number(process.env.PIPA_DIAG) || 8000);
    }
  });

  app.on("window-all-closed", () => {
    // 桌宠常驻：关窗不退出，从托盘退出
  });
}
