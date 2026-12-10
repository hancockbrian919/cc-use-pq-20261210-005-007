export function coordinates(series, width, height) {
  const { points, range } = series;
  const low = Math.min(...points.map(row => row.value), range.min);
  const high = Math.max(...points.map(row => row.value), range.max);
  const pad = Math.max(2, Math.ceil((high - low) * 0.12));
  const floor = Math.max(0, low - pad), ceiling = high + pad;
  const y = value => height - 30 - (height - 48) * (value - floor) / (ceiling - floor);
  return {
    floor, ceiling, top: y(range.max), bottom: y(range.min),
    points: points.map((row, index) => ({ ...row, x: 65 + index * (width - 105) / Math.max(points.length - 1, 1),
      y: y(row.value) })),
  };
}

export function paint(canvas, series, focus) {
  const { width, height } = canvas;
  const data = coordinates(series, width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#f4f8fd';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#dcece6';
  ctx.fillRect(50, data.top, width - 65, data.bottom - data.top);
  ctx.strokeStyle = '#446273';
  ctx.beginPath();
  ctx.moveTo(50, 15);
  ctx.lineTo(50, height - 29);
  ctx.lineTo(width - 12, height - 29);
  ctx.stroke();
  ctx.font = '12px system-ui';
  ctx.fillStyle = '#25485a';
  ctx.fillText(String(data.ceiling), 5, 17);
  ctx.fillText(String(data.floor), 5, height - 30);
  const colors = { pass: '#236f58', outlier: '#a33b30', uncalibrated: '#996611' };
  for (const row of data.points) {
    ctx.fillStyle = colors[row.state];
    ctx.beginPath();
    ctx.arc(row.x, row.y, 5, 0, Math.PI * 2);
    ctx.fill();
    if (row.id === focus) {
      ctx.strokeStyle = '#192932';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(row.x, row.y, 8, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.fillText(row.unit, row.x - 7, height - 11);
  }
  return data;
}

