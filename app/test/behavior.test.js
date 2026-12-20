const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { advanceAnimationClock } = require("../src/renderer/timing");
const petBehavior = require("../src/renderer/behavior");
const { animations: animationConfig, behaviors: behaviorConfig } = require("../src/renderer/config.json");
const ENTER_MS = animationConfig.sleep_enter.frameCount / animationConfig.sleep_enter.fps * 1000;
const EXIT_MS = animationConfig.sleep_exit.frameCount / animationConfig.sleep_exit.fps * 1000;
const INTERACT_MS = animationConfig.interact.frameCount / animationConfig.interact.fps * 1000;
const HAPPY_MS = animationConfig.happy.frameCount / animationConfig.happy.fps * 1000;
const DROP_MS = animationConfig.drop.frameCount / animationConfig.drop.fps * 1000;
const ROLL_MS = animationConfig.roll.frameCount / animationConfig.roll.fps * 1000;
const SATISFIED_MS = animationConfig.satisfied.frameCount / animationConfig.satisfied.fps * 1000;
const CURIOUS_MS = animationConfig.curious.frameCount / animationConfig.curious.fps * 1000;
const HUG_MS = animationConfig.hug.frameCount / animationConfig.hug.fps * 1000;
const JUMP_MS = animationConfig.jump.frameCount / animationConfig.jump.fps * 1000;
const LICK_MS = animationConfig.lick.frameCount / animationConfig.lick.fps * 1000;
const TOSS_MS = animationConfig.toss.frameCount / animationConfig.toss.fps * 1000;
const CLIMB_MS = animationConfig.climb.repeatCount * animationConfig.climb.frameCount / animationConfig.climb.fps * 1000;
const SLIDE_MS = animationConfig.slide.frameCount / animationConfig.slide.fps * 1000;
const OVERLOAD_MS = animationConfig.skill_overload.frameCount / animationConfig.skill_overload.fps * 1000;
const DASH_MS = animationConfig.skill_dash.frameCount / animationConfig.skill_dash.fps * 1000;
const ATTARCT_MS = animationConfig.skill_attract.frameCount / animationConfig.skill_attract.fps * 1000;
const BOLTTAIL_MS = animationConfig.skill_bolttail.frameCount / animationConfig.skill_bolttail.fps * 1000;
const CHARGE_MS = animationConfig.skill_charge.frameCount / animationConfig.skill_charge.fps * 1000;
const ZAPFLUFF_MS = animationConfig.skill_zapfluff.frameCount / animationConfig.skill_zapfluff.fps * 1000;
const DOCK_MS = animationConfig.entrance_dock.frameCount / animationConfig.entrance_dock.fps * 1000;
const RESPOND_MS = animationConfig.skill_response.frameCount / animationConfig.skill_response.fps * 1000;
const PUT_ON_MS = animationConfig.headphone_put_on.frameCount / animationConfig.headphone_put_on.fps * 1000;
const LISTEN_MS = animationConfig.headphone_listen.frameCount / animationConfig.headphone_listen.fps * 1000;
const TAKE_OFF_MS = animationConfig.headphone_take_off.frameCount / animationConfig.headphone_take_off.fps * 1000;

async function boot(behaviors = {}, random = null, sampleAlpha = null) {
  const docEvents = {}, winEvents = {}, callbacks = {};
  let now = 1000, id = 0;
  const timers = new Map(), rafs = new Map();
  const classes = { add() {}, remove() {}, toggle() {} };
  let speech = null;
  const pixels = new Uint8Array(256 * 256 * 4).fill(255);
  if (sampleAlpha) {
    for (let i=0; i<65536; i++) pixels[i*4+3] = sampleAlpha(i%256, Math.floor(i/256));
  }
  const ctx = new Proxy({ getImageData: () => ({ data: pixels }) },
    { get: (obj, key) => obj[key] || (() => {}) });
  const canvas = { width: 256, height: 256, getContext: () => ctx };
  // Only observe the visible canvas, not the offscreen masks used by pickStart.
  const layers = [];
  const display = Object.assign(Object.create(ctx), {
    clearRect() { layers.length = 0; },
    drawImage(img) { layers.push(img.src); }
  });
  const petCanvas = { ...canvas, getContext: () => display };
  const element = { classList: classes, getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 }) };
  class Image {
    naturalWidth = 256;
    decode() { return Promise.resolve(); }
    set src(url) { this.url = url; queueMicrotask(() => fs.existsSync(fileURLToPath(url)) ? this.onload() : this.onerror()); }
    get src() { return this.url; }
  }
  // 记录渲染端下发的位移类调用（walkStep / climbStep / jumpAt ...），供断言"真的挪了窗"
  const calls = [];
  const api = new Proxy({ getSettings: async () => ({}), getOnboarded: async () => true,
    setBubble: (text) => { speech = text; } }, {
    get: (obj, key) => obj[key] || (key.startsWith("on")
      ? (fn) => { callbacks[key] = fn; }
      : (...args) => { calls.push([key, ...args]); })
  });
  const win = { advanceAnimationClock, petBehavior, petAPI: api, matchMedia: () => ({ matches: false }),
    addEventListener: (name, cb) => { winEvents[name] = cb; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"), {
    URL, Image, Uint8Array, Map, Promise, performance: { now: () => now },
    Math: random ? Object.assign(Object.create(Math), { random }) : Math,
    location: { href: pathToFileURL(path.join(__dirname, "../src/renderer/index.html")).href },
    fetch: async (url) => ({ ok: true,
      json: async () => { const c = JSON.parse(fs.readFileSync(fileURLToPath(url), "utf8"));
        Object.assign(c.behaviors, { activityDelaySec: 0, ...behaviors }); return c; },
      text: async () => fs.readFileSync(fileURLToPath(url), "utf8") }),
    document: { getElementById: (name) => name === "cv" ? petCanvas : element,
      createElement: () => canvas, body: element, addEventListener: (name, cb) => { docEvents[name] = cb; } },
    window: win,
    setTimeout: (fn, ms) => { timers.set(++id, { fn, due: now + ms }); return id; },
    clearTimeout: (key) => timers.delete(key),
    requestAnimationFrame: (fn) => { rafs.set(++id, fn); return id; },
    cancelAnimationFrame: (key) => rafs.delete(key)
  });
  await new Promise(setImmediate);
  function advance(ms, refreshMs = 16) {
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + refreshMs);
      const batch = [...rafs]; rafs.clear();
      batch.forEach(([, fn]) => fn(now));
      for (const [key, t] of [...timers]) if (t.due <= now && timers.delete(key)) t.fn();
      assert.ok(rafs.size <= 1, "only one playback loop may be scheduled");
    }
  }
  const mouse = (x = 100, detail = 1, buttons = 1) => ({ button: 0, detail, buttons, screenX: x, screenY: 100, clientX: x, clientY: 100 });
  const click = () => { docEvents.mousedown(mouse()); winEvents.mouseup(mouse(100, 1, 0)); };
  const doubleClick = () => {
    click(); advance(80); docEvents.mousedown(mouse(100, 2));
    winEvents.mouseup(mouse(100, 2, 0)); docEvents.dblclick(mouse(100, 2, 0));
  };
  const grab = () => { docEvents.mousedown(mouse()); advance(120); winEvents.mousemove(mouse(140)); };
  return { advance, click, doubleClick, grab, callbacks, calls, docEvents, winEvents, mouse, speech: () => speech,
    state: () => win.__pipaPerf.state, trace: () => win.__pipaPerf.transitions, direction: () => win.__pipaPerf.direction,
    image: () => win.__pipaPerf.image, perf: win.__pipaPerf, element, layers };
}

