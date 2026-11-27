'use strict';
/* Browser end-to-end test (optional). Requires Playwright:
     npm i -D playwright && npx playwright install chromium
     node tests/e2e.test.js
   Loads index.html, uploads both Bullaring workbooks, runs the analysis and
   checks that results are identical, correct and free of page errors. */
const path = require('path');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright')); }

const root = path.join(__dirname, '..');
let failures = 0, checks = 0;
const ok = (c, name) => { checks++; if (!c) { failures++; console.log('  FAIL', name); } else console.log('  ok  ', name); };

async function runFile(page, file) {
  await page.setInputFiles('#fileInput', path.join(root, file));
  await page.waitForFunction(() => document.querySelector('#previewTable tbody tr'));
  await page.evaluate(() => document.querySelector('[data-tab="results"]').click());
  await page.click('#runBtn');
  await page.waitForTimeout(300);
  return page.$$eval('#rankingTable tbody tr', (trs) => trs.map((t) => [...t.cells].map((c) => c.textContent.trim())));
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('file://' + path.join(root, 'index.html'));

  const a = await runFile(page, 'examples/BCA_Bullaring_2022_Barley.xlsx');
  const costA = await page.$$eval('#costBreakdownWrap tr.total-row td', (td) => td.map((c) => c.textContent));
  const b = await runFile(page, 'examples/BCA_Bullaring_2022_Barley_no_total_cost.xlsx');
  const costB = await page.$$eval('#costBreakdownWrap tr.total-row td', (td) => td.map((c) => c.textContent));
  ok(JSON.stringify(a) === JSON.stringify(b), 'identical ranking with and without Total Farm Costs');
  ok(JSON.stringify(costA) === JSON.stringify(costB), 'identical cost totals');
  ok(costA.join('|') === 'Total direct costs|$1,034.97|$1,057.57|$1,067.57', 'cost totals equal the workbook totals');

  await page.evaluate(() => document.querySelector('[data-tab="settings"]').click());
  await page.selectOption('#amendmentTiming', 'oneoff');
  await page.click('#applySettingsBtn');
  await page.waitForTimeout(300);
  const c = await page.$$eval('#rankingTable tbody tr', (trs) => trs.map((t) => [...t.cells].map((x) => x.textContent.trim())));
  const clayBefore = a.find((r) => r[1] === 'Clay incorporation');
  const clayAfter = c.find((r) => r[1] === 'Clay incorporation');
  ok(clayBefore[6] !== clayAfter[6], 'one-off amendment timing changes Clay incorporation NPV');
  ok(c.find((r) => r[1] === 'Control')[6] === a.find((r) => r[1] === 'Control')[6], 'control (no amendment) unchanged');

  await page.evaluate(() => document.querySelector('[data-tab="data"]').click());
  await page.click('#loadExampleBtn');
  await page.waitForTimeout(600);
  const warnings = await page.$$eval('.vmsg-warning, .vmsg-error', (els) => els.length);
  ok(warnings === 0, 'sample dataset loads with no warnings');

  await page.evaluate(() => document.querySelector('[data-tab="report"]').click());
  await page.click('#refreshReportBtn').catch(() => {});
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  await browser.close();
  console.log(`\n${checks} checks, ${failures} failures`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
