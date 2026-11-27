'use strict';
/* Calculation engine tests. Run from the repository root:
     node tests/engine.test.js
   No dependencies. Uses the real engine.js and the real .xlsx files. */
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');

const root = path.join(__dirname, '..');
let failures = 0, checks = 0;
function ok(cond, name) { checks++; if (!cond) { failures++; console.log('  FAIL', name); } }
const near = (a, b, tol = 0.005) => a !== null && b !== null && Math.abs(a - b) <= tol;
async function load(file) {
  const b = fs.readFileSync(path.join(root, file));
  const wb = await E.readWorkbook(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const out = E.standardiseRows(wb.rows);
  return { ...out, wb, groups: E.group(out.rows) };
}
const sched10 = { rates: Array(10).fill(0.05) };

(async () => {
  console.log('1. Parser: self-closing cells keep values in the right column');
  {
    const xml = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1" s="3"/><c r="C1"><v>7</v></c></row>'
      + '<row r="2" spans="1:3"/><row r="3"><c r="A3" s="1"/><c r="B3" t="e"><v>#DIV/0!</v></c><c r="C3" t="b"><v>1</v></c></row></sheetData></worksheet>';
    const rows = E.parseSheet(xml, []);
    ok(rows[0][0] === 'a' && !rows[0][1] && rows[0][2] === '7', 'C1 stays in column C');
    ok(rows.length === 3 && rows[1].length === 0, 'empty self-closing row kept as an empty row');
    ok(rows[2][1] === '#DIV/0!' && rows[2][2] === 'TRUE', 'error and boolean cells');
  }

  console.log('2. Bullaring files: identical results with and without Total Farm Costs');
  const a = await load('examples/BCA_Bullaring_2022_Barley.xlsx');
  const b = await load('examples/BCA_Bullaring_2022_Barley_no_total_cost.xlsx');
  const expected = { Control: 1034.97193085251, Bednar: 1057.5734875986386, 'Clay incorporation': 1067.5679378468108 };
  for (const [name, cost] of Object.entries(expected)) {
    const ga = a.groups.find((g) => g.treatmentName === name);
    const gb = b.groups.find((g) => g.treatmentName === name);
    ok(near(ga.avgCost, cost, 1e-6), `${name} cost equals the workbook total (${cost.toFixed(2)})`);
    ok(near(gb.avgCost, cost, 1e-6), `${name} cost is summed when no total is given`);
    ok(near(ga.avgYield, gb.avgYield, 1e-12), `${name} yield identical in both files`);
    const sumGroups = Object.values(ga.costBreakdown).reduce((s, v) => s + v, 0);
    ok(near(sumGroups, ga.avgCost, 1e-9), `${name} cost groups add up to the total`);
  }
  ok(a.rows.every((r) => !r.totalMismatch), 'every row reconciles with Total Farm Costs');
  ok(a.groups.find((g) => g.treatmentName === 'Control').isControl, 'control detected');
  ok(near(a.groups.find((g) => g.treatmentName === 'Clay incorporation').avgAmendmentCost, 29.5324725023551, 1e-9), 'amendment-related costs collected');

  console.log('3. Sample dataset: published figures reproduced');
  const s = await load('BCA_Trial_data.xlsx');
  const m = (name) => E.computeMetrics(s.groups.find((g) => g.treatmentName === name).avgYield, s.groups.find((g) => g.treatmentName === name).avgCost, sched10, 500);
  ok(near(m('Manure').npv, 6639.01, 0.01) && near(m('Manure').bcr, 2.056, 0.001), 'Manure NPV 6639.01, BCR 2.056');
  ok(near(m('Control').npv, 4094.41, 0.01) && near(m('Control').bcr, 1.627, 0.001), 'Control NPV 4094.41, BCR 1.627');
  ok(s.groups.length === 12, '12 treatments');
  ok(s.rows.every((r) => !r.totalMismatch && !r.costNotes.some((x) => x.type === 'subtotal')), 'sample has no cost inconsistencies');

  console.log('4. Cost rules on synthetic rows');
  const H = ['Treatment ID', 'Replicate ID', 'Amendment Name', 'Practice Change Label', 'Crop_yield_t_ha', 'Seed cost_ha',
    'Labour_family_per_ha', 'Labour_other_per_ha', 'Labour__total_per_ha', 'Machinery_total_per_ha', 'Herbicide_total cost_per_ha',
    'Pesticides_total cost_per_ha', 'Lime cost_per_ha', 'Total Farm Costs_per_ha', 'Notes'];
  const rows = [H,
    ['T0', '1', 'Control', 'No change', '2', '10', '5', '5', '10', '', '', '20', '', '40', 'ok'],      // items + matching subtotal: no double count
    ['T1', '1', 'Lime', 'Lime', '3', '10', '', '', '30', '40', '8', '20', '50', '', ''],               // labour subtotal only; herbicide item beats pesticides subtotal
    ['T1', '2', 'Lime', 'Lime', '3,5', '$10', '1', '', '99', '', '', '', '', '999', ''],                 // subtotal mismatch; total mismatch; formatted numbers
    ['T2', '1', 'Gypsum', 'Gypsum', '1', '', '', '', '', '', '', '', '', '123', ''],                     // total only
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '']];
  const st = E.standardiseRows(rows);
  const [r1, r2, r3, r4] = st.rows;
  ok(st.rows.length === 4, 'blank row skipped');
  ok(r1.totalDirectCosts === 40 && !r1.totalMismatch, 'labour items used once when subtotal agrees (40)');
  ok(r2.totalDirectCosts === 10 + 30 + 40 + 8 + 50, 'subtotals used when items blank; herbicide item replaces pesticides total; extra Lime column added');
  ok(st.header.extraCostColumns.includes('Lime cost_per_ha'), 'extra cost column reported');
  ok(!st.header.costColumns.some((c) => c.header === 'Notes'), 'Notes column not treated as cost');
  ok(r3.cropYield === 35 && r3.totalDirectCosts === 11, 'thousands separator and $ parsed; items beat mismatching subtotal');
  ok(r3.costNotes.some((x) => x.type === 'subtotal') && r3.totalMismatch, 'mismatches flagged');
  ok(r4.totalDirectCosts === 123 && r4.costSource === 'reported total', 'total used when no items');

  console.log('5. Metrics');
  const mm = E.computeMetrics(2, 400, { rates: [0.05, 0.05] }, 300);
  const f = 1 / 1.05 + 1 / 1.05 ** 2;
  ok(near(mm.pvBenefits, 600 * f, 1e-9) && near(mm.pvCosts, 400 * f, 1e-9), 'PV benefits and costs');
  ok(near(mm.breakEvenPrice, 200, 1e-9) && near(mm.breakEvenYield, 400 / 300, 1e-9), 'break-even price and yield');
  const one = E.computeMetrics(2, 400, { rates: [0.05, 0.05] }, 300, 0, 0, { amendmentTiming: 'oneoff', amendmentCost: 100 });
  ok(near(one.pvCosts, 300 * f + 100 / 1.05, 1e-9), 'one-off amendment cost counted once in year 1');
  const y1 = E.computeMetrics(2, 400, { rates: [0.05] }, 300, 0, 0, { amendmentTiming: 'oneoff', amendmentCost: 100 });
  ok(near(y1.pvCosts, 400 / 1.05, 1e-9), 'one-off and recurring agree over a single year');
  const inc = E.incremental({ avgYield: 3, avgCost: 500, metrics: { pvBenefits: 900, pvCosts: 500 } }, { avgYield: 2, avgCost: 400, metrics: { pvBenefits: 600, pvCosts: 400 } });
  ok(near(inc.incrementalBcr, 3, 1e-12), 'incremental BCR');

  console.log('6. Control detection and header variants');
  ok(E.isControlRow('BUL-T1', 'Control', 'Control (no change)', false), 'named control');
  ok(E.isControlRow('T0', 'Anything', '', false) && !E.isControlRow('T1', 'Lime', 'Lime', false), 'T0 control, T1 not');
  ok(E.classifyHeader('Crop yield (t/ha)').field === 'cropYield', 'yield header with units');
  ok(E.classifyHeader('Fertilizer cost per ha').key === 'fertiliser', 'US spelling');
  ok(E.classifyHeader('Repairs_and_maintenance_per_ha').key === 'repairs', 'corrected spelling of maintenance');

  console.log('7. Real-world layout variations');
  {
    const H2 = ['Treatment ID', 'Replicate ID', 'Amendment Name', 'Crop_yield_t_ha', 'Seed cost_ha'];
    const o = E.standardiseRows([['My trial'], [], H2, ['0', '1', 'Standard', '2', '10'], ['1', '1', 'Gypsum', '3', '20'], ['1', '2', ' GYPSUM ', '4', '30'],
      ['', '', 'Average', '3', '20'], ['', 'LSD (5%)', '', '0.4', ''], ['2', '1', 'Min till', '2', '5']]);
    const g = E.group(o.rows);
    ok(o.header.headerRowNumber === 3, 'header found below title rows');
    ok(o.header.skippedSummaryRows.length === 2, 'Average and LSD rows skipped');
    ok(g.length === 3 && g.some((t) => t.treatmentName === 'Min till'), 'a treatment called "Min till" is kept');
    const gy = g.find((t) => t.treatmentName === 'Gypsum');
    ok(gy && gy.replicateCount === 2 && near(gy.avgYield, 3.5, 1e-12) && near(gy.avgCost, 25, 1e-12), 'capital letters and spaces in names combined');
    ok(g.find((t) => t.treatmentName === 'Standard').isControl, 'numeric Treatment ID 0 is the control');
    const sh = E.standardiseRows([['Amendment Name', 'Treatment ID', 'Is Control', 'Seed cost_ha', 'Replicate ID', 'Crop yield (t/ha)'],
      ['District', 'A', 'TRUE', '10', '1', '2'], ['Lime', 'B', 'FALSE', '20', '1', '3']]);
    ok(sh.rows[0].isControl && !sh.rows[1].isControl && sh.rows[1].totalDirectCosts === 20, 'shuffled columns and Is Control flag');
  }

  console.log(`\n${checks} checks, ${failures} failures`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
