function resizedBounds(bounds, workArea, size, footRatio = 1) {
  const x = Math.round(bounds.x + (bounds.width - size) / 2);
  const y = Math.round(bounds.y + (bounds.height - size) * footRatio);
  return {
    x: Math.max(workArea.x, Math.min(workArea.x + workArea.width - size, x)),
    y: Math.max(workArea.y, Math.min(workArea.y + workArea.height - size * footRatio, y)),
    width: size,
    height: size
  };
}

function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y;
}

function fitBounds(bounds, area) {
  const width = Math.min(area.width, bounds.width);
  const height = Math.min(area.height, bounds.height);
  return {
    x: Math.max(area.x, Math.min(Math.round(bounds.x), area.x + area.width - width)),
    y: Math.max(area.y, Math.min(Math.round(bounds.y), area.y + area.height - height)),
    width, height
  };
}

function beside(bounds, pet, work, directions, minimum = bounds) {
  const gap = 10;
  const left = Math.min(work.x + work.width, pet.x - gap);
  const right = Math.max(work.x, pet.x + pet.width + gap);
  const top = Math.min(work.y + work.height, pet.y - gap);
  const bottom = Math.max(work.y, pet.y + pet.height + gap);
  const areas = {
    left: { ...work, width: left - work.x },
    right: { ...work, x: right, width: work.x + work.width - right },
    above: { ...work, height: top - work.y },
    below: { ...work, y: bottom, height: work.y + work.height - bottom }
  };
  for (const direction of directions) {
    const area = areas[direction];
    if (area.width >= minimum.width && area.height >= minimum.height) return fitBounds(bounds, area);
  }
  return null;
}

module.exports = { resizedBounds, overlaps, fitBounds, beside };