test("single click responds; double click supersedes the pending single and recovers", async () => {
  const p = await boot();
  p.click(); p.advance(behaviorConfig.doubleClickMs);
  assert.equal(p.state(), "interact");
  assert.ok(p.speech()?.length > 0, "interaction text is sent to the external bubble");
  p.advance(INTERACT_MS); assert.equal(p.state(), "idle");
  p.doubleClick(); assert.equal(p.state(), "happy");
  p.advance(300); assert.equal(p.state(), "happy", "no delayed single steals happy response");
  p.advance(HAPPY_MS - 300 + 20); assert.equal(p.state(), "idle");
});

test("detected music puts on headphones once, pauses in place and takes them off after playback ends", async () => {
  const p = await boot();
  p.callbacks.onMusicPlayback("playing");
  p.advance(2400);
  assert.equal(p.state(), "idle");
  p.advance(140);
  assert.equal(p.state(), "headphone_put_on");
  p.advance(PUT_ON_MS);
  assert.equal(p.state(), "headphone_listen");
  p.callbacks.onMusicPlayback("paused");
  p.advance(LISTEN_MS + 50);
  assert.equal(p.state(), "headphone_pause");
  assert.match(p.image(), /\/headphone_listen\/frame_000\.png$/);
  p.callbacks.onMusicPlayback("playing");
  p.advance(50);
  assert.equal(p.state(), "headphone_listen");
  assert.equal(p.trace().filter(({ state }) => state === "headphone_put_on").length, 1);
  p.callbacks.onMusicPlayback("stopped");
  p.advance(8500);
  assert.equal(p.state(), "headphone_pause");
  p.advance(650);
  assert.equal(p.state(), "headphone_take_off");
  p.advance(TAKE_OFF_MS + 50);
  assert.equal(p.state(), "idle");
});

test("manual listening works in quiet mode and grabbing takes priority", async () => {
  const p = await boot();
  p.callbacks.onQuietChanged(true);
  p.callbacks.onMusicPlayback("playing");
  p.advance(3000);
  assert.equal(p.state(), "idle");
  p.callbacks.onPetListen();
  p.advance(PUT_ON_MS + 40);
  assert.equal(p.state(), "headphone_listen");
  p.grab();
  assert.equal(p.state(), "drag");
  p.winEvents.mouseup(p.mouse(140, 1, 0));
  assert.equal(p.state(), "fall");
  p.callbacks.onImpact();
  p.advance(DROP_MS + 130);
  assert.equal(p.state(), "headphone_listen");
  assert.equal(p.trace().filter(({ state }) => state === "headphone_put_on").length, 1);
  p.callbacks.onPetListen();
  p.advance(LISTEN_MS + 50);
  assert.equal(p.state(), "headphone_take_off");
  p.advance(TAKE_OFF_MS + 3000);
  assert.equal(p.state(), "idle");
});

test("authored click plays its full response, ignores repeated singles, and permits grabbing", async () => {
  const p = await boot();
  p.click(); p.advance(behaviorConfig.doubleClickMs);
  assert.match(p.image(), /\/interact\/frame_000\.png$/);
  p.advance(1000);
  assert.equal(p.state(), "interact", "the old 650ms timeout must not truncate the response");
  const entering = p.trace().filter((t) => t.state === "interact").length;
  p.click(); p.advance(260);
  assert.equal(p.trace().filter((t) => t.state === "interact").length, entering);
  assert.match(p.image(), /\/interact\/frame_0[23]\d\.png$/, "repeat click does not restart playback");
  p.advance(INTERACT_MS - 1450);
  assert.equal(p.state(), "interact");
  const frame = Number(p.image().match(/\/interact\/frame_(\d+)\.png$/)?.[1]);
  assert.ok(frame >= animationConfig.interact.frameCount - 6, "closing pose is shown before returning to idle");
  p.advance(250); assert.equal(p.state(), "idle");
  p.click(); p.advance(behaviorConfig.doubleClickMs); p.grab();
  assert.equal(p.state(), "drag");
  for (const elapsed of [0, 325, 1000, 3000]) {
    assert.deepEqual(petBehavior.poseFor("interact", elapsed, false, true), { sy: 1, lift: 0, z: 0 });
  }
});

test("a hop from idle draws a single pose from the first frame", async () => {
  const p = await boot();
  p.advance(420);
  p.doubleClick();
  assert.equal(p.state(), "happy");
  for (let i = 0; i < 6; i++) {
    assert.deepEqual(p.layers, [p.image()], "the idle paws and tail must not show through");
    p.advance(16);
  }
});

test("authored happy preserves its complete hop, ignores repeat double clicks, and permits a grab", async () => {
  const p = await boot();
  p.doubleClick();
  assert.match(p.image(), /\/happy\/frame_000\.png$/);
  p.advance(1200);
  assert.equal(p.state(), "happy", "the old 900ms timeout must not cut the hop short");
  const entries = p.trace().filter(t => t.state === "happy").length;
  p.doubleClick();
  assert.equal(p.trace().filter(t => t.state === "happy").length, entries);
  p.advance(HAPPY_MS - 1280 - 60);
  assert.equal(p.state(), "happy");
  const frame = Number(p.image().match(/\/happy\/frame_(\d+)\.png$/)?.[1]);
  assert.ok(frame >= animationConfig.happy.frameCount - 3 && frame < animationConfig.happy.frameCount,
    "the standing settle plays before idle");
  p.advance(120); assert.equal(p.state(), "idle");
  p.doubleClick(); p.advance(1000); p.grab();
  assert.equal(p.state(), "drag");
  for (const elapsed of [0, 450, 1500, 3000])
    assert.deepEqual(petBehavior.poseFor("happy", elapsed, false, true), {sy:1,lift:0,z:0});
});

test("chomp plays entry, two real loops and complete exit; repeat actions cannot steal it", async () => {
  const { chomp_enter: enter, chomp: loop, chomp_exit: exit } = animationConfig;
  const enterMs = enter.frameCount / enter.fps * 1000;
  const loopMs = loop.frameCount * loop.repeatCount / loop.fps * 1000;
  const exitMs = exit.frameCount / exit.fps * 1000;
  const p = await boot({ idleBubbleSec: 0.05 });
  p.advance(100);
  assert.ok(p.speech(), "start while an idle bubble is visible");
  p.callbacks.onPetChomp();
  assert.equal(p.state(), "chomp_enter");
  assert.equal(p.speech(), null, "chomp must clear the idle bubble");
  assert.match(p.image(), /\/chomp_enter\/frame_000\.png$/);
  p.advance(enterMs + 20);
  assert.equal(p.state(), "chomp");
  p.callbacks.onPetChomp(); p.doubleClick(); p.callbacks.onPetSleep();
  assert.equal(p.state(), "chomp");
  p.advance(loopMs);
  assert.equal(p.state(), "chomp_exit");
  assert.equal(p.speech(), null, "the bubble stays hidden during recovery");
  p.advance(exitMs + 30);
  assert.equal(p.state(), "idle");
  for(const elapsed of [0, enterMs + 20, enterMs + loopMs + 40]) {
    const q=await boot(); q.callbacks.onPetChomp(); q.advance(elapsed); q.grab();
    assert.equal(q.state(),"drag");
    q.callbacks.onPetChomp(); assert.equal(q.state(),"drag");
  }
  const s=await boot(); s.callbacks.onPetSleep(); s.callbacks.onPetChomp();
  s.advance(ENTER_MS+30); assert.equal(s.state(),"sleep", "chomp must not queue an unwanted wake");
});

