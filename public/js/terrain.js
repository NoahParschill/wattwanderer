// Zweites Indexgitter mit denselben Vertices und unverändertem Kachelrand.
// Beide Stufen liegen in einem Buffer, beim Wechsel ändert sich nur drawRange.
export function terrainLevels(n, heights, full) {
  const end = n - 1, skirt = 6 * end * end;
  const coarse = [];
  let error = 0;
  function midpoint(a, b) {
    error = Math.max(error, Math.abs(heights[(a + b) / 2] - (heights[a] + heights[b]) / 2));
  }
  for (let z = 0; z < end; z += 2) for (let x = 0; x < end; x += 2) {
    const a = z * n + x, b = a + 2, c = a + 2 * n, d = c + 2;
    midpoint(a, b); midpoint(a, c); midpoint(b, d); midpoint(c, d); midpoint(b, c);
    if (x && z && x + 2 < end && z + 2 < end) {
      coarse.push(a, c, b, b, c, d);
      continue;
    }
    const center = a + n + 1;
    const edge = (u, v, outer) => {
      if (outer) coarse.push(u, (u + v) / 2, center, (u + v) / 2, v, center);
      else coarse.push(u, v, center);
    };
    edge(a, c, !x); edge(c, d, z + 2 === end);
    edge(d, b, x + 2 === end); edge(b, a, !z);
  }
  const index = new Uint16Array(full.length + coarse.length + full.length - skirt);
  index.set(full);
  index.set(coarse, full.length);
  index.set(full.subarray(skirt), full.length + coarse.length);
  return { index, error };
}
