// renderer.js — 帧动画引擎 + 状态机 + 气泡 + 拖拽。零框架。
(() => {
  const cfgUrl = new URL("./config.json", location.href);
  const cv = document.getElementById("cv");
  const ctx = cv.getContext("2d", { alpha: true });
  const stageEl = document.getElementById("stage");
  const W = cv.width, H = cv.height;
  const behavior = window.petBehavior;

  let config = null;
  const frames = {};   // state -> [Image...]
  const lines = {};    // state -> [string...]
  let state = "idle";
  let frameIdx = 0;
  let framePhase = 0;
  let lastFrameAt = null;
  let walkRemain = 0;
  const windowLifts = {};   // state -> 每帧离地高度（画布像素）
  let sentLift = -1;        // 已下发给主进程的离地高度，避免重复 IPC
  let walkStartAt = 0;
  let walkAcc = 0;
  let climbAcc = 0;         // 攀爬是逐帧向上取整像素，与散步分开累计，避免互相清零
  let slideAcc = 0;
  let dashAcc = 0;          // 冲刺单独累计：峰值速度是滑行的两倍多         // 滑行同理，单独累计，避免和散步/攀爬互相吃掉余数
  let lastInputAt = 0, sleepAt = Infinity, wakeAt = Infinity, manualSleep = false;
  let nextActivityAt = Infinity, nextBubbleAt = Infinity;
  let autonomous = false, menuOpen = false, onboarding = false, hidden = false;
  const recent = Object.create(null);
  const after = (seconds) => performance.now() + behavior.delayMs(seconds, Math.random);
  function noteInput() {
    if (!config) return;
    lastInputAt = performance.now();
    sleepAt = after(config.behaviors.idleTimeoutSec);
    nextActivityAt = after(config.behaviors.activityDelaySec);
    nextBubbleAt = after(config.behaviors.idleBubbleSec);
  }
  let quiet = false;
  let musicPlayback = "stopped";
  let musicChangedAt = 0;
  let listeningMode = null;
  let silenceCurrentMusic = false;
  let resumeListening = false;
  let actionAfterListening = null;
  const headphoneStates = new Set(["headphone_put_on", "headphone_listen", "headphone_pause", "headphone_take_off"]);
  const listeningEntryStates = new Set(["idle", "walk", "run"]);
  let walkDir = 1;
  let room = null;
  let turnUntil = 0, turnDir = 0;
  let runningToWall = false, wallStopped = false;
  let jumpPeak = 0;
  const facing = () => headphoneStates.has(state) ? 1 : walkDir;
  const roomAhead = () => room ? (walkDir === 1 ? room.right : room.left) : Infinity;
  window.petAPI.onRoom((space) => { room = space; });
  // 尊重系统"减弱动态效果"无障碍开关：开启时不做自发散步
  const reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // ---------- 素材加载与 G1/G2 运行时校验 ----------
  async function loadAll() {
    const states = Object.keys(config.animations);
    const report = {};
    let ok = true;
    for (const st of states) {
      const spec = config.animations[st];
      if (spec.source) continue;
      const list = [];
      // 限制同时解码的图片数，按编号提交，任何缺帧仍由 G1 报错。
      const expected = spec.frameCount || 97;
      for (let start = 0; start < expected; start += 6) {
        try {
          const batch = Array.from({ length: Math.min(6, expected - start) }, (_, n) => {
            const id = String(start + n).padStart(3, "0");
            return loadImage(new URL(`../../assets/pet/${st}/frame_${id}.png`, location.href).href);
          });
          for (const img of await Promise.all(batch)) {
            if (!img.naturalWidth || img.naturalWidth !== config.canvas.width) throw new Error("invalid frame size");
            list.push(img);
          }
        } catch {
          break;
        }
      }
      if (spec.frameCount && list.length !== spec.frameCount) {
        ok = false;
        report[st] = `incomplete ${list.length}/${spec.frameCount}`;
      }
      if (list.length === 0) {
        // 素材缺失 → 矢量兜底，应用永远能跑
        const fb = await loadImage(new URL("../../assets/fallback/pet.svg", location.href).href);
        list.push(fb);
        ok = false;
        report[st] = "fallback";
      } else {
        if (!report[st]) report[st] = list.length;
      }
      frames[st] = list;
    }
    for (const st of states) {
      const spec = config.animations[st];
      if (!spec.source) continue;
      const source = frames[spec.source];
      if (!source) throw new Error(`Unknown animation source: ${spec.source}`);
      frames[st] = spec.singleFrame ? [source[0]] : source;
      report[st] = { source: spec.source, frames: frames[st].length, procedural: true };
    }
    prepareIdleBreath(frames.idle, config.animations.idle);
    // 只有悬挂和落下需要脚底余量。其他姿势在真正命中时才读取完整透明度。
    for (const st of states) {
      for (const img of frames[st]) {
        if (config.animations[st].loop && !config.animations[st].repeatCount) sigOf(img);
        if (["drag", "fall", "approach"].includes(st)) bottomRoomOf(img);
        if (st === "drag") crownOf(img);
      }
    }
    // 跳跃这类"竖直位移超出画布"的动作：位移表由主进程移窗补回，画布内只保留姿势
    for (const st of states) {
      const spec = config.animations[st];
      if (!spec || !spec.windowLift) continue;
      try {
        const res = await fetch(new URL(`../../assets/pet/${st}/lift.json`, location.href));
        if (res.ok) {
          const table = await res.json();
          if (Array.isArray(table) && table.length) {
            windowLifts[st] = table;
            if (st === "jump") jumpPeak = Math.max(...table);
          }
        }
      } catch { /* 没有位移表就退化成原地表演 */ }
    }
    const lang = (config && config.language) || "zh";
    const bubbleSuffix = lang === "en" ? "_en" : "";
    for (const st of states) {
      try {
        const res = await fetch(new URL(`../../assets/bubbles/${st}${bubbleSuffix}.txt`, location.href));
        if (res.ok) {
          lines[st] = (await res.text()).split("\n").map(s => s.trim()).filter(Boolean);
        }
      } catch { /* 无台词也可运行 */ }
    }
    if (ok) {
      window.petAPI.rendererReady({ frames: report, configVersion: config.version });
    } else {
      window.petAPI.rendererError({ frames: report, reason: "some states missing, fallback engaged" });
    }
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      // decode() 预热：把解码放在加载期做，播放时换 src 才不会临时解码造成顿感
      img.onload = () => {
        (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => resolve(img));
      };
      img.onerror = () => reject(new Error("load fail"));
      img.src = url;
    });
  }

  // ---------- 位图分析缓存（alpha 掩码 / 轮廓签名 / 头顶锚点）----------
  const alphaMaps = new Map();
  const sigMaps = new Map();
  const crownMaps = new Map();
  const scratch = document.createElement("canvas");
  const scratchCtx = scratch.getContext("2d", { willReadFrequently: true });

  // 原片保留眨眼、手臂和尾巴的节拍。预先算出腹部各行的横向活动范围，
  // 播放、轮廓匹配和透明命中共用同一张绘制结果，不修改 PNG。
  const breathRows = new WeakMap();
  const idleLayer = document.createElement("canvas");
  idleLayer.width = W;
  idleLayer.height = H;
  const idleCtx = idleLayer.getContext("2d");
  let idleSource = null;
  const bellyLeft = 139, bellyTop = 131, bellyBottom = 219;
  function prepareIdleBreath(list, spec) {
    if (!(spec.breathAmplitude < 1) || !list[spec.exhaleFrame]) return;
    const lineEdge = (img) => {
      const mask = alphaMapOf(img);
      const edge = new Float32Array(H);
      // 从右侧向内扫到实心描边。用边缘的透明度估计亚像素位置，避免整数跳变。
      for (let y = bellyTop; y < bellyBottom; y++) {
        let x = 212;
        while (x > bellyLeft && mask[y * W + x] < 128) x--;
        edge[y] = x + (mask[y * W + x] + mask[y * W + x + 1]) / 255;
      }
      return edge;
    };
    const rest = lineEdge(list[spec.exhaleFrame]);
    for (const img of list) {
      const edge = lineEdge(img);
      const widths = new Float32Array(H);
      let changed = false;
      for (let y = bellyTop; y < bellyBottom; y++) {
        const inset = behavior.bellyInset(y, edge[y], rest[y], spec.breathAmplitude);
        widths[y] = (W - bellyLeft) * (1 - inset / Math.max(1, edge[y] - bellyLeft));
        if (inset > 0.01) changed = true;
      }
      if (changed) {
        breathRows.set(img, widths);
        alphaMaps.delete(img.src);
      }
    }
  }
  function drawable(img) {
    const widths = breathRows.get(img);
    if (!widths) return img;
    if (idleSource === img) return idleLayer;
    idleSource = img;
    idleCtx.clearRect(0, 0, W, H);
    idleCtx.drawImage(img, 0, 0);
    idleCtx.clearRect(bellyLeft, bellyTop, W - bellyLeft, bellyBottom - bellyTop);
    for (let y = bellyTop; y < bellyBottom; y++) {
      idleCtx.drawImage(img, bellyLeft, y, W - bellyLeft, 1, bellyLeft, y, widths[y], 1);
    }
    return idleLayer;
  }

  // 256×256 alpha 掩码（命中测试、头顶锚点都基于它）
  function alphaMapOf(img) {
    const key = img.src;
    const hit = alphaMaps.get(key);
    if (hit) return hit;
    const w = img.naturalWidth;
    if (!w) return null;
    scratch.width = scratch.height = w;
    scratchCtx.clearRect(0, 0, w, w);
    scratchCtx.drawImage(drawable(img), 0, 0, w, w);
    const d = scratchCtx.getImageData(0, 0, w, w).data;
    const m = new Uint8Array(w * w);
    for (let i = 0, j = 3; i < m.length; i++, j += 4) m[i] = d[j];
    // 64 张 256×256 透明度掩码合计最多 4 MiB。
    if (alphaMaps.size >= 64) alphaMaps.delete(alphaMaps.keys().next().value);
    alphaMaps.set(key, m);
    return m;
  }

  // 24×24 轮廓签名：状态切换时用它挑"姿态最接近"的起播帧，
  // 让交叉溶解的两个姿态先对齐，过渡才不会看着像跳帧。
  const SIG = 24;
  function sigOf(img) {
    const key = img.src;
    if (sigMaps.has(key)) return sigMaps.get(key);
    const w = img.naturalWidth;
    if (!w) return null;
    if (scratch.width !== SIG) scratch.width = scratch.height = SIG;
    scratchCtx.clearRect(0, 0, SIG, SIG);
    scratchCtx.drawImage(drawable(img), 0, 0, SIG, SIG);
    const d = scratchCtx.getImageData(0, 0, SIG, SIG).data;
    const s = new Uint8Array(SIG * SIG);
    for (let i = 0, j = 3; i < s.length; i++, j += 4) s[i] = d[j] > 110 ? 1 : 0;
    sigMaps.set(key, s);
    return s;
  }

  // 头顶锚点：悬挂时绳子从这里接出去（只在角色所在的横向范围内扫，避免尾巴/耳朵干扰）
  function crownOf(img) {
    if (!img) return null;
    const key = img.src;
    if (crownMaps.has(key)) return crownMaps.get(key);
    const m = alphaMapOf(img);
    if (!m) return null;
    const w = img.naturalWidth;
    const x0 = Math.round(w * 0.2), x1 = Math.round(w * 0.85);
    for (let y = 0; y < w; y++) {
      let sx = 0, n = 0;
      for (let x = x0; x < x1; x++) {
        if (m[y * w + x] > 60) { sx += x; n++; }
      }
      if (n >= 4) {
        const p = { x: sx / n, y };
        crownMaps.set(key, p);
        return p;
      }
    }
    crownMaps.set(key, null);
    return null;
  }

  // ---------- 过渡：交叉溶解 ----------
  // 旧实现是「旧帧 alpha=1 打底 + 新帧 alpha=t」，新帧透明的地方旧帧会一直留到结束才整块消失，
  // 于是切换末尾必有一次残影闪跳。这里改用 'lighter' 加权求和：
  // 旧帧 (1-t) + 新帧 t，权重和恒为 1 —— 两帧都真正淡出/淡入，接缝处没有残留。
  const DEFAULT_TRANS_MS = 150;
  let drawnState = null;
  let curImg = null;
  let prevImg = null;
  let transStart = -1;
  let transMs = DEFAULT_TRANS_MS;
  let activeTransMs = DEFAULT_TRANS_MS;

  function easeInOut(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  // 拖拽悬挂：画布内垂直偏移（把头顶让出绳子的位置）+ 横向惯性
  let hangY = 0, hangTarget = 0;
  let swayX = 0, swayV = 0;
  let ropeEnd = null; // 鼠标在画布坐标里的位置

  // 画布底部余量：悬挂偏移最多只能把角色推到不裁脚的位置（落地帧底边已经贴到 235）
  const roomMaps = new Map();
  function bottomRoomOf(img) {
    if (!img) return H;
    const key = img.src;
    if (roomMaps.has(key)) return roomMaps.get(key);
    const m = alphaMapOf(img);
    let bottom = img.naturalWidth - 1;
    if (m) {
      const w = img.naturalWidth;
      bottom = w;
      for (let y = w - 1; y >= 0; y--) {
        let hit = false;
        for (let x = 0; x < w; x++) if (m[y * w + x] > 25) { hit = true; break; }
        if (hit) { bottom = y; break; }
      }
    }
    const room = Math.max(0, H - 1 - bottom);
    roomMaps.set(key, room);
    return room;
  }

  function paint() {
    ctx.clearRect(0, 0, W, H);
    if (!curImg) return;
    const dx = Math.round(swayX);
    const dy = hangY > 0 ? Math.min(Math.round(hangY), bottomRoomOf(curImg)) : 0;
    const pose = behavior.poseFor(state, performance.now() - stateAt, reducedMotion, config.animations[state]?.authored === true);
    ctx.save();
    const dir = facing();
    ctx.translate(dir < 0 ? W : 0, 230 - 230 * pose.sy - pose.lift);
    ctx.scale(dir, pose.sy);
    const localDx = dir * dx;
    const t = transStart < 0 ? 1 : Math.min(1, (performance.now() - transStart) / activeTransMs);
    if (t < 1 && prevImg && prevImg !== curImg) {
      const e = easeInOut(t);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 1 - e;
      ctx.drawImage(drawable(prevImg), localDx, dy);
      ctx.globalAlpha = e;
      ctx.drawImage(drawable(curImg), localDx, dy);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    } else {
      if (t >= 1) { prevImg = null; transStart = -1; }
      ctx.drawImage(drawable(curImg), localDx, dy);
    }
    window.petHeadphones?.draw(ctx, state, frameIdx, dx, dy);
    ctx.restore();
    drawRope(dx, dy);
    if (pose.z > 0) {
      ctx.save();
      ctx.globalAlpha = pose.z * 0.85;
      ctx.fillStyle = "#876c4d";
      ctx.font = "bold 18px sans-serif";
      ctx.fillText("z", 208, 71);
      ctx.font = "bold 23px sans-serif";
      ctx.fillText("Z", 224, 48);
      ctx.restore();
    }
  }

  // ---------- 悬挂的绳子：按鼠标位置实时画，不烘在素材里 ----------
  // 素材里的绳子只到画面顶边就被截断了，运行时会变成"头顶挂一截断绳"。
  // 现在绳子由渲染端按「头顶锚点 → 鼠标位置」动态绘制：接得上、长度随距离变、还不留残段。
  const ROPE_COLOR = "#6f5136";
  function drawRope(dx, dy) {
    if (state !== "drag" || !ropeEnd) return;
    const c = crownOf(curImg);
    if (!c) return;
    const ax = (facing() < 0 ? W - c.x : c.x) + dx, ay = c.y + dy;
    // 手在头顶下方（抓的是肚子/身体）时不画绳：绳子穿过身体比没有绳子更假
    if (ropeEnd.y > ay - 10) return;
    const tx = Math.max(-40, Math.min(W + 40, ropeEnd.x));
    // 挂环内缩 5px：鼠标贴在窗口最上沿时，环不该被画布边缘切掉一半
    const ty = Math.max(5, Math.min(H - 5, ropeEnd.y));
    const sag = Math.min(9, Math.max(0, ay - ty) * 0.05);
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = ROPE_COLOR;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo((ax + tx) / 2 + swayX * 0.4, (ay + ty) / 2 + sag, tx, ty);
    ctx.stroke();
    // 绳结（头顶）+ 挂环（鼠标端）：让"接到哪里"一眼可读
    ctx.fillStyle = ROPE_COLOR;
    ctx.beginPath();
    ctx.arc(ax, ay - 1, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(tx, ty, 3.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 拖拽时的横向惯性：窗口严格跟手，角色在画布内反向滞一下，看起来有重量
  // 弹簧按 dt 归一化：rAF 在 260Hz 屏上是 3.9ms 一次，照 60Hz 的系数直接迭代会变"死硬"
  function stepSway(k) {
    if (state !== "drag") {
      swayX *= Math.pow(0.82, k);
      swayV *= Math.pow(0.7, k);
      if (Math.abs(swayX) < 0.2) { swayX = 0; swayV = 0; }
      return;
    }
    // 拆分掉帧后的长步，避免弹簧一次反向过冲。
    while (k > 0) {
      const part = Math.min(1, k);
      swayV += (-swayX * 0.3 - swayV * 0.24) * part;
      swayX += swayV * part;
      k -= part;
    }
    if (Math.abs(swayX) < 0.12 && Math.abs(swayV) < 0.08) swayX = swayV = 0;
    if (swayX > 7) { swayX = 7; swayV *= 0.4; }
    if (swayX < -7) { swayX = -7; swayV *= 0.4; }
  }

  function showFrame(img, st) {
    if (st !== drawnState) {
      // 轻跃起势已对齐待机。和连续母版一样直接交接，避免手爪和尾巴叠影。
      const directCut = (drawnState === "idle" && st === "happy") ||
        (drawnState === "approach" && st === "drop") ||
        (["chomp_enter", "chomp", "hungry_enter", "hungry"].includes(drawnState) &&
         config.animations[drawnState].next === st);
      activeTransMs = directCut ? 0 : (config.animations[st]?.transitionMs ?? transMs);
      drawnState = st;
      if (curImg && curImg !== img && activeTransMs > 0) {
        prevImg = curImg;
        transStart = performance.now();
      } else {
        prevImg = null;
        transStart = -1;
      }
    }
    curImg = img;
    paint();
  }

  // ---------- 状态机 ----------
  const PRIORITY = { drag: 6, fall: 5, approach: 5, drop: 5, interact: 2, happy: 2, curious: 2, hug: 2, jump: 2, lick: 2, toss: 2, roll_loop: 2, roll_exit: 2, climb: 2, slide: 2, entrance_dock: 2, skill_response: 2, skill_overload: 3, skill_dash: 3, skill_attract: 3, skill_bolttail: 3, skill_charge: 3, skill_zapfluff: 3, sleep_enter: 1, sleep: 1, sleep_exit: 1, walk: 1, run: 1, idle: 0 };
  const MIN_HOLD = 260; // 同一优先级之间的自动切换最短停留，避免"闲↔走"高频抖动
  let stateAt = 0;
  function publishStatus() {
    window.petAPI.reportAction(state, runningToWall || wakeAfterEntry);
  }

  // 选起播帧：在目标动作里找轮廓最接近"当前画面"的那一帧
  function pickStart(st, ref) {
    if (headphoneStates.has(st)) return 0;
    if (config.animations[st]?.repeatCount) return 0;
    const list = frames[st];
    if (!list || list.length < 3 || !ref) return 0;
    const r = sigOf(ref);
    if (!r) return 0;
    const spec = config.animations[st];
    if (spec && !spec.loop) return 0;
    // 单次动作只在靠前的部分挑，别一进来就播到尾巴上（落地会像已经站好了）
    const limit = spec && spec.loop ? list.length : Math.max(2, Math.ceil(list.length * 0.55));
    let best = 0, bestD = Infinity;
    for (let i = 0; i < Math.min(limit, list.length); i++) {
      const s = sigOf(list[i]);
      if (!s) continue;
      let d = 0;
      for (let k = 0; k < s.length; k++) if (s[k] !== r[k]) d++;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function setState(next, opts) {
    const approachWall = next === "climb" && room && Math.min(room.left, room.right) > 1 && !opts?.atWall;
    if (approachWall) next = "run";
    const spec = config.animations[next];
    if (!spec) return;
    if (state === next && !approachWall) return;
    if (state === "jump" && sentLift !== -1) { sentLift = -1; window.petAPI.jumpEnd(); }
    const now = performance.now();
    // 自动切换防抖：低优先级互切（闲→走→闲）在 MIN_HOLD 内一律不动
    if (!(opts && opts.force) && now - stateAt < MIN_HOLD &&
        (PRIORITY[next] ?? 0) <= (PRIORITY[state] ?? 0)) return;

    cancelClick();
    if (next === "drag" && headphoneStates.has(state)) {
      resumeListening = state === "headphone_listen" || state === "headphone_pause";
      if (state === "headphone_take_off") listeningMode = null;
      actionAfterListening = null;
    }
    if (!["sleep_enter", "sleep"].includes(next)) wakeAfterEntry = false;
    const previous = state;
    state = next;
    autonomous = !!opts?.automatic;
    if (next === "sleep_enter") manualSleep = !autonomous;
    if (next === "sleep") wakeAt = manualSleep ? Infinity : after(config.behaviors.sleepAutoWakeSec);
    if (config.behaviors.activityWeights[next]) recent[next] = now;
    if (next === "idle") {
      nextActivityAt = after(config.behaviors.activityDelaySec);
      if (previous === "sleep_exit" || previous === "drop") noteInput();
    }
    runningToWall = !!approachWall;
    publishStatus();
    wallStopped = false;
    turnUntil = turnDir = 0;
    if (room && (approachWall || next === "climb")) walkDir = room.left < room.right ? -1 : 1;
    if (room && (next === "slide" || next === "skill_dash")) {
      walkDir = room.left > room.right ? -1 : 1;
    }
    stateAt = now;
    // 切状态时把节拍基准对齐到当前时刻，而不是清零后立即补一帧：
    // 清零会让首帧只显示十几毫秒就被下一帧顶掉，切换处会"抢一拍"。
    lastFrameAt = now;
    if (next === "walk" || next === "run") {
      walkRemain = 2000 + Math.random() * 3000;
      walkStartAt = now;
      walkAcc = 0;
    }
    if (next === "climb") climbAcc = 0;
    if (next === "slide") slideAcc = 0;
    if (next === "skill_dash") dashAcc = 0;
    if (next === "drag") {
      // 抓在头顶那一片时才把角色往下让一点，给绳子留出可见长度；
      // 抓身体（手在头下方）则原样：绳子穿过身体比没有绳子更假。
      const grab = ropeEnd ? ropeEnd.y : 0;
      const startGen = frames[next] && frames[next].length ? pickStart(next, curImg) : 0;
      const c = frames[next] && frames[next].length ? crownOf(frames[next][startGen]) : null;
      const rel = c ? grab - c.y : 999;
      // 画布底部只剩 37px 余量，所以最多下坠 36px；留 10px 才看得见绳子
      hangTarget = rel <= 26 ? Math.min(36, Math.max(22, rel + 22)) : 0;
    } else {
      hangTarget = 0;
    }
    if (frames[next] && frames[next].length) {
      const start = pickStart(next, curImg);
      frameIdx = start;
      framePhase = start;
      showFrame(frames[next][start], next);
    }
    perf.transitions.push({ at: Math.round(now), state: next, frame: frameIdx });
    if (perf.transitions.length > 100) perf.transitions.shift();
    if (next === "sleep" && wakeAfterEntry) {
      wakeAfterEntry = false;
      setState("sleep_exit", { force: true });
      return;
    }
    // 待机台词独立计时，不能在每次收势时立即冒出来。
    clearBubble();
    if (next !== "idle" && !headphoneStates.has(next) && lines[next]?.length) showBubble(pick(lines[next]));
    scheduleTick();
  }

  let tickLast = 0;
  let lastSoftPaint = 0;
  // 运行时节奏采样（纯诊断，不参与逻辑）：主进程可用 executeJavaScript 读出来判断卡在哪层
  const perf = { raf: 0, gapSum: 0, gapN: 0, maxGap: 0, slow: 0, drawn: 0, gaps: [], transitions: [] };
  Object.defineProperty(perf, "state", { get: () => state, enumerable: true });
  Object.defineProperty(perf, "frame", { get: () => frameIdx, enumerable: true });
  Object.defineProperty(perf, "direction", { get: facing, enumerable: true });
  Object.defineProperty(perf, "maskCount", { get: () => alphaMaps.size, enumerable: true });
  Object.defineProperty(perf, "image", { get: () => curImg?.src || null, enumerable: true });
  window.__pipaPerf = perf;

  function listeningTarget(now) {
    if (listeningMode === "manual") return "headphone_listen";
    if (quiet || reducedMotion || silenceCurrentMusic || musicPlayback === "disabled") return "headphone_take_off";
    const elapsed = now - musicChangedAt;
    if (musicPlayback === "playing" && (listeningMode === "auto" || elapsed >= 2500)) return "headphone_listen";
    if (listeningMode === "auto" && elapsed < 9000) return "headphone_pause";
    return "headphone_take_off";
  }

  function startListening() {
    listeningMode ||= "auto";
    setState(resumeListening ? "headphone_listen" : "headphone_put_on", { force: true });
    resumeListening = false;
  }

  function tick(now) {
    if (turnUntil) {
      if (now < turnUntil || pressing) { scheduleTick(); return; }
      walkDir = turnDir;
      turnUntil = 0;
      walkAcc = 0;
      walkStartAt = lastFrameAt = tickLast = now;
      paint();
    }
    if (!pressing && (listeningEntryStates.has(state) || state === "headphone_pause")) {
      const target = listeningTarget(now);
      if (state === "headphone_pause" && target !== state) { setState(target, { force: true }); return; }
      if (listeningEntryStates.has(state) && target === "headphone_listen") { startListening(); return; }
      if (state === "idle" && target === "headphone_take_off") { listeningMode = null; resumeListening = false; }
    }
    const rawGap = tickLast ? now - tickLast : 0;
    const dtMs = tickLast ? Math.min(rawGap, 100) : 16;
    tickLast = now;
    perf.raf++;
    if (rawGap) {
      perf.gapSum += rawGap; perf.gapN++;
      if (rawGap > perf.maxGap) perf.maxGap = Math.round(rawGap);
      if (rawGap > 40) perf.slow++;
    }
    const spec = config.animations[state] || config.animations.idle;
    const fps = spec.fps || 4;
    const interval = 1000 / fps;
    const clock = window.advanceAnimationClock(now, lastFrameAt, fps);
    lastFrameAt = clock.lastAt;

    // 悬挂偏移缓动 + 横向惯性：每帧都要推进，否则角色会在画布内"卡住"再瞬移
    const k = Math.min(3, Math.max(0.2, dtMs / 16.7));
    const hangPrev = hangY;
    hangY += (hangTarget - hangY) * (1 - Math.pow(1 - 0.22, k));
    if (Math.abs(hangTarget - hangY) < 0.3) hangY = hangTarget;
    stepSway(k);
    const moving = hangY !== hangPrev || swayX !== 0;

    if (clock.steps) {
      // 从已显示完一个帧间隔的触地姿势交接，不能在画出脚底的同一拍切走。
      if ((state === "walk" || state === "run") && !runningToWall && !pressing &&
          walkRemain <= 0 && (spec.stopFrames.includes(frameIdx) || walkRemain < -350)) {
        setState("idle", { force: true });
        return;
      }
      const count = frames[state].length;
      const nextIdx = framePhase + clock.steps;
      const repeatEnd = spec.loop && spec.repeatCount ? count * spec.repeatCount : 0;
      // 播放进度和圈数共用同一个时钟，卡顿时也先画出末帧再交棒。
      if (repeatEnd && framePhase === repeatEnd - 1) {
        if (!pressing) setState(spec.next || "idle", { force: true });
      } else if (state === "headphone_listen" && !pressing && nextIdx >= count && listeningTarget(now) !== state) {
        setState(listeningTarget(now), { force: true });
      } else if (state === "headphone_put_on" && nextIdx >= count) {
        setState(listeningTarget(now), { force: true });
      } else if (state === "headphone_take_off" && nextIdx >= count) {
        const action = actionAfterListening;
        actionAfterListening = null;
        listeningMode = null;
        setState("idle", { force: true });
        if (action) requestAction(action);
      } else if (!spec.loop && !spec.holdLast && nextIdx >= count && framePhase === count - 1) {
        setState(spec.next || "idle", { force: true });
      } else {
        if (repeatEnd) {
          framePhase = Math.min(nextIdx, repeatEnd - 1);
          frameIdx = framePhase % count;
          if (nextIdx >= repeatEnd) lastFrameAt = now;
        } else if (spec.loop && spec.pingPong && count > 1) {
          framePhase = nextIdx % (2 * (count - 1));
          frameIdx = framePhase < count ? framePhase : 2 * (count - 1) - framePhase;
        } else {
          if (!spec.loop && !spec.holdLast && nextIdx >= count) lastFrameAt = now;
          framePhase = spec.loop ? nextIdx % count : Math.min(nextIdx, count - 1);
          frameIdx = framePhase;
        }
        showFrame(frames[state][frameIdx], state);
        perf.drawn++;
        if (perf.gaps.length < 800) perf.gaps.push([Math.round(now), state, Math.round(interval)]);
        // 跳跃：画布内只演姿势，离地高度交给主进程移窗，逐帧对齐。
        if (state === "jump" && windowLifts.jump) {
          const lift = windowLifts.jump[frameIdx] || 0;
          if (lift !== sentLift) { sentLift = lift; window.petAPI.jumpAt(lift, jumpPeak); }
        }
        // 散步/奔跑位移跟着动画帧走，起步和收步逐渐改变步幅。
        if ((state === "walk" || state === "run") && !pressing) {
          const maxPx = runningToWall ? 12 : (spec.pxPerFrame || 2);
          const slow = Math.min(1, Math.sqrt((roomAhead() + 1) / (maxPx * 6)));
          const ramp = Math.min(slow, (now - walkStartAt) / 320, runningToWall ? 1 : Math.max(0, walkRemain) / 320);
          walkAcc += maxPx * Math.max(0, ramp) * clock.steps;
          const stepPx = Math.floor(walkAcc);
          if (stepPx) {
            walkAcc -= stepPx;
            window.petAPI.walkStep(walkDir < 0 ? -stepPx : stepPx);
          }
        }
        // 冲刺：蓄力段几乎不动，蹬出去那一下速度到峰值，再刹住。
        // 包络比滑行更陡（指数 0.6、窗口 0.3~0.8），配合 pxPerFrame 14 才有"窜出去"的感觉。
        if (state === "skill_dash" && !pressing && !wallStopped) {
          const maxPx = config.animations.skill_dash.pxPerFrame || 14;
          const t = frameIdx / Math.max(1, frames.skill_dash.length - 1);
          const envelope = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.3) / 0.5))), 0.6);
          dashAcc += maxPx * envelope * clock.steps;
          const stepPx = Math.floor(dashAcc);
          if (stepPx) {
            dashAcc -= stepPx;
            window.petAPI.walkStep(walkDir < 0 ? -stepPx : stepPx);
          }
        }
        // 滑行：整段约 5 秒，速度用钟形包络——起势和收势几乎不动，中段最快，
        // 这样接 idle 时不会突然弹一下，也不会在慢帧里"原地干滑"。
        if (state === "slide" && !pressing && !wallStopped) {
          const maxPx = config.animations.slide.pxPerFrame || 6;
          const t = frameIdx / Math.max(1, frames.slide.length - 1);
          const envelope = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.12) / 0.76))), 0.8);
          slideAcc += maxPx * envelope * clock.steps;
          const stepPx = Math.floor(slideAcc);
          if (stepPx) {
            slideAcc -= stepPx;
            window.petAPI.walkStep(walkDir < 0 ? -stepPx : stepPx);
          }
        }
        // 攀爬：画布里只有姿势，整只往上走交给主进程移窗；撞到顶边主进程会回信号。
        if (state === "climb" && !pressing) {
          const maxPx = spec.pxPerFrame || 1;
          const frameMs = 1000 / fps;
          const ramp = Math.min(1, framePhase * frameMs / 420, (repeatEnd - framePhase) * frameMs / 320);
          climbAcc += maxPx * Math.max(0, ramp) * clock.steps;
          const stepPx = Math.floor(climbAcc);
          if (stepPx) {
            climbAcc -= stepPx;
            window.petAPI.climbStep(-stepPx);
          }
        }
      }
    } else if ((moving || transStart >= 0) && now - lastSoftPaint >= 8) {
      // 过渡/悬挂期间按刷新率重绘，但限到 ~120Hz：260Hz 屏上每 3.9ms 全画布重绘没有收益，
      // 只会把主线程塞满，反而更容易掉帧。
      lastSoftPaint = now;
      paint();
    }

    const behaviors = config.behaviors || {};
    // walk/run 位移由主进程负责（见 main.js walkStep），这里只倒计时与切状态
    if ((state === "walk" || state === "run") && !pressing) {
      walkRemain -= dtMs;
    }
    if (!pressing && !clickTimer && !menuOpen && !onboarding) {
      if (state === "sleep" && now >= wakeAt) setState("sleep_exit", { force: true });
      if (state === "idle" && now >= sleepAt) {
        dropHover();
        setState("sleep_enter", { automatic: true });
      } else if (state === "idle" && !quiet) {
        if (!reducedMotion && now >= nextActivityAt && !hoverSince && !bubbleTimer) {
          const action = behavior.pickActivity(behaviors, recent, now, now - lastInputAt, Math.random);
          nextActivityAt = after(behaviors.activityDelaySec);
          if (action) setState(action, { automatic: true });
        } else if (now >= nextBubbleAt && lines.idle?.length) {
          showBubble(pick(lines.idle));
        }
      }
    }
    scheduleTick();
  }

  // 贴边反弹由主进程在移动时判定并回传方向（见 main.js walkStep）
  // ---------- 气泡 ----------
  let bubbleTimer = null;
  const linePools = new Map();
  function pick(arr) {
    let pool = linePools.get(arr);
    if (!pool) { pool = { remaining: [], last: null }; linePools.set(arr, pool); }
    if (!pool.remaining.length) pool.remaining = [...new Set(arr)];
    let i = Math.floor(Math.random() * pool.remaining.length);
    if (pool.remaining[i] === pool.last) i = (i + 1) % pool.remaining.length;
    pool.last = pool.remaining.splice(i, 1)[0];
    return pool.last;
  }
  function showBubble(text) {
    // Keep contact/landing poses visible, including during first-run onboarding.
    if (["drag", "fall", "approach", "drop", "sleep"].includes(state)) return;
    if (quiet || menuOpen || hidden) return;
    if (!config.bubble || !config.bubble.enabled) return;
    window.petAPI.setBubble(text);
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(clearBubble, config.bubble.showMs || 2500);
  }
  function clearBubble() {
    clearTimeout(bubbleTimer);
    if (bubbleTimer) window.petAPI.setBubble(null);
    bubbleTimer = null;
    if (config) nextBubbleAt = after(config.behaviors.idleBubbleSec);
  }

  // ---------- 拖拽与点击（focusable:false 下走 ipc 移窗） ----------
  let pressing = false, moved = false, lastPos = null;
  const DRAG_THRESHOLD = 8;
  let clickTimer = null;
  let wakeAfterEntry = false;
  function cancelClick() {
    clearTimeout(clickTimer);
    clickTimer = null;
  }
  function requestAction(action) {
    if (!config || pressing) return;
    noteInput();
    dropHover();
    if (headphoneStates.has(state)) {
      if (action !== "single" && action !== "double" && behavior.actionState("idle", action)) {
        actionAfterListening = action;
        listeningMode = null;
        silenceCurrentMusic = musicPlayback === "playing" || musicPlayback === "paused";
      }
      return;
    }
    if (runningToWall || wakeAfterEntry) return;
    const next = behavior.actionState(state, action);
    if (next === "sleep_exit" && state === "sleep_enter" && config.animations.sleep_enter.authored) {
      wakeAfterEntry = true;
      publishStatus();
      return;
    }
    if (next && next !== state) setState(next, { force: true });
  }

  function toCanvas(e) {
    const r = stageEl.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
  }

  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (!config || !curImg || !hitPet(e)) return;
    noteInput();
    cancelClick();
    dropHover();
    pressing = true; moved = false; lastPos = { x: e.screenX, y: e.screenY };
    ropeEnd = toCanvas(e);
    window.petAPI.applyClickThrough(false);
  });
  // 拖拽位移按 rAF 合并：mousemove 可达 500Hz+，逐条发 IPC 会把主进程的队列塞满，
  // 窗口就会"追不上手"。合并到每帧一次后，跟随才跟手。
  let dragAccX = 0, dragAccY = 0, dragRaf = 0;
  function flushDrag() {
    dragRaf = 0;
    if (!dragAccX && !dragAccY) return;
    window.petAPI.moveBy(dragAccX, dragAccY);
    dragAccX = dragAccY = 0;
  }
  window.addEventListener("mousemove", (e) => {
    if (!pressing || !lastPos) return;
    // A release outside the non-focusable window may not deliver mouseup.
    // Never start a drag later just because the cursor returns to the pet.
    if (!(e.buttons & 1)) {
      pressing = false;
      lastPos = null;
      ropeEnd = null;
      document.body.classList.remove("dragging");
      if (moved) {
        if (dragRaf) cancelAnimationFrame(dragRaf);
        flushDrag();
        setState("fall", { force: true });
        window.petAPI.releaseDrag();
      }
      moved = false;
      return;
    }
    const dx = e.screenX - lastPos.x, dy = e.screenY - lastPos.y;
    // Start as soon as movement proves drag intent. A time gate loses fast
    // pulls that finish (or leave the window) before the gate can expire.
    if (!moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
      moved = true;
      window.petAPI.startDrag();
      // 保留按下时相对窗口的抓点。首个大位移尚未交给原生窗口。
      // A real grab always owns the pose, including during a previous drop.
      // Otherwise drop can finish and switch to a larger idle pose while held.
      setState("drag", { force: true });
      document.body.classList.add("dragging");
    }
    if (moved) {
      dragAccX += dx; dragAccY += dy;
      lastPos = { x: e.screenX, y: e.screenY };
      swayV = Math.max(-6, Math.min(6, swayV - dx * 0.22));
      if (!dragRaf) dragRaf = requestAnimationFrame(flushDrag);
    }
  });
  window.addEventListener("mouseup", (e) => {
    if (e.button !== 0) return;
    if (!pressing) return;
    pressing = false;
    ropeEnd = null;
    document.body.classList.remove("dragging");
    if (moved) {
      if (dragRaf) cancelAnimationFrame(dragRaf);
      flushDrag();
      setState("fall", { force: true });
      window.petAPI.releaseDrag();
    } else {
      // Native double-click detail suppresses the second pending single action.
      cancelClick();
      if (e.detail < 2 && !behavior.isPhysical(state) && !["interact", "happy"].includes(state)) {
        clickTimer = setTimeout(() => {
          clickTimer = null;
          requestAction("single");
        }, behavior.isSleeping(state) ? 250 : config.behaviors.doubleClickMs);
      }
    }
  });
  document.addEventListener("dblclick", (e) => {
    cancelClick();
    if (e.button !== 0 || moved || !hitPet(e)) return;
    requestAction("double");
  });

  // ---------- 穿白区穿透（托盘开关配合） ----------
  let clickThrough = false;
  window.petAPI.getSettings().then((s) => {
    clickThrough = !!(s && s.clickThrough);
    if (s && s.quiet) quiet = true;
  });
  setupClickThrough();
  setupCuriosity();
  window.petAPI.onMenuOpen((open) => {
    menuOpen = open;
    noteInput();
    if (!open) return;
    cancelClick();
    dropHover();
    clearBubble();
    if (autonomous && (state === "walk" || state === "run")) setState("idle", { force: true });
  });
  window.petAPI.onVisibility((visible) => {
    if (hidden === !visible) return;
    hidden = !visible;
    if (hidden) {
      cancelClick();
      dropHover();
      clearBubble();
      if (autonomous && !behavior.isSleeping(state)) setState("idle", { force: true });
    } else {
      noteInput();
      lastFrameAt = tickLast = performance.now();
    }
    scheduleTick();
  });
  window.petAPI.onClickThroughChanged((on) => {
    clickThrough = on;
    if (!on) { window.petAPI.applyClickThrough(false); stageEl.classList.remove("grab-hint"); }
  });
  window.petAPI.onQuietChanged((on) => {
    quiet = on;
    noteInput();
    if (on) {
      dropHover();
      clearBubble();
      if (autonomous && !behavior.isSleeping(state)) setState("idle", { force: true });
    }
  });
  window.petAPI.onApproach(() => {
    if (state === "fall") setState("approach", { force: true });
  });
  window.petAPI.onImpact(() => {
    if (["fall", "approach"].includes(state)) {
      hangY = hangTarget = 0;
      setState("drop", { force: true });
    }
  });
  window.petAPI.onLanded(() => {
    if (["fall", "approach"].includes(state)) setState("idle", { force: true });
  });
  window.petAPI.onHome(() => {
    noteInput();
    cancelClick();
    dropHover();
    walkDir = 1;
    if (dragRaf) cancelAnimationFrame(dragRaf);
    dragRaf = dragAccX = dragAccY = 0;
    pressing = moved = false; lastPos = ropeEnd = null;
    hangY = hangTarget = swayX = swayV = 0;
    document.body.classList.remove("dragging");
    if (state === "idle") paint();
    else setState("idle", { force: true });
  });
  // 右键宠物本体：弹出快捷菜单；睡觉/唤醒切换
  document.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    noteInput();
    cancelClick();
    dropHover();
    window.petAPI.contextMenu(e.screenX, e.screenY);
  });
  window.petAPI.onPetSleep(() => { cancelClick(); requestAction("sleep"); });
  window.petAPI.onPetChomp(() => { cancelClick(); requestAction("chomp"); });
  window.petAPI.onPetSatisfied(() => { cancelClick(); requestAction("satisfied"); });
  window.petAPI.onPetHungry(() => { cancelClick(); requestAction("hungry"); });
  window.petAPI.onPetRoll(() => { cancelClick(); requestAction("roll"); });
  window.petAPI.onPetRollLoop(() => { cancelClick(); requestAction("rollLoop"); });
  window.petAPI.onPetRun(() => { cancelClick(); requestAction("run"); });
  window.petAPI.onPetCurious(() => { cancelClick(); requestAction("curious"); });
  window.petAPI.onPetHug(() => { cancelClick(); requestAction("hug"); });
  window.petAPI.onPetJump(() => { cancelClick(); requestAction("jump"); });
  window.petAPI.onPetLick(() => { cancelClick(); requestAction("lick"); });
  window.petAPI.onPetToss(() => { cancelClick(); requestAction("toss"); });
  window.petAPI.onPetClimb(() => { cancelClick(); requestAction("climb"); });
  window.petAPI.onPetSlide(() => { cancelClick(); requestAction("slide"); });
  window.petAPI.onPetOverload(() => { cancelClick(); requestAction("overload"); });
  window.petAPI.onPetDash(() => { cancelClick(); requestAction("dash"); });
  window.petAPI.onPetAttract(() => { cancelClick(); requestAction("attract"); });
  window.petAPI.onPetBoltTail(() => { cancelClick(); requestAction("bolttail"); });
  window.petAPI.onPetCharge(() => { cancelClick(); requestAction("charge"); });
  window.petAPI.onPetZapFluff(() => { cancelClick(); requestAction("zapfluff"); });
  window.petAPI.onPetDock(() => { cancelClick(); requestAction("dock"); });
  window.petAPI.onPetRespond(() => { cancelClick(); requestAction("respond"); });
  window.petAPI.onMusicPlayback((playback) => {
    if (playback === musicPlayback) return;
    musicPlayback = playback;
    musicChangedAt = performance.now();
    if (playback === "stopped" || playback === "disabled") silenceCurrentMusic = false;
  });
  window.petAPI.onPetListen(() => {
    if (!config || pressing) return;
    cancelClick();
    if (headphoneStates.has(state)) {
      listeningMode = null;
      silenceCurrentMusic = musicPlayback === "playing" || musicPlayback === "paused";
    } else if (listeningEntryStates.has(state)) {
      listeningMode = "manual";
      resumeListening = false;
      startListening();
    }
  });
  window.petAPI.onDiagState((s) => setState(s, { force: true }));
  window.petAPI.onWalkBounce((dir) => {
    if (state === "slide" || state === "skill_dash") {
      // 停止移窗，保留原片的刹车与站稳段。
      wallStopped = true;
      return;
    }
    if (state !== "walk" && state !== "run") return;
    if (runningToWall) { setState("climb", { force: true, atWall: true }); return; }
    if (turnUntil || dir === walkDir) return;
    turnDir = dir;
    turnUntil = performance.now() + 145;
    walkRemain = Math.max(walkRemain, 850);
  });
  // 已经顶到工作区上沿，再爬也出不去，直接收势回待机
  window.petAPI.onClimbEdge(() => { if (state === "climb") setState("idle", { force: true }); });
  // 验收钩子：按画布坐标模拟"悬挂中，绳子接到这里"，供截图核对绳子的接法（不影响正常运行）
  window.__pipaRope = (x, y) => {
    ropeEnd = { x, y };
    setState("drag", { force: true });
    paint();
  };
  function setupClickThrough() {
    // 悬停在宠物本体（非透明像素）上时可交互，空白处穿透；本体悬停加一圈提示光环
    let pending = null, rafId = 0;
    document.addEventListener("mousemove", (e) => {
      if (!clickThrough || pressing) return;
      pending = e;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (!clickThrough || pressing) { pending = null; return; }
        if (!pending) return;
        const onPet = hitPet(pending);
        pending = null;
        window.petAPI.applyClickThrough(!onPet);
        stageEl.classList.toggle("grab-hint", onPet);
      });
    });
  }
  // 鼠标移到本体上：先好奇张望一次（带冷却）；一直停在本体上超过 hugDwellSec 秒则抱一抱。
  let lastCuriousAt = -Infinity;
  let hoverSince = 0, hugTimer = 0, lookTimer = 0;
  function dropHover() {
    hoverSince = 0;
    clearTimeout(hugTimer);
    clearTimeout(lookTimer);
    hugTimer = lookTimer = 0;
  }
  function canHover() {
    return !quiet && !hidden && !menuOpen && !reducedMotion && !pressing && !clickTimer && state === "idle";
  }
  function setupCuriosity() {
    document.addEventListener("mousemove", (e) => {
      if (!config || !curImg) return;
      if (!hitPet(e)) { dropHover(); return; }
      if (hoverSince || !canHover()) return;
      hoverSince = performance.now();
      const b = config.behaviors;
      lookTimer = setTimeout(() => {
        const now = performance.now();
        if (!canHover() || !hitPet(e) || now - lastCuriousAt < b.curiousCooldownSec * 1000) return;
        lastCuriousAt = now;
        noteInput();
        setState("curious", { automatic: true });
      }, b.hoverDelayMs);
      hugTimer = setTimeout(() => {
        if (canHover() && hitPet(e)) {
          noteInput();
          setState("hug", { automatic: true, force: true });
        }
        hoverSince = 0;
      }, b.hugDwellSec * 1000);
    });
    document.addEventListener("mouseleave", () => dropHover());
  }
  function hitPet(e) {
    const img = curImg;
    if (!img || !img.naturalWidth) return true;
    const w = img.naturalWidth;
    const r = stageEl.getBoundingClientRect();
    const screenX = Math.floor((e.clientX - r.left) / r.width * w - Math.round(swayX));
    const x = facing() < 0 ? w - 1 - screenX : screenX;
    const pose = behavior.poseFor(state, performance.now() - stateAt, reducedMotion, config.animations[state]?.authored === true);
    const py = (e.clientY - r.top) / r.height * w;
    const hang = hangY > 0 ? Math.min(Math.round(hangY), bottomRoomOf(img)) : 0;
    const y = Math.floor((py - (230 - 230 * pose.sy - pose.lift)) / pose.sy - hang);
    if (x < 0 || y < 0 || x >= w || y >= w) return false;
    const m = alphaMapOf(img);
    return m ? m[y * w + x] > 20 : true;
  }

  // ---------- 首次引导（仅第一次启动，之后不再出现） ----------
  async function runOnboarding() {
    onboarding = true;
    const seq = ["拖我到处走～", "点我有话说", "双击看看我的开心回应", "右键可以睡觉、调大小", "系统托盘里那个圆点就是我"];
    for (const t of seq) {
      if (state !== "idle" || pressing || quiet || menuOpen || hidden || clickTimer) break;
      showBubble(t);
      await new Promise((r) => setTimeout(r, 2600));
    }
    onboarding = false;
    window.petAPI.markOnboarded();
  }

  // ---------- 调度：睡眠时降频节流，其余用 rAF ----------
  let tickHandle = 0, tickIsTimeout = false;
  function scheduleTick() {
    if (tickHandle) {
      if (tickIsTimeout) clearTimeout(tickHandle);
      else cancelAnimationFrame(tickHandle);
    }
    tickHandle = 0;
    if (hidden || !curImg) return;
    // 稳定待机与睡眠按下一帧的剩余时间唤醒，仍交给 rAF 对齐显示刷新。
    const resting = (state === "idle" || state === "sleep") && transStart < 0 && !pressing && !swayX && !hangY;
    const wait = resting ? lastFrameAt + 1000 / config.animations[state].fps - performance.now() - 16 : 0;
    tickIsTimeout = wait > 5;
    const callback = (now) => { tickHandle = 0; tick(now); };
    tickHandle = tickIsTimeout
      ? setTimeout(() => {
          tickIsTimeout = false;
          tickHandle = requestAnimationFrame(callback);
        }, wait)
      : requestAnimationFrame(callback);
  }

  // ---------- 启动 ----------
  fetch(cfgUrl).then(r => r.json()).then(async (c) => {
    config = c;
    const tr = (config.behaviors && config.behaviors.transition) || {};
    transMs = Math.max(60, Math.min(360, tr.ms || DEFAULT_TRANS_MS));
    const loadingAt = performance.now();
    await loadAll();
    perf.loadMs = Math.round(performance.now() - loadingAt);
    noteInput();
    showFrame(frames.idle[0], "idle");
    lastFrameAt = performance.now();
    scheduleTick();
    if (config.bubble && config.bubble.enabled) {
      window.petAPI.getOnboarded().then((done) => { if (!done) runOnboarding(); });
    }
  });
})();