test("satisfied plays through its recovery, ignores repeat requests and permits grabbing", async () => {
  const p=await boot();
  p.callbacks.onPetSatisfied();
  assert.equal(p.state(),"satisfied");
  assert.match(p.image(),/\/satisfied\/frame_000\.png$/);
  p.advance(SATISFIED_MS - 350);
  assert.equal(p.state(),"satisfied");
  const frame = Number(p.image().match(/\/satisfied\/frame_(\d+)\.png$/)?.[1]);
  assert.ok(frame >= animationConfig.satisfied.frameCount - 10, "the authored recovery must be loaded and drawn");
  const entries=p.trace().filter(t=>t.state==='satisfied').length;
  p.callbacks.onPetSatisfied(); p.callbacks.onPetChomp(); p.doubleClick(); p.callbacks.onPetSleep();
  assert.equal(p.trace().filter(t=>t.state==='satisfied').length,entries);
  assert.equal(p.state(),'satisfied');
  p.advance(350); assert.equal(p.state(),'idle');
  p.callbacks.onPetSatisfied(); p.advance(1500); p.grab(); assert.equal(p.state(),'drag');
  p.callbacks.onPetSatisfied(); assert.equal(p.state(),'drag');
  const q=await boot(); q.callbacks.onPetSleep(); q.callbacks.onPetSatisfied();
  q.advance(ENTER_MS+30); assert.equal(q.state(),'sleep');
  q.callbacks.onHome(); q.callbacks.onPetChomp(); q.callbacks.onPetSatisfied();
  assert.equal(q.state(),'chomp_enter');
});

test("hungry completes entry, two cycles and exit; busy requests are ignored, grabbing wins", async () => {
  const p=await boot(); p.callbacks.onPetHungry();
  assert.equal(p.state(),'hungry_enter'); assert.match(p.image(),/\/hungry_enter\/frame_000\.png$/);
  p.advance(105/24*1000+20); assert.equal(p.state(),'hungry');
  p.callbacks.onPetHungry(); p.callbacks.onPetChomp(); p.callbacks.onPetSatisfied(); p.doubleClick(); p.callbacks.onPetSleep();
  assert.equal(p.state(),'hungry');
  p.advance(22/24*2000); assert.equal(p.state(),'hungry_exit');
  p.advance(66/24*1000+30); assert.equal(p.state(),'idle');
  for(const elapsed of [0,105/24*1000+20,105/24*1000+22/24*2000+40]) {
    const q=await boot(); q.callbacks.onPetHungry(); q.advance(elapsed); q.grab(); assert.equal(q.state(),'drag');
    q.callbacks.onPetHungry(); assert.equal(q.state(),'drag');
  }
  const s=await boot(); s.callbacks.onPetSleep(); s.callbacks.onPetHungry();
  s.advance(ENTER_MS+30); assert.equal(s.state(),'sleep');
  s.callbacks.onHome(); s.callbacks.onPetChomp(); s.callbacks.onPetHungry(); assert.equal(s.state(),'chomp_enter');
});

test("roll plays its full single action, ignores busy requests and permits grabbing", async () => {
  const p=await boot(); p.callbacks.onPetRoll();
  assert.equal(p.state(),'roll'); assert.match(p.image(),/\/roll\/frame_000\.png$/);
  p.advance(ROLL_MS - 80); assert.equal(p.state(),'roll');
  const tailFrame = Number(p.image().match(/\/roll\/frame_(\d+)\.png$/)?.[1]);
  assert.ok(tailFrame >= animationConfig.roll.frameCount - 3, 'the recovery must reach its final poses');
  const entries=p.trace().filter(t=>t.state==='roll').length;
  p.callbacks.onPetRoll(); p.callbacks.onPetHungry(); p.callbacks.onPetSatisfied();
  p.callbacks.onPetChomp(); p.callbacks.onPetSleep(); p.docEvents.dblclick(p.mouse(100, 2, 0));
  assert.equal(p.state(),'roll'); assert.equal(p.trace().filter(t=>t.state==='roll').length,entries);
  p.advance(150); assert.equal(p.state(),'idle');
  p.callbacks.onPetRoll(); p.advance(1500); p.grab(); assert.equal(p.state(),'drag');
  p.callbacks.onPetRoll(); assert.equal(p.state(),'drag');
  p.winEvents.mouseup(p.mouse(140,1,0)); p.callbacks.onPetRoll(); assert.equal(p.state(),'fall');
  for(const state of ['approach','drop','sleep_enter','sleep','sleep_exit','chomp_enter','chomp','chomp_exit','hungry_enter','hungry','hungry_exit','satisfied'])
    assert.equal(petBehavior.actionState(state,'roll'),null,`${state} must retain control`);
  const s=await boot(); s.callbacks.onPetSleep(); s.callbacks.onPetRoll();
  s.advance(ENTER_MS+30); assert.equal(s.state(),'sleep','roll must not queue an unwanted wake');
});

test("sleep menu, wake click and automatic sleep complete all three phases", async () => {
  const p = await boot({ idleTimeoutSec: 1, sleepAutoWakeSec: 0.4 });
  p.callbacks.onPetSleep(); assert.equal(p.state(), "sleep_enter");
  p.advance(ENTER_MS + 20); assert.equal(p.state(), "sleep");
  assert.match(p.image(), /\/sleep\/frame_\d+\.png$/, "sleep uses its authored frames");
  assert.equal(p.speech(), null, "the bubble stays hidden during sleep");
  p.advance(1000);
  assert.equal(p.state(), "sleep", "manual sleep never times out");
  p.click(); p.advance(260); assert.equal(p.state(), "sleep_exit");
  assert.match(p.image(), /\/sleep_exit\/frame_\d+\.png$/, "waking plays the complete authored rising motion");
  p.advance(EXIT_MS + 20); assert.equal(p.state(), "idle");
  p.advance(1020); assert.equal(p.state(), "sleep_enter");
  p.advance(ENTER_MS + 20); assert.equal(p.state(), "sleep");
  p.advance(600); assert.equal(p.state(), "sleep_exit");
  p.advance(EXIT_MS + 20); assert.equal(p.state(), "idle");
});

test("grabbing interrupts every sleep phase; clicks and menu cannot interrupt flight or landing", async () => {
  for (const phase of ["sleep_enter", "sleep", "sleep_exit"]) {
    const p = await boot();
    p.callbacks.onPetSleep();
    if (phase !== "sleep_enter") p.advance(ENTER_MS + 20);
    if (phase === "sleep_exit") p.callbacks.onPetSleep();
    assert.equal(p.state(), phase);
    p.grab(); assert.equal(p.state(), "drag");
    p.callbacks.onPetSleep(); assert.equal(p.state(), "drag");
    p.winEvents.mouseup(p.mouse(140, 1, 0)); assert.equal(p.state(), "fall");
    p.doubleClick(); p.callbacks.onPetSleep(); assert.equal(p.state(), "fall");
    p.callbacks.onApproach(); p.callbacks.onImpact(); assert.equal(p.state(), "drop");
    p.doubleClick(); p.callbacks.onPetSleep(); assert.equal(p.state(), "drop");
    p.advance(DROP_MS + 30); assert.equal(p.state(), "idle");
  }
});

test("menu invalidates a pending click; quiet mode suppresses every bubble but keeps interaction", async () => {
  const p = await boot();
  p.click(); p.callbacks.onPetSleep(); p.advance(300);
  assert.equal(p.state(), "sleep_enter", "a stale click must not wake the pet");
  p.callbacks.onHome(); p.callbacks.onQuietChanged(true);
  p.click(); p.advance(behaviorConfig.doubleClickMs); assert.equal(p.state(), "interact");
  assert.equal(p.speech(), null);
  p.advance(700); p.callbacks.onPetSleep(); p.advance(ENTER_MS + 20);
  assert.equal(p.state(), "sleep"); assert.equal(p.speech(), null);
  p.doubleClick(); assert.equal(p.state(), "sleep_exit");
  p.advance(EXIT_MS + 20); assert.equal(p.state(), "idle");
});

