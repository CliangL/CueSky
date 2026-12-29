export function registeredShore(cols, rows, line, wet) {
  let match = 0;
  for (let x = 0; x < cols; x++) {
    let y = 0;
    while (y < rows && !wet(x + y * cols)) y++;
    if (y < rows && Math.abs(y / rows - line) < 0.025) match++;
  }
  return match >= cols * 0.8;
}
