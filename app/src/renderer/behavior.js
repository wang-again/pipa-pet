// Shared behavior rules and procedural motion for sprite sequences or still poses.
(function (root) {
  const physical = new Set(["drag", "fall", "approach", "drop"]);
  const sleeping = new Set(["sleep_enter", "sleep", "sleep_exit"]);
  const eating = new Set(["chomp_enter", "chomp", "chomp_exit"]);
  const hungry = new Set(["hungry_enter", "hungry", "hungry_exit"]);
  function actionState(state, action) {
    if (physical.has(state)) return null;
    if (["satisfied", "roll", "roll_loop", "roll_exit", "skill_charge"].includes(state)) return null;
    if (hungry.has(state)) return null;
    if (action === "run") {
      if (sleeping.has(state) || eating.has(state) || state === "satisfied" || state === "roll") return null;
      return "run";
    }
    if (action === "roll") return sleeping.has(state) || eating.has(state) ? null : "roll";
    if (action === "rollLoop") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (state === "satisfied" || state === "roll") return null;
      return "roll_loop";
    }
    if (action === "toss") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (state === "satisfied" || state === "roll") return null;
      return "toss";
    }
    if (action === "lick") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (state === "satisfied" || state === "roll") return null;
      return "lick";
    }
    if (action === "jump") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (state === "satisfied" || state === "roll") return null;
      return "jump";
    }
    if (action === "hug") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (state === "satisfied" || state === "roll") return null;
      return "hug";
    }
    if (action === "curious") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (state === "satisfied" || state === "roll") return null;
      return "curious";
    }
    if (action === "climb") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (state === "satisfied" || state === "roll") return null;
      return "climb";
    }
    if (action === "respond") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (["satisfied", "roll", "skill_overload", "skill_dash", "skill_attract",
           "skill_bolttail", "skill_charge", "skill_zapfluff", "entrance_dock",
           "skill_response"].includes(state)) return null;
      return "skill_response";
    }
    if (action === "dock") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (["satisfied", "roll", "skill_overload", "skill_dash", "skill_attract",
           "skill_bolttail", "skill_charge", "skill_zapfluff", "entrance_dock"].includes(state)) return null;
      return "entrance_dock";
    }
    if (action === "zapfluff") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (["satisfied", "roll", "skill_overload", "skill_dash", "skill_attract",
           "skill_bolttail", "skill_charge", "skill_zapfluff"].includes(state)) return null;
      return "skill_zapfluff";
    }
    if (action === "charge") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (["satisfied", "roll", "skill_overload", "skill_dash", "skill_attract",
           "skill_bolttail", "skill_charge"].includes(state)) return null;
      return "skill_charge";
    }
    if (action === "bolttail") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (["satisfied", "roll", "skill_overload", "skill_dash", "skill_attract", "skill_bolttail"].includes(state)) return null;
      return "skill_bolttail";
    }
    if (action === "attract") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (["satisfied", "roll", "skill_overload", "skill_dash", "skill_attract"].includes(state)) return null;
      return "skill_attract";
    }
    if (action === "dash") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (["satisfied", "roll", "skill_overload", "skill_dash"].includes(state)) return null;
      return "skill_dash";
    }
    if (action === "overload") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (["satisfied", "roll", "skill_overload"].includes(state)) return null;
      return "skill_overload";
    }
    if (action === "slide") {
      if (sleeping.has(state) || eating.has(state) || hungry.has(state)) return null;
      if (state === "satisfied" || state === "roll") return null;
      return "slide";
    }
    if (action === "hungry") return sleeping.has(state) || eating.has(state) ? null : "hungry_enter";
    if (action === "satisfied") return sleeping.has(state) || eating.has(state) ? null : "satisfied";
    if (action === "chomp") return sleeping.has(state) || eating.has(state) ? null : "chomp_enter";
    if (eating.has(state)) return null;
    if (action === "sleep") return sleeping.has(state) ? "sleep_exit" : "sleep_enter";
    if (action === "single" || action === "double") {
      if (sleeping.has(state)) return state === "sleep_exit" ? null : "sleep_exit";
      return action === "double" ? "happy" : "interact";
    }
    return null;
  }
  const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  // 每轮只抽一次截止时间，动画帧率不影响触发频率。0 表示关闭。
  function delayMs(seconds, random = Math.random) {
    if (!seconds) return Infinity;
    if (!Array.isArray(seconds)) return seconds * 1000;
    return (seconds[0] + (seconds[1] - seconds[0]) * random()) * 1000;
  }
  function pickActivity(config, recent, now, idleMs, random = Math.random) {
    const options = Object.entries(config.activityWeights).filter(([name, weight]) =>
      weight > 0 && now - (recent[name] ?? -Infinity) >= config.activityCooldownSec * 1000 &&
      (name !== "skill_attract" || idleMs >= config.attentionAfterSec * 1000));
    let index = random() * options.reduce((sum, [, weight]) => sum + weight, 0);
    for (const [name, weight] of options) {
      index -= weight;
      if (index < 0) return name;
    }
    return null;
  }
  // 待机母版的脸下缘在 y=130，脚趾从 y=219 开始。只收回吸气时多出的轮廓。
  function bellyInset(y, edge, rest, amplitude) {
    const fade = smooth((y - 130) / 7) * smooth((219 - y) / 6);
    const extra = Math.max(0, Math.min(12, edge - rest));
    return fade * extra * (1 - Math.min(1, Math.max(0, amplitude)));
  }
  // Keep the feet at y=230. Happy feedback stays inside the existing canvas.
  function poseFor(state, elapsed, reducedMotion = false, authored = false) {
    let sy = 1, lift = 0, z = 0;
    if (authored && sleeping.has(state)) return { sy, lift, z: state === "sleep" ? 1 : 0 };
    if (authored && (state === "interact" || state === "happy")) return { sy, lift, z };
    if (state === "sleep_enter") { sy = 1 - 0.055 * smooth(elapsed / 700); z = smooth(elapsed / 700); }
    if (state === "sleep") { sy = 0.945 + (reducedMotion ? 0 : 0.004 * Math.sin(elapsed * Math.PI / 1800)); z = 1; }
    if (state === "sleep_exit") { sy = 0.945 + 0.055 * smooth(elapsed / 650); z = 1 - smooth(elapsed / 400); }
    if (!reducedMotion && state === "interact") sy = 1 - 0.025 * Math.sin(Math.PI * Math.min(1, elapsed / 650));
    if (!reducedMotion && state === "happy") {
      const t = Math.min(1, elapsed / 900);
      // Compress first to leave space for the hop; never stretch above the source top.
      sy = 1 - 0.06 * Math.sin(Math.PI * t);
      lift = 6 * Math.pow(Math.sin(Math.PI * t), 2);
    }
    return { sy, lift, z };
  }
  const api = { actionState, poseFor, delayMs, pickActivity, bellyInset, isPhysical: (s) => physical.has(s), isSleeping: (s) => sleeping.has(s) };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.petBehavior = api;
})(typeof window === "object" ? window : globalThis);
