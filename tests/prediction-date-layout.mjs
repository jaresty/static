// WebKit (Safari/iOS engine) layout check for the prediction check-in date and time inputs.
// Chromium renders date inputs like text inputs, so the regression only shows here.
// Usage: node tests/prediction-date-layout.mjs <page-url>
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(fileURLToPath(new URL('../ls-clock/package.json', import.meta.url)));
let playwright;
try { playwright = require('playwright'); } catch {
  console.error('FAIL prediction-date-layout-webkit: playwright missing — run `npm ci && npx playwright install webkit` in ls-clock/');
  process.exit(1);
}
const { webkit, devices } = playwright;
const url = process.argv[2];
const browser = await webkit.launch();
const failures = [];
try {
  for (const [name, options] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1440, height: 900 } }]]) {
    const context = await browser.newContext(options);
    await context.addInitScript(() => localStorage.setItem('ledger.v1', JSON.stringify({ entries: [{ id: 'a', created: '2026-01-01T00:00:00.000Z', decision: 'D', claim: 'C', conf: 70, due: '2027-03-15T09:30', domain: 'Work', outcome: null, note: '', resolved: null }] })));
    const page = await context.newPage();
    await page.goto(url);
    // [P1] form date and time inputs line up with the claim field; [P3] no horizontal scroll.
    const form = await page.evaluate(() => {
      const r = id => document.getElementById(id).getBoundingClientRect(), c = r('fClaim');
      return ['fDue', 'fTime'].filter(id => { const d = r(id); return !(Math.abs(d.left - c.left) <= 1 && Math.abs(d.width - c.width) <= 1 && d.height >= 44); })
        .concat(document.documentElement.scrollWidth <= innerWidth ? [] : ['form page scroll']);
    });
    // [P2] record editor inputs stay inside their card; [P3] no horizontal scroll.
    await page.click('nav button[data-t=record]');
    await page.click('[data-edit]');
    const edit = await page.evaluate(() => {
      const card = document.querySelector('#recList .card'), cs = getComputedStyle(card), b = card.getBoundingClientRect();
      const lo = b.left + parseFloat(cs.paddingLeft) - 1, hi = b.right - parseFloat(cs.paddingRight) + 1;
      return ['.eDue', '.eTime'].filter(s => { const r = card.querySelector(s).getBoundingClientRect(); return !(r.left >= lo && r.right <= hi); })
        .concat(document.documentElement.scrollWidth <= innerWidth ? [] : ['record page scroll']);
    });
    const ok = !form.length && !edit.length;
    if (!ok) console.error(`  ${name}: ${[...form, ...edit].join(', ')}`);
    if (!ok) failures.push(name);
  }
} finally { await browser.close(); }
if (failures.length) {
  console.error(`FAIL prediction-date-layout-webkit: check-in date/time inputs overflow or misalign on ${failures.join(', ')}`);
  process.exit(1);
}