test("holding a click at ground contact cannot swallow impact and leave the pet stuck airborne", async () => {
  const p = await boot();
  p.grab(); p.winEvents.mouseup(p.mouse(140, 1, 0));
  assert.equal(p.state(), "fall");
  p.docEvents.mousedown(p.mouse());
  p.callbacks.onApproach(); assert.equal(p.state(), "approach");
  p.callbacks.onImpact(); assert.equal(p.state(), "drop");
  p.winEvents.mouseup(p.mouse(100, 1, 0));
  p.advance(300); assert.equal(p.state(), "drop");
  p.advance(DROP_MS - 300 + 30); assert.equal(p.state(), "idle");
});

test("long authored entry loads past frame 97 and queues early wake until the prone seam", async () => {
  const p = await boot();
  p.callbacks.onPetSleep();
  p.advance(4500);
  assert.equal(p.state(), "sleep_enter");
  assert.match(p.image(), /frame_1\d\d\.png$/, "long entry must not truncate at the old 97-frame cap");
  p.callbacks.onPetSleep();
  assert.equal(p.state(), "sleep_enter", "early wake must not cut from a half-lowered body into a prone pose");
  p.advance(ENTER_MS - 4500 + 40);
  assert.equal(p.state(), "sleep_exit");
  p.advance(EXIT_MS + 20);
  assert.equal(p.state(), "idle");
  assert.deepEqual(petBehavior.poseFor("sleep", 1000, false, true), { sy: 1, lift: 0, z: 1 });
});

test("procedural poses keep feet anchored, stay in canvas, and respect reduced motion", () => {
  for (const state of ["interact", "happy", "sleep_enter", "sleep", "sleep_exit"]) {
    for (let elapsed = 0; elapsed <= 4000; elapsed += 10) {
      const pose = petBehavior.poseFor(state, elapsed);
      assert.ok(230 - 230 * pose.sy - pose.lift >= -0.001, "top is never cropped");
      assert.ok(230 - pose.lift <= 230, "feet never pass the floor");
    }
  }
  assert.deepEqual(petBehavior.poseFor("happy", 450, true), { sy: 1, lift: 0, z: 0 });
});

test("automatic behavior weights, cooldown and attention threshold", () => {
  const pick = (rand, recent = {}, since = 200000) =>
    petBehavior.pickActivity(behaviorConfig, recent, 200000, since, () => rand);
  assert.equal(pick(0), "walk");
  assert.equal(pick(0, { walk: 190000 }), "curious");
  assert.equal(pick(0.999), "skill_attract");
  assert.notEqual(pick(0.999, {}, 120000), "skill_attract");
  assert.equal(petBehavior.delayMs(behaviorConfig.idleTimeoutSec, () => 0.5), 450000);
  assert.equal(petBehavior.delayMs(behaviorConfig.sleepAutoWakeSec, () => 0.5), 330000);
});

test("manual run is refused while a physical, sleep or special action owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "run"), "run");
  assert.equal(petBehavior.actionState("walk", "run"), "run");
  assert.equal(petBehavior.actionState("drag", "run"), null);
  assert.equal(petBehavior.actionState("sleep", "run"), null);
  assert.equal(petBehavior.actionState("chomp", "run"), null);
  assert.equal(petBehavior.actionState("roll", "run"), null);
});

test("autonomous run enters with its own stride and returns to idle", async () => {
  const p = await boot({ activityDelaySec: 0.1, activityWeights: {run:1} }, () => 0.5);
  p.advance(120);
  assert.equal(p.state(), "run");
  p.advance(5200);
  assert.equal(p.state(), "idle");
});

test("automatic outings never extend the inactivity deadline", async () => {
  const p = await boot({ activityDelaySec: 0.1, activityWeights: {walk:1}, idleTimeoutSec: 3 }, () => 0);
  p.advance(2300);
  assert.equal(p.state(), "idle");
  p.advance(750);
  assert.equal(p.state(), "sleep_enter");
});

test("quiet stops an automatic run and hover, but leaves manual animation available", async () => {
  const p = await boot({ activityDelaySec: 0.1, activityWeights: {run:1} });
  p.advance(300);
  assert.equal(p.state(), "run");
  p.callbacks.onQuietChanged(true);
  p.docEvents.mousemove(p.mouse());
  p.advance(10000);
  assert.equal(p.state(), "idle");
  assert.equal(p.speech(), null);
  p.callbacks.onPetRun();
  p.advance(300);
  assert.equal(p.state(), "run");
});

test("idle phrases wait their interval, never repeat back-to-back and clear on a silent action", async () => {
  const p = await boot({idleBubbleSec: [45,90], idleTimeoutSec: 0}, () => 0);
  p.advance(44999, 100);
  assert.equal(p.speech(), null);
  p.advance(1);
  const line = p.speech();
  assert.ok(line);
  p.advance(47500, 100);
  assert.ok(p.speech() && line !== p.speech());
  p.callbacks.onPetDash();
  assert.equal(p.speech(), null);
});

test("curious is refused while sleep, eating or a one-shot owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "curious"), "curious");
  assert.equal(petBehavior.actionState("walk", "curious"), "curious");
  assert.equal(petBehavior.actionState("run", "curious"), "curious");
  assert.equal(petBehavior.actionState("drag", "curious"), null);
  assert.equal(petBehavior.actionState("fall", "curious"), null);
  assert.equal(petBehavior.actionState("sleep", "curious"), null);
  assert.equal(petBehavior.actionState("chomp", "curious"), null);
  assert.equal(petBehavior.actionState("hungry", "curious"), null);
  assert.equal(petBehavior.actionState("roll", "curious"), null);
  assert.equal(petBehavior.actionState("satisfied", "curious"), null);
});

test("curious plays its full sequence once and returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  assert.equal(p.state(), "idle");
  p.callbacks.onPetCurious();
  assert.equal(p.state(), "curious");
  assert.match(p.image(), /\/curious\/frame_\d{3}\.png$/);
  p.advance(CURIOUS_MS - 800);
  assert.equal(p.state(), "curious", "the authored sequence must not be cut short");
  p.advance(1200);
  assert.equal(p.state(), "idle");
});

test("hovering the pet from idle triggers curious, repeat hover is damped", async () => {
  const p = await boot();
  p.advance(200);
  p.docEvents.mousemove(p.mouse());
  p.advance(behaviorConfig.hoverDelayMs);
  assert.equal(p.state(), "curious");
  p.advance(CURIOUS_MS + 400);
  assert.equal(p.state(), "idle");
  p.docEvents.mousemove(p.mouse(120));
  assert.equal(p.state(), "idle", "cooldown keeps a passing cursor from re-triggering");
});

test("hug is refused while sleep, eating or a one-shot owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "hug"), "hug");
  assert.equal(petBehavior.actionState("walk", "hug"), "hug");
  assert.equal(petBehavior.actionState("drag", "hug"), null);
  assert.equal(petBehavior.actionState("fall", "hug"), null);
  assert.equal(petBehavior.actionState("sleep", "hug"), null);
  assert.equal(petBehavior.actionState("chomp", "hug"), null);
  assert.equal(petBehavior.actionState("hungry", "hug"), null);
  assert.equal(petBehavior.actionState("roll", "hug"), null);
  assert.equal(petBehavior.actionState("satisfied", "hug"), null);
});

test("hug from the menu plays once, then returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetHug();
  assert.equal(p.state(), "hug");
  assert.match(p.image(), /\/hug\/frame_\d{3}\.png$/);
  p.advance(HUG_MS - 800);
  assert.equal(p.state(), "hug", "the authored hug must not be truncated");
  p.advance(1200);
  assert.equal(p.state(), "idle");
});

