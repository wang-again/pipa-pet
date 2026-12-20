// Ear-cup anchors sampled from the three authored clips in 256px canvas coordinates.
(function (root) {
  // frame, near cup x/y, far cup x/y, near/far scale, tilt, opacity
  const resting = [113, 37, 141, 34, 1, 0.82, -0.08, 1];
  const putOn = [
    [0, 86, 157, 125, 145, 0.61, 0.50, -0.41, 0],
    [12, 86, 157, 125, 145, 0.61, 0.50, -0.41, 0],
    [18, 88, 156, 131, 144, 0.65, 0.53, -0.42, 1],
    [28, 89, 155, 132, 143, 0.65, 0.53, -0.42, 1],
    [32, 94, 160, 137, 148, 0.65, 0.53, -0.4, 1],
    [37, 124, 164, 164, 153, 0.67, 0.56, -0.25, 1],
    [43, 138, 150, 182, 152, 0.7, 0.59, -0.09, 1],
    [54, 140, 147, 183, 150, 0.7, 0.59, -0.08, 1],
    [58, 116, 108, 180, 118, 0.82, 0.73, -0.05, 1],
    [62, 95, 62, 183, 62, 0.97, 0.88, 0.02, 1],
    [64, 87, 52, 183, 47, 1.03, 0.91, 0.03, 1],
    [68, 91, 56, 185, 49, 1.04, 0.94, 0.03, 1],
    [74, 94, 56, 187, 50, 1.04, 0.93, 0.04, 1],
    [78, 96, 49, 177, 43, 1.03, 0.88, 0.02, 1],
    [81, 110, 43, 168, 40, 1.02, 0.86, -0.03, 1],
    [84, 111, 40, 151, 36, 1.01, 0.84, -0.06, 1],
    [88, ...resting],
    [95, ...resting]
  ];
  const listen = [
    [0, ...resting],
    [4, 121, 39, 151, 39, 1, 0.82, -0.03, 1],
    [8, 132, 39, 165, 45, 1, 0.84, 0.07, 1],
    [12, 134, 40, 168, 45, 1, 0.84, 0.09, 1],
    [16, 131, 40, 163, 44, 1, 0.83, 0.07, 1],
    [20, 118, 38, 148, 36, 1, 0.82, -0.06, 1],
    [24, ...resting],
    [30, ...resting]
  ];
  const takeOff = [
    [0, ...resting],
    [10, ...resting],
    [14, 112, 43, 155, 40, 1.02, 0.84, -0.06, 1],
    [17, 110, 47, 163, 43, 1.02, 0.87, -0.03, 1],
    [20, 111, 49, 168, 46, 1.03, 0.89, -0.01, 1],
    [23, 111, 52, 166, 46, 1.03, 0.89, -0.01, 1],
    [26, 111, 51, 167, 45, 1.03, 0.89, -0.01, 1],
    [29, 123, 99, 173, 108, 0.85, 0.67, -0.1, 1],
    [34, 141, 149, 181, 151, 0.71, 0.6, -0.16, 1],
    [40, 144, 150, 182, 151, 0.7, 0.59, -0.19, 1],
    [45, 115, 155, 155, 146, 0.69, 0.57, -0.36, 1],
    [52, 82, 156, 120, 143, 0.65, 0.53, -0.44, 1],
    [58, 77, 157, 115, 144, 0.62, 0.50, -0.45, 0.85],
    [63, 77, 157, 115, 144, 0.58, 0.48, -0.45, 0],
    [79, 87, 157, 125, 144, 0.58, 0.48, -0.45, 0]
  ];
  const movements = { headphone_put_on: putOn, headphone_listen: listen, headphone_pause: listen, headphone_take_off: takeOff };

  function sample(keys, frame) {
    const i = keys.findIndex(([index]) => frame <= index);
    if (i < 1) return keys[i === 0 ? 0 : keys.length - 1].slice(1);
    const a = keys[i - 1], b = keys[i];
    const ratio = (frame - a[0]) / (b[0] - a[0]);
    return a.slice(1).map((value, j) => value + (b[j + 1] - value) * ratio);
  }

  function earCup(ctx, x, y, size, tilt) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(size, size);

    // Padded inner cup and the pearlescent outer shell.
    ctx.beginPath();
    ctx.ellipse(-1, 0, 35.5, 36, 0, 0, 2 * Math.PI);
    ctx.fillStyle = "#272632";
    ctx.fill();
    const shell = ctx.createLinearGradient(-29, -31, 26, 32);
    shell.addColorStop(0, "#fffdfc");
    shell.addColorStop(0.54, "#f1eff9");
    shell.addColorStop(1, "#aaa6c7");
    ctx.beginPath();
    ctx.ellipse(1, -0.5, 32.7, 33.8, 0, 0, 2 * Math.PI);
    ctx.fillStyle = shell;
    ctx.strokeStyle = "#484351";
    ctx.lineWidth = 1.8;
    ctx.fill();
    ctx.stroke();

    // Keep a bright rim and bolt readable even at the default pet size.
    const gold = ctx.createLinearGradient(-24, -26, 24, 26);
    gold.addColorStop(0, "#fff2a7");
    gold.addColorStop(0.48, "#eda638");
    gold.addColorStop(1, "#ffe27a");
    ctx.beginPath();
    ctx.ellipse(2, -0.5, 25, 26.5, 0, 0, 2 * Math.PI);
    ctx.fillStyle = "#34313f";
    ctx.strokeStyle = gold;
    ctx.lineWidth = 3.6;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(11, -18);
    ctx.lineTo(-11, 1);
    ctx.lineTo(1, 2);
    ctx.lineTo(-6, 19);
    ctx.lineTo(15, -3);
    ctx.lineTo(4, -4);
    ctx.closePath();
    ctx.fillStyle = "#fff2a2";
    ctx.strokeStyle = "#ffbd39";
    ctx.lineWidth = 0.9;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function hinge(ctx, x, y, angle, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(size, size);
    ctx.beginPath();
    ctx.roundRect(-5, -7, 10, 14, 2.6);
    ctx.fillStyle = "#f4f1fa";
    ctx.strokeStyle = "#777088";
    ctx.lineWidth = 1;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function draw(ctx, state, frame, dx, dy) {
    const keys = movements[state];
    if (!keys) return;
    const [nearX, nearY, farX, farY, nearSize, farSize, tilt, alpha] = sample(keys, frame);
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(dx, dy);
    ctx.lineCap = "round";
    const gap = farX - nearX;
    const arch = Math.max(5, Math.min(nearY, farY) - Math.min(55, 30 + gap * 0.24));
    const nearTop = nearY - nearSize * 27;
    const farTop = farY - farSize * 27;
    ctx.beginPath();
    ctx.moveTo(nearX, nearTop);
    ctx.bezierCurveTo(nearX + gap * 0.19, arch, farX - gap * 0.19, arch, farX, farTop);
    ctx.strokeStyle = "#342f3e";
    ctx.lineWidth = 10;
    ctx.stroke();
    const trim = ctx.createLinearGradient(nearX, arch, farX, farTop);
    trim.addColorStop(0, "#fff1ab");
    trim.addColorStop(0.55, "#eab047");
    trim.addColorStop(1, "#ffdc81");
    ctx.strokeStyle = trim;
    ctx.lineWidth = 7.5;
    ctx.stroke();
    ctx.strokeStyle = "#4b4456";
    ctx.lineWidth = 4;
    ctx.stroke();
    earCup(ctx, farX, farY, farSize, tilt);
    earCup(ctx, nearX, nearY, nearSize, tilt);
    hinge(ctx, farX, farTop, -0.23, farSize);
    hinge(ctx, nearX, nearTop, 0.23, nearSize);
    ctx.restore();
  }

  root.petHeadphones = { draw };
})(window);
