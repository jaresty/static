import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appPath = resolve(root, process.argv[2] || 'app.js');
const modelPath = resolve(root, process.argv[3] || 'lesson-model.mjs');

const read = path => readFileSync(path, 'utf8');
const head = file => execFileSync('git', ['show', `HEAD:ohara-living-diagram/${file}`], { cwd: root, encoding: 'utf8' });

function styleLines(text) {
  const lines = text.split('\n');
  let style = null;
  return lines.map(line => {
    const id = line.match(/^\s*id: '([a-z-]+)'/);
    if (id) style = id[1];
    const stem = line.match(/role: '(subject|secondary|object)'.*azimuth: (-?\d+), elevation: (-?\d+), x: (-?\d+), y: (-?\d+)/);
    return { line, style, role: stem?.[1], az: stem && +stem[2], el: stem && +stem[3], x: stem && +stem[4], y: stem && +stem[5] };
  });
}

function appStem(text, style, role) {
  const hit = styleLines(text).find(row => row.style === style && row.role === role);
  return hit ? { az: hit.az, el: hit.el, x: hit.x, y: hit.y } : { az: NaN, el: NaN, x: NaN, y: NaN };
}

function modelStem(text, role) {
  const lines = text.split('\n');
  let current = null;
  const out = {};
  for (const line of lines) {
    const open = line.match(/^  (subject|secondary|object): \{/);
    if (open) current = open[1];
    const plan = line.match(/plan: \{ value: (-?\d+)/);
    const elevation = line.match(/elevation: \{ value: (-?\d+)/);
    if (current && plan) (out[current] ||= {}).az = +plan[1];
    if (current && elevation) (out[current] ||= {}).el = +elevation[1];
  }
  return out[role] || { az: NaN, el: NaN };
}

const F = [
  ['app', 'water-reflecting', 'subject'], ['app', 'water-reflecting', 'secondary'], ['app', 'water-reflecting', 'object'],
  ['app', 'upright', 'subject'], ['app', 'upright', 'object'], ['model', null, 'subject'], ['model', null, 'object']
];

function mask(text, kind) {
  if (kind === 'app') {
    return styleLines(text).map(row => {
      if (!row.role) return row.line;
      const inF = F.some(([k, s, r]) => k === 'app' && s === row.style && r === row.role);
      if (!inF) return row.line;
      const masked = row.line.replace(/azimuth: -?\d+, elevation: -?\d+/, 'azimuth: F, elevation: F');
      return row.style === 'water-reflecting' ? masked.replace(/x: -?\d+, y: -?\d+/, 'x: F, y: F') : masked;
    }).join('\n');
  }
  let current = null;
  return text.split('\n').map(line => {
    const open = line.match(/^  (subject|secondary|object): \{/);
    if (open) current = open[1];
    const inF = F.some(([k, , r]) => k === 'model' && r === current);
    return inF ? line.replace(/(plan|elevation): \{ value: -?\d+/, '$1: { value: F') : line;
  }).join('\n');
}

const app = read(appPath);
const model = read(modelPath);

const assertions = [
  ['g1 az(R.sub) = -45', () => appStem(app, 'water-reflecting', 'subject').az === -45],
  ['g2 az(R.sec) = 135 and el(R.sec) = 80', () => {
    const s = appStem(app, 'water-reflecting', 'secondary');
    return s.az === 135 && s.el === 80;
  }],
  ['g3 az(R.obj) = 30', () => appStem(app, 'water-reflecting', 'object').az === 30],
  ['g4 az(S.sub) = 0 and el(S.sub) = 90 for S in {A.U, M}', () => {
    const a = appStem(app, 'upright', 'subject');
    const m = modelStem(model, 'subject');
    return a.az === 0 && a.el === 90 && m.az === 0 && m.el === 90;
  }],
  ['g5 az(S.obj) = -45 for S in {A.U, M}', () => appStem(app, 'upright', 'object').az === -45 && modelStem(model, 'object').az === -45],
  ['g6 every token outside F equals HEAD', () => mask(app, 'app') === mask(head('app.js'), 'app') && mask(model, 'model') === mask(head('lesson-model.mjs'), 'model')],
  ['g7 R kenzan clusters back-left: Fuku behind Shu, Kyaku not right of Shu, all inside the holder disc and bowl', () => {
    const sub = appStem(app, 'water-reflecting', 'subject');
    const sec = appStem(app, 'water-reflecting', 'secondary');
    const obj = appStem(app, 'water-reflecting', 'object');
    const inDisc = s => Math.hypot(s.x - sub.x, s.y - sub.y) <= 16;
    return sub.x < 50 && sub.y < 50
      && Math.hypot(sub.x - 50, sub.y - 50) <= 24
      && sec.y < sub.y
      && obj.x <= sub.x
      && inDisc(sec) && inDisc(obj);
  }]
];

let failed = 0;
for (const [name, check] of assertions) {
  const ok = check();
  if (!ok) failed += 1;
  console.log(`${ok ? 'A-PASS' : 'A-FAIL'} ${name}`);
}
process.exit(failed ? 1 : 0);