test("staying on the pet for the dwell time embraces once after the curious look", async () => {
  const p = await boot();
  const dwellMs = behaviorConfig.hugDwellSec * 1000;
  const afterCuriousMs = Math.ceil(CURIOUS_MS) + 200;
  p.advance(200);
  p.docEvents.mousemove(p.mouse());
  p.advance(behaviorConfig.hoverDelayMs);
  assert.equal(p.state(), "curious");
  p.advance(afterCuriousMs);
  assert.equal(p.state(), "idle");
  p.advance(dwellMs - behaviorConfig.hoverDelayMs - afterCuriousMs - 1);
  assert.equal(p.state(), "idle", "the dwell starts at pointer entry and must finish before hugging");
  p.advance(1);
  assert.equal(p.state(), "hug", "a long hover ends in a hug");
  p.advance(HUG_MS + 400);
  assert.equal(p.state(), "idle");
});

test("leaving the pet cancels the pending hug", async () => {
  const p = await boot();
  p.advance(200);
  p.docEvents.mousemove(p.mouse());
  p.advance(500);
  p.docEvents.mouseleave();
  p.advance(8000);
  assert.notEqual(p.state(), "hug");
});

test("jump is refused while sleep, eating or a one-shot owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "jump"), "jump");
  assert.equal(petBehavior.actionState("walk", "jump"), "jump");
  assert.equal(petBehavior.actionState("drag", "jump"), null);
  assert.equal(petBehavior.actionState("fall", "jump"), null);
  assert.equal(petBehavior.actionState("sleep", "jump"), null);
  assert.equal(petBehavior.actionState("chomp", "jump"), null);
  assert.equal(petBehavior.actionState("hungry", "jump"), null);
  assert.equal(petBehavior.actionState("roll", "jump"), null);
  assert.equal(petBehavior.actionState("satisfied", "jump"), null);
});

test("jump plays once with its lift table and returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetJump();
  assert.equal(p.state(), "jump");
  assert.match(p.image(), /\/jump\/frame_\d{3}\.png$/);
  p.advance(JUMP_MS - 900);
  assert.equal(p.state(), "jump", "the authored jump must not be truncated");
  p.advance(1300);
  assert.equal(p.state(), "idle");
});

test("lick is refused while sleep, eating or a one-shot owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "lick"), "lick");
  assert.equal(petBehavior.actionState("walk", "lick"), "lick");
  assert.equal(petBehavior.actionState("drag", "lick"), null);
  assert.equal(petBehavior.actionState("fall", "lick"), null);
  assert.equal(petBehavior.actionState("sleep", "lick"), null);
  assert.equal(petBehavior.actionState("chomp", "lick"), null);
  assert.equal(petBehavior.actionState("hungry", "lick"), null);
  assert.equal(petBehavior.actionState("roll", "lick"), null);
  assert.equal(petBehavior.actionState("satisfied", "lick"), null);
});

test("lick plays once from the menu and returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetLick();
  assert.equal(p.state(), "lick");
  assert.match(p.image(), /\/lick\/frame_\d{3}\.png$/);
  p.advance(LICK_MS - 900);
  assert.equal(p.state(), "lick", "the authored lick must not be truncated");
  p.advance(1300);
  assert.equal(p.state(), "idle");
});

test("toss is refused while sleep, eating or a one-shot owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "toss"), "toss");
  assert.equal(petBehavior.actionState("walk", "toss"), "toss");
  assert.equal(petBehavior.actionState("run", "toss"), "toss");
  assert.equal(petBehavior.actionState("drag", "toss"), null);
  assert.equal(petBehavior.actionState("fall", "toss"), null);
  assert.equal(petBehavior.actionState("sleep", "toss"), null);
  assert.equal(petBehavior.actionState("chomp", "toss"), null);
  assert.equal(petBehavior.actionState("hungry", "toss"), null);
  assert.equal(petBehavior.actionState("roll", "toss"), null);
  assert.equal(petBehavior.actionState("satisfied", "toss"), null);
});

test("toss plays its gesture once from the menu and returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetToss();
  assert.equal(p.state(), "toss");
  assert.match(p.image(), /\/toss\/frame_\d{3}\.png$/);
  p.advance(TOSS_MS - 900);
  assert.equal(p.state(), "toss", "the authored gesture must not be truncated");
  p.advance(1300);
  assert.equal(p.state(), "idle");
});

test("rollLoop is refused while sleep, eating or a one-shot owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "rollLoop"), "roll_loop");
  assert.equal(petBehavior.actionState("walk", "rollLoop"), "roll_loop");
  assert.equal(petBehavior.actionState("run", "rollLoop"), "roll_loop");
  assert.equal(petBehavior.actionState("sleep", "rollLoop"), null);
  assert.equal(petBehavior.actionState("chomp", "rollLoop"), null);
  assert.equal(petBehavior.actionState("hungry", "rollLoop"), null);
  assert.equal(petBehavior.actionState("roll", "rollLoop"), null);
  assert.equal(petBehavior.actionState("satisfied", "rollLoop"), null);
});

test("rollLoop plays four turns and a complete recovery, which a grab can interrupt", async () => {
  const p = await boot();
  const loop = animationConfig.roll_loop;
  const exit = animationConfig.roll_exit;
  const loopMs = loop.frameCount * loop.repeatCount * 1000 / loop.fps;
  const exitMs = exit.frameCount * 1000 / exit.fps;
  p.callbacks.onPetRollLoop();
  assert.equal(p.state(), "roll_loop");
  assert.match(p.image(), /\/roll_loop\/frame_\d{3}\.png$/);
  p.advance(1800);
  assert.equal(p.state(), "roll_loop", "四圈没滚完之前不许提前收势");
  p.advance(loopMs - 1800);
  assert.equal(p.state(), "roll_exit");
  assert.match(p.image(), /\/roll_exit\/frame_000\.png$/);
  p.callbacks.onPetRollLoop();
  p.callbacks.onPetSleep();
  p.docEvents.dblclick(p.mouse(100, 2, 0));
  assert.equal(p.state(), "roll_exit");
  p.advance(exitMs - 20);
  const lastFrame = String(exit.frameCount - 1).padStart(3, "0");
  assert.ok(p.image().endsWith(`/roll_exit/frame_${lastFrame}.png`));
  p.advance(40);
  assert.equal(p.state(), "idle");
  p.callbacks.onPetRollLoop();
  p.advance(loopMs + 200);
  assert.equal(p.state(), "roll_exit");
  p.grab();
  assert.equal(p.state(), "drag");
});

test("finite cycles keep their last pose and hand off after the configured number of repeats", async () => {
  const cases = [
    { trigger: "Chomp", state: "chomp", next: "chomp_exit", repeats: 2, lead: "chomp_enter" },
    { trigger: "Hungry", state: "hungry", next: "hungry_exit", repeats: 2, lead: "hungry_enter" },
    { trigger: "RollLoop", state: "roll_loop", next: "roll_exit", repeats: 4 },
    { trigger: "Charge", state: "skill_charge", next: "idle", repeats: 1 }
  ];
  for (const { trigger, state, next, repeats, lead } of cases) {
    const p = await boot();
    p.callbacks[`onPet${trigger}`]();
    if (lead) {
      const { frameCount, fps } = animationConfig[lead];
      p.advance(frameCount * 1000 / fps);
    }
    const { frameCount, fps } = animationConfig[state];
    const frameMs = 1000 / fps;
    const steps = frameCount * repeats;
    // A stalled renderer advances one pose. Each cycle must still finish in order.
    p.advance(steps * frameMs + 400, steps * frameMs + 400);
    assert.equal(p.state(), state, `${state} must survive the stall`);
    assert.ok(p.image().endsWith(`/${state}/frame_001.png`));
    p.callbacks.onPetSleep();
    p.docEvents.dblclick(p.mouse(100, 2, 0));
    assert.equal(p.state(), state, `${state} must keep control during its cycle`);
    for (let frame = 1; frame < steps; frame++) {
      assert.equal(p.state(), state);
      const expected = String(frame % frameCount).padStart(3, "0");
      assert.ok(p.image().endsWith(`/${state}/frame_${expected}.png`));
      p.advance(frameMs);
    }
    assert.equal(p.state(), next);
    if (lead) assert.ok(p.image().endsWith(`/${next}/frame_000.png`));
  }
});

