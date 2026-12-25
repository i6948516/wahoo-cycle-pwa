import { writeFileSync, mkdirSync } from 'node:fs';
const out = new URL('../samples/synthetic-indoor-cycling.csv', import.meta.url);
mkdirSync(new URL('../samples/', import.meta.url), { recursive: true });
const header = ['timestamp','latitude','longitude','altitude','heart_rate','power','cadence','speed','temperature','distance','smo2','smo2_min','smo2_max','thb','thb_min','thb_max'];
const start = Date.UTC(2026, 0, 15, 7, 30, 0);
const rows = [header.join(',')];
let distance = 0;
const loadAt = (t) => {
  if (t >= 300 && t < 480) return 1; // 3 min
  if (t >= 600 && t < 780) return 1;
  if (t >= 900 && t < 1080) return 1;
  return 0;
};
for (let t = 0; t < 1200; t++) {
  const paused = t >= 500 && t < 530;
  const lagged = Math.max(0, t - 30);
  const load = loadAt(lagged);
  const warm = Math.min(1, t / 180);
  let hr = 106 + 20 * warm + 4 * (t / 1200) + (load ? 22 : 0);
  let cadence = load ? 83 : 80;
  let speed = load ? 25 : 23.2; // км/ч
  if (paused) {
    cadence = 0;
    speed = 0;
    hr = Math.max(112, hr - 10);
  }
  if (t < 60) cadence = 76;
  const speedForDistance = paused ? 0 : speed;
  distance += speedForDistance / 3600; // км
  const ts = new Date(start + t * 1000).toISOString().replace('.000Z', 'Z');
  rows.push([
    ts,
    '',
    '',
    '',
    hr.toFixed(1),
    '',
    String(cadence),
    speed.toFixed(3),
    '',
    distance.toFixed(5),
    '',
    '',
    '',
    '',
    '',
    '',
  ].join(','));
}
writeFileSync(out, rows.join('\n') + '\n');
console.log(`written ${rows.length - 1} rows to ${out.pathname}`);