test("climb is refused while sleep, eating or a one-shot owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "climb"), "climb");
  assert.equal(petBehavior.actionState("walk", "climb"), "climb");
  assert.equal(petBehavior.actionState("run", "climb"), "climb");
  assert.equal(petBehavior.actionState("drag", "climb"), null);
  assert.equal(petBehavior.actionState("fall", "climb"), null);
  assert.equal(petBehavior.actionState("sleep", "climb"), null);
  assert.equal(petBehavior.actionState("chomp", "climb"), null);
  assert.equal(petBehavior.actionState("hungry", "climb"), null);
  assert.equal(petBehavior.actionState("roll", "climb"), null);
  assert.equal(petBehavior.actionState("satisfied", "climb"), null);
});

test("climb really moves the window upwards, then settles back to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetClimb();
  assert.equal(p.state(), "climb");
  assert.match(p.image(), /\/climb\/frame_\d{3}\.png$/);
  p.advance(1000);
  const steps = p.calls.filter((c) => c[0] === "climbStep");
  assert.ok(steps.length > 0, "攀爬必须真的往上移窗，不能只在画布里做姿势");
  assert.ok(steps.every((c) => c[1] < 0), "攀爬只允许向上");
  p.advance(CLIMB_MS - 1000 - 55);
  assert.equal(p.state(), "climb", "第二圈末段必须播完");
  p.advance(100);
  assert.equal(p.state(), "idle", "两圈爬完必须收势回待机");
});

test("climb stops as soon as the window reaches the top of the work area", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetClimb();
  assert.equal(p.state(), "climb");
  p.callbacks.onClimbEdge();
  assert.equal(p.state(), "idle");
});

test("slide is refused while sleep, eating or a one-shot owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "slide"), "slide");
  assert.equal(petBehavior.actionState("walk", "slide"), "slide");
  assert.equal(petBehavior.actionState("run", "slide"), "slide");
  assert.equal(petBehavior.actionState("drag", "slide"), null);
  assert.equal(petBehavior.actionState("fall", "slide"), null);
  assert.equal(petBehavior.actionState("sleep", "slide"), null);
  assert.equal(petBehavior.actionState("chomp", "slide"), null);
  assert.equal(petBehavior.actionState("hungry", "slide"), null);
  assert.equal(petBehavior.actionState("roll", "slide"), null);
  assert.equal(petBehavior.actionState("satisfied", "slide"), null);
});

test("slide travels sideways, is fastest mid-way, and settles back to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetSlide();
  assert.equal(p.state(), "slide");
  assert.match(p.image(), /\/slide\/frame_\d{3}\.png$/);
  p.advance(SLIDE_MS - 400);
  const steps = p.calls.filter((c) => c[0] === "walkStep").map((c) => Math.abs(c[1]));
  assert.ok(steps.length > 10, "滑行必须真的横向移窗");
  const first = steps.slice(0, 4).reduce((a, b) => a + b, 0) / 4;
  const middle = steps.slice(Math.floor(steps.length / 2) - 2, Math.floor(steps.length / 2) + 2)
    .reduce((a, b) => a + b, 0) / 4;
  assert.ok(middle > first, `中段应比起势快：first=${first} middle=${middle}`);
  p.advance(600);
  assert.equal(p.state(), "idle");
});

test("slide stops moving at the wall and completes the recovery", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetSlide();
  assert.equal(p.state(), "slide");
  p.callbacks.onWalkBounce(1);
  p.advance(SLIDE_MS - 100);
  assert.equal(p.state(), "slide");
  assert.equal(p.calls.some(c => c[0] === "walkStep"), false);
  p.advance(150);
  assert.equal(p.state(), "idle");
});

test("overload is refused while sleep, eating, another one-shot or a skill owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "overload"), "skill_overload");
  assert.equal(petBehavior.actionState("walk", "overload"), "skill_overload");
  assert.equal(petBehavior.actionState("run", "overload"), "skill_overload");
  assert.equal(petBehavior.actionState("drag", "overload"), null);
  assert.equal(petBehavior.actionState("fall", "overload"), null);
  assert.equal(petBehavior.actionState("sleep", "overload"), null);
  assert.equal(petBehavior.actionState("chomp", "overload"), null);
  assert.equal(petBehavior.actionState("hungry", "overload"), null);
  assert.equal(petBehavior.actionState("roll", "overload"), null);
  assert.equal(petBehavior.actionState("satisfied", "overload"), null);
  assert.equal(petBehavior.actionState("skill_overload", "overload"), null);
});

test("overload plays the full authored arc once and returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetOverload();
  assert.equal(p.state(), "skill_overload");
  assert.match(p.image(), /\/skill_overload\/frame_\d{3}\.png$/);
  p.advance(OVERLOAD_MS - 600);
  assert.equal(p.state(), "skill_overload", "过载表演不能被提前截断");
  p.advance(900);
  assert.equal(p.state(), "idle");
});

test("dash is refused while sleep, eating or another skill owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "dash"), "skill_dash");
  assert.equal(petBehavior.actionState("walk", "dash"), "skill_dash");
  assert.equal(petBehavior.actionState("run", "dash"), "skill_dash");
  assert.equal(petBehavior.actionState("drag", "dash"), null);
  assert.equal(petBehavior.actionState("sleep", "dash"), null);
  assert.equal(petBehavior.actionState("chomp", "dash"), null);
  assert.equal(petBehavior.actionState("hungry", "dash"), null);
  assert.equal(petBehavior.actionState("roll", "dash"), null);
  assert.equal(petBehavior.actionState("satisfied", "dash"), null);
  assert.equal(petBehavior.actionState("skill_overload", "dash"), null);
  assert.equal(petBehavior.actionState("skill_dash", "dash"), null);
});

test("dash holds still while charging, then travels fast, then settles", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetDash();
  assert.equal(p.state(), "skill_dash");
  assert.match(p.image(), /\/skill_dash\/frame_\d{3}\.png$/);
  // 蓄力阶段（前 30%）几乎不该有位移
  p.advance(DASH_MS * 0.28);
  const early = p.calls.filter((c) => c[0] === "walkStep");
  assert.ok(early.length === 0, `蓄力段不该移动，实测 ${early.length} 次`);
  // 爆发段必须真的窜出去
  p.advance(DASH_MS * 0.4);
  const burst = p.calls.filter((c) => c[0] === "walkStep").map((c) => Math.abs(c[1]));
  assert.ok(burst.length > 8, "冲刺必须真的横向移窗");
  assert.ok(Math.max(...burst) >= 8, `峰值步幅应接近 pxPerFrame，实测 ${Math.max(...burst)}`);
  p.advance(DASH_MS);
  assert.equal(p.state(), "idle");
});

test("dash stops on the spot when it hits the screen edge", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetDash();
  assert.equal(p.state(), "skill_dash");
  p.callbacks.onWalkBounce(1);
  p.advance(DASH_MS - 100);
  assert.equal(p.state(), "skill_dash");
  assert.equal(p.calls.some(c => c[0] === "walkStep"), false);
  p.advance(150);
  assert.equal(p.state(), "idle");
});

test("run pauses before turning, slide chooses space, climb approaches the nearest wall", async () => {
  const p = await boot();
  p.callbacks.onPetRun();
  p.advance(500);
  p.callbacks.onWalkBounce(-1);
  const n = p.calls.length;
  p.advance(110);
  assert.equal(p.calls.length, n);
  p.advance(400);
  assert.equal(p.direction(), -1);
  assert.ok(p.calls.slice(n).some(([key, dx]) => key === "walkStep" && dx < 0));
  p.advance(5300);
  p.callbacks.onRoom({ left: 500, right: 12 });
  p.callbacks.onPetSlide();
  p.advance(1500);
  assert.equal(p.direction(), -1);
  p.advance(SLIDE_MS);
  p.callbacks.onPetClimb();
  assert.equal(p.direction(), 1);
  assert.equal(p.state(), "run");
  p.callbacks.onWalkBounce(-1);
  assert.equal(p.state(), "climb");
  p.advance(900);
  assert.ok(p.calls.some(([key, dy]) => key === "climbStep" && dy < 0));
});

test("attract is refused while sleep, eating or another skill owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "attract"), "skill_attract");
  assert.equal(petBehavior.actionState("walk", "attract"), "skill_attract");
  assert.equal(petBehavior.actionState("drag", "attract"), null);
  assert.equal(petBehavior.actionState("sleep", "attract"), null);
  assert.equal(petBehavior.actionState("chomp", "attract"), null);
  assert.equal(petBehavior.actionState("hungry", "attract"), null);
  assert.equal(petBehavior.actionState("roll", "attract"), null);
  assert.equal(petBehavior.actionState("satisfied", "attract"), null);
  assert.equal(petBehavior.actionState("skill_dash", "attract"), null);
  assert.equal(petBehavior.actionState("skill_attract", "attract"), null);
});

test("attract plays the whole pose once without moving the window and returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetAttract();
  assert.equal(p.state(), "skill_attract");
  assert.match(p.image(), /\/skill_attract\/frame_\d{3}\.png$/);
  p.advance(ATTARCT_MS - 600);
  assert.equal(p.state(), "skill_attract", "求关注的表演不能被提前截断");
  // 纯姿态动作：全程不该发位移
  assert.equal(p.calls.filter((c) => c[0] === "walkStep" || c[0] === "climbStep").length, 0,
    "attract 是原地表演，不应该移窗");
  p.advance(900);
  assert.equal(p.state(), "idle");
});

test("bolttail is refused while sleep, eating or another skill owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "bolttail"), "skill_bolttail");
  assert.equal(petBehavior.actionState("walk", "bolttail"), "skill_bolttail");
  assert.equal(petBehavior.actionState("drag", "bolttail"), null);
  assert.equal(petBehavior.actionState("sleep", "bolttail"), null);
  assert.equal(petBehavior.actionState("chomp", "bolttail"), null);
  assert.equal(petBehavior.actionState("hungry", "bolttail"), null);
  assert.equal(petBehavior.actionState("roll", "bolttail"), null);
  assert.equal(petBehavior.actionState("satisfied", "bolttail"), null);
  assert.equal(petBehavior.actionState("skill_attract", "bolttail"), null);
  assert.equal(petBehavior.actionState("skill_bolttail", "bolttail"), null);
});

test("bolttail swings the tail down and stands up without moving the window", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetBoltTail();
  assert.equal(p.state(), "skill_bolttail");
  assert.match(p.image(), /\/skill_bolttail\/frame_\d{3}\.png$/);
  p.advance(BOLTTAIL_MS - 400);
  assert.equal(p.state(), "skill_bolttail");
  assert.equal(p.calls.filter((c) => c[0] === "walkStep" || c[0] === "climbStep").length, 0,
    "拍尾是原地动作，不应该移窗");
  p.advance(700);
  assert.equal(p.state(), "idle");
});

test("charge is refused while sleep, eating or another skill owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "charge"), "skill_charge");
  assert.equal(petBehavior.actionState("walk", "charge"), "skill_charge");
  assert.equal(petBehavior.actionState("run", "charge"), "skill_charge");
  assert.equal(petBehavior.actionState("drag", "charge"), null);
  assert.equal(petBehavior.actionState("sleep", "charge"), null);
  assert.equal(petBehavior.actionState("chomp", "charge"), null);
  assert.equal(petBehavior.actionState("hungry", "charge"), null);
  assert.equal(petBehavior.actionState("roll", "charge"), null);
  assert.equal(petBehavior.actionState("satisfied", "charge"), null);
  assert.equal(petBehavior.actionState("skill_overload", "charge"), null);
  assert.equal(petBehavior.actionState("skill_charge", "charge"), null);
});

test("charge builds up, puffs once and settles back to idle without moving the window", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetCharge();
  assert.equal(p.state(), "skill_charge");
  assert.match(p.image(), /\/skill_charge\/frame_\d{3}\.png$/);
  // 必须从头播，不能因为 loop:true 就从当前轮廓挑一个"炸毛"帧起播
  assert.match(p.image(), /frame_00[0-3]\.png$/);
  p.advance(CHARGE_MS - 500);
  assert.equal(p.state(), "skill_charge");
  assert.equal(p.calls.filter((c) => c[0] === "walkStep" || c[0] === "climbStep").length, 0,
    "蓄电是原地动作，不应该移窗");
  p.advance(900);
  assert.equal(p.state(), "idle");
  p.callbacks.onPetCharge(); p.grab();
  assert.equal(p.state(), "drag");
});

test("zapfluff is refused while sleep, eating or another skill owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "zapfluff"), "skill_zapfluff");
  assert.equal(petBehavior.actionState("walk", "zapfluff"), "skill_zapfluff");
  assert.equal(petBehavior.actionState("run", "zapfluff"), "skill_zapfluff");
  assert.equal(petBehavior.actionState("drag", "zapfluff"), null);
  assert.equal(petBehavior.actionState("sleep", "zapfluff"), null);
  assert.equal(petBehavior.actionState("chomp", "zapfluff"), null);
  assert.equal(petBehavior.actionState("hungry", "zapfluff"), null);
  assert.equal(petBehavior.actionState("roll", "zapfluff"), null);
  assert.equal(petBehavior.actionState("satisfied", "zapfluff"), null);
  assert.equal(petBehavior.actionState("skill_charge", "zapfluff"), null);
  assert.equal(petBehavior.actionState("skill_zapfluff", "zapfluff"), null);
});

test("zapfluff plays the whole fluff-and-groom arc in place, then returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetZapFluff();
  assert.equal(p.state(), "skill_zapfluff");
  assert.match(p.image(), /\/skill_zapfluff\/frame_\d{3}\.png$/);
  p.advance(ZAPFLUFF_MS - 600);
  assert.equal(p.state(), "skill_zapfluff", "炸毛表演不能被提前截断");
  assert.equal(p.calls.filter((c) => c[0] === "walkStep" || c[0] === "climbStep").length, 0,
    "炸毛是原地动作，不应该移窗");
  p.advance(900);
  assert.equal(p.state(), "idle");
});

test("dock is refused while sleep, eating or a one-shot/skill owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "dock"), "entrance_dock");
  assert.equal(petBehavior.actionState("walk", "dock"), "entrance_dock");
  assert.equal(petBehavior.actionState("run", "dock"), "entrance_dock");
  assert.equal(petBehavior.actionState("drag", "dock"), null);
  assert.equal(petBehavior.actionState("sleep", "dock"), null);
  assert.equal(petBehavior.actionState("chomp", "dock"), null);
  assert.equal(petBehavior.actionState("hungry", "dock"), null);
  assert.equal(petBehavior.actionState("roll", "dock"), null);
  assert.equal(petBehavior.actionState("satisfied", "dock"), null);
  assert.equal(petBehavior.actionState("skill_zapfluff", "dock"), null);
  assert.equal(petBehavior.actionState("entrance_dock", "dock"), null);
});

test("dock drops in, lands and settles to idle without moving the window", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetDock();
  assert.equal(p.state(), "entrance_dock");
  assert.match(p.image(), /\/entrance_dock\/frame_\d{3}\.png$/);
  p.advance(DOCK_MS - 600);
  assert.equal(p.state(), "entrance_dock", "入场表演不能被提前截断");
  assert.equal(p.calls.filter((c) => c[0] === "walkStep" || c[0] === "climbStep").length, 0,
    "入场是画布内的下落表演，不应该移窗");
  p.advance(900);
  assert.equal(p.state(), "idle");
});

test("respond is refused while sleep, eating or a one-shot/skill owns the pet", () => {
  assert.equal(petBehavior.actionState("idle", "respond"), "skill_response");
  assert.equal(petBehavior.actionState("walk", "respond"), "skill_response");
  assert.equal(petBehavior.actionState("run", "respond"), "skill_response");
  assert.equal(petBehavior.actionState("drag", "respond"), null);
  assert.equal(petBehavior.actionState("sleep", "respond"), null);
  assert.equal(petBehavior.actionState("chomp", "respond"), null);
  assert.equal(petBehavior.actionState("hungry", "respond"), null);
  assert.equal(petBehavior.actionState("roll", "respond"), null);
  assert.equal(petBehavior.actionState("satisfied", "respond"), null);
  assert.equal(petBehavior.actionState("entrance_dock", "respond"), null);
  assert.equal(petBehavior.actionState("skill_response", "respond"), null);
});

test("respond plays the full perk-up arc in place, then returns to idle", async () => {
  const p = await boot();
  p.advance(200);
  p.callbacks.onPetRespond();
  assert.equal(p.state(), "skill_response");
  assert.match(p.image(), /\/skill_response\/frame_\d{3}\.png$/);
  p.advance(RESPOND_MS - 600);
  assert.equal(p.state(), "skill_response", "应答表演不能被提前截断");
  assert.equal(p.calls.filter((c) => c[0] === "walkStep" || c[0] === "climbStep").length, 0,
    "应答是原地动作，不应该移窗");
  p.advance(900);
  assert.equal(p.state(), "idle");
});

test("a slow native double click never flashes a single response", async () => {
  const p = await boot();
  p.click(); p.advance(410);
  p.docEvents.mousedown(p.mouse(100, 2));
  p.winEvents.mouseup(p.mouse(100, 2, 0));
  p.docEvents.dblclick(p.mouse(100, 2, 0));
  p.advance(600);
  assert.equal(p.state(), "happy");
  assert.ok(!p.trace().some(t => t.state === "interact"));
});
test("brief hover does not interrupt idle", async () => {
  const p = await boot();
  p.docEvents.mousemove(p.mouse());
  p.advance(200);
  p.docEvents.mouseleave();
  p.advance(6200);
  assert.equal(p.trace().length, 0);
});

test("a mirrored pet can be grabbed only on its reflected silhouette", async () => {
  const p = await boot({}, null, x => x >= 148 ? 255 : 0);
  p.callbacks.onRoom({left: 840, right: 10});
  p.callbacks.onPetSlide();
  p.advance(SLIDE_MS + 150);
  p.docEvents.mousedown(p.mouse(180));
  p.winEvents.mousemove(p.mouse(160));
  assert.equal(p.state(),"idle");
  p.grab();
  assert.equal(p.state(),"drag");
});

test("opening a menu stops autonomous travel, a hidden pet stops painting, resume never catches up", async () => {
  const p = await boot({activityDelaySec: 0.2, activityWeights: { walk:1 }, idleBubbleSec:0.5});
  p.advance(400);
  assert.equal(p.state(),"walk");
  p.callbacks.onMenuOpen(true);
  p.advance(15000);
  assert.equal(p.state(),"idle");
  assert.equal(p.speech(),null);
  p.callbacks.onMenuOpen(false);
  p.callbacks.onVisibility(false);
  const drawn = p.perf.drawn;
  p.advance(600000, 1000);
  assert.equal(p.perf.drawn,drawn);
  p.callbacks.onVisibility(true);
  p.advance(150);
  assert.equal(p.state(),"idle");
  assert.ok(p.perf.drawn > drawn && p.perf.drawn <= drawn + 4);
});

test("eight simulated hours keep activity bounded and preserve repeated sleep and wake cycles", async () => {
  let seed = 293;
  const p = await boot(behaviorConfig, () => ((seed = (Math.imul(seed, 1664525)+1013904223)>>>0) / 4294967296));
  for (let hour=0;hour<8;hour++) {
    p.advance(3600000, 50);
    const log = p.trace();
    assert.ok(log.some(t => t.state === "sleep"));
    assert.ok(log.some(t => t.state === "sleep_exit"));
    assert.ok(log.length <= 100 && p.perf.maskCount <= 64);
    assert.ok(log.every(t => t.state === "idle" || t.state.startsWith("sleep") || behaviorConfig.activityWeights[t.state]));
  }
});

test("a delayed tick still presents the end of a single play before idle", async () => {
  const p = await boot();
  p.callbacks.onPetHug();
  p.advance(HUG_MS - 80);
  p.advance(150, 150);
  assert.equal(p.state(), "hug");
  assert.equal(p.perf.frame, animationConfig.hug.frameCount - 1);
  p.advance(50);
  assert.equal(p.state(), "idle");
});

test("a manual run finishes on a contact frame and the next idle keeps its direction", async () => {
  for (const rand of [0.07, 0.34, 0.63, 0.93]) {
    const p = await boot({}, () => rand);
    p.callbacks.onPetRun();
    p.advance(660);
    p.callbacks.onWalkBounce(-1);
    let last;
    for (let n = 0; n < 400 && p.state() === "run"; n++) {
      last = p.perf.frame;
      p.advance(16);
    }
    assert.equal(p.state(), "idle");
    assert.equal(p.direction(), -1);
    assert.ok(animationConfig.run.stopFrames.includes(last));
  }
});

test("a menu command interrupts the approach only by an actual grab, clearing the busy state", async () => {
  const p = await boot();
  p.callbacks.onRoom({left: 250, right: 950});
  p.callbacks.onPetClimb();
  p.callbacks.onPetJump();
  assert.equal(p.state(), "run");
  assert.equal(p.direction(), -1);
  const status = () => p.calls.filter(c => c[0] === "reportAction").at(-1);
  assert.deepEqual(status(), ["reportAction", "run", true]);
  p.grab();
  assert.deepEqual(status(), ["reportAction", "drag", false]);
  p.callbacks.onWalkBounce(1);
  assert.equal(p.state(), "drag");
});

test("idle random choices and bubbles stay out of a manual performance", async () => {
  const p = await boot({ activityDelaySec:0.1, idleBubbleSec:0.2 });
  p.callbacks.onPetDock();
  p.advance(DOCK_MS - 200);
  assert.equal(p.state(),"entrance_dock");
  assert.equal(p.speech(),null);
  assert.equal(p.trace().length,1);
});

test("idle breath reduces only outward motion between the chin and feet", () => {
  const { breathAmplitude, exhaleFrame, frameCount } = animationConfig.idle;
  assert.ok(exhaleFrame >= 0 && exhaleFrame < frameCount);
  const inset = y => petBehavior.bellyInset(y, 200, 191, breathAmplitude);
  assert.equal(inset(130), 0);
  assert.equal(inset(219), 0);
  assert.ok(inset(132) < inset(137) && inset(217) < inset(210));
  assert.ok(Math.abs(9 - inset(175) - 3.15) < 0.01);
  assert.equal(petBehavior.bellyInset(175, 190, 191, breathAmplitude), 0);
  assert.equal(petBehavior.bellyInset(175, 200, 191, 1), 0);
});
