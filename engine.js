/* =============================================================================
   SOIL CRC BCA Tool: calculation engine
   -----------------------------------------------------------------------------
   Pure functions with no DOM access, so the same code runs in the browser
   (window.BCAEngine) and in Node tests (module.exports).

   1. readWorkbook   robust .xlsx reader (handles empty formatted cells, sparse
                     rows, inline strings, formula strings, error cells).
   2. standardiseRows  maps flexible column names to fields and sums EVERY cost
                     component. A group subtotal (for example Labour total) is
                     only used when that group has no line items, so nothing is
                     counted twice. The reported "Total Farm Costs" is used only
                     when no cost components are filled in, and is otherwise
                     reconciled against the calculated total.
   3. group          treatment averages, replicate spread and cost breakdown.
   4. computeMetrics PV benefits, PV costs, NPV, BCR, GPM, ROI, break-even.
   ========================================================================== */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ utils */
  function n(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    let s = String(v).replace(/ /g, ' ').trim();
    if (!s || s === '-' || /^n\/?a$/i.test(s) || /^none$/i.test(s)) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }          // accounting negatives (123)
    s = s.replace(/^(aud|a\$|\$)\s*/i, '').replace(/[\s,$]/g, '');
    if (s.endsWith('%')) s = s.slice(0, -1);
    s = s.replace(/\s*(t\/ha|tonnes?\/ha|tonnes?|t|\$\/ha|\/ha|per\s*ha)$/i, '');
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
    const x = Number(s);
    return Number.isFinite(x) ? (neg ? -x : x) : null;
  }
  const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  const mean = (a) => (a.length ? sum(a) / a.length : null);
  function sd(a) {
    if (a.length < 2) return null;
    const m = mean(a);
    return Math.sqrt(sum(a.map((v) => (v - m) ** 2)) / (a.length - 1));
  }

  /* ------------------------------------------------------------- xlsx reader */
  function decodeEntities(s) {
    return String(s ?? '').replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (m, e) => {
      if (e[0] === '#') {
        const cp = (e[1] === 'x' || e[1] === 'X') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
      }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e];
    });
  }
  const xmlText = (s) => decodeEntities(String(s || '').replace(/<[^>]+>/g, ''));
  function attr(attrs, name) {
    const m = (' ' + attrs).match(new RegExp('\\s' + name.replace(':', '\\:') + '\\s*=\\s*"([^"]*)"'));
    return m ? decodeEntities(m[1]) : undefined;
  }
  function runText(xml) {
    const clean = String(xml || '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    const out = [];
    const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let m;
    while ((m = re.exec(clean))) out.push(xmlText(m[1]));
    return out.join('');
  }
  function sharedStrings(xml) {
    if (!xml) return [];
    const list = [];
    const re = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g;
    let m;
    while ((m = re.exec(xml))) list.push(runText(m[1] || ''));
    return list;
  }
  function colIndex(ref) {
    const letters = String(ref).toUpperCase().replace(/[^A-Z]/g, '');
    let x = 0;
    for (let i = 0; i < letters.length; i++) x = x * 26 + (letters.charCodeAt(i) - 64);
    return x - 1;
  }
  /* Each <c> and <row> element may be self-closing (empty formatted cells are
     written as <c r="I2" s="3"/>). The self-closing form is matched first so
     that an empty cell can never take the value of the next filled cell. */
  function parseSheet(xml, sst) {
    const rows = [];
    const data = (String(xml).match(/<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/) || [])[1] || '';
    const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
    let rm, nextRow = 0;
    while ((rm = rowRe.exec(data))) {
      const rAttr = attr(rm[1], 'r');
      const rowIndex = rAttr && /^\d+$/.test(rAttr) ? Number(rAttr) - 1 : nextRow;
      nextRow = rowIndex + 1;
      const row = [];
      const body = rm[2] || '';
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cm, nextCol = 0;
      while ((cm = cellRe.exec(body))) {
        const a = cm[1];
        const ref = attr(a, 'r');
        const col = ref ? colIndex(ref) : nextCol;
        nextCol = col + 1;
        const inner = cm[2] || '';
        const t = attr(a, 't') || 'n';
        let value = '';
        if (t === 'inlineStr') {
          value = runText((inner.match(/<is>([\s\S]*?)<\/is>/) || [])[1] || '');
        } else {
          const vm = inner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
          const raw = vm ? xmlText(vm[1]) : '';
          if (t === 's') value = raw === '' ? '' : (sst[Number(raw)] ?? '');
          else if (t === 'b') value = raw === '1' ? 'TRUE' : (raw === '0' ? 'FALSE' : '');
          else value = raw; // n, str (formula text), e (error such as #DIV/0!) kept as text
        }
        row[col] = value;
      }
      rows[rowIndex] = row;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    return rows;
  }
  function normaliseXlsxPath(target) {
    let raw = String(target || '').replace(/\\/g, '/');
    if (!raw) return '';
    if (raw.startsWith('/')) return raw.slice(1);
    if (raw.startsWith('xl/')) return raw;
    raw = raw.replace(/^\.\.\//, '');
    return `xl/${raw}`.replace(/\/+/g, '/');
  }
  function workbookSheets(workbookXml, relsXml) {
    const rels = {};
    (String(relsXml).match(/<Relationship\b[^>]*>/g) || []).forEach((tag) => {
      const id = attr(tag.slice(13), 'Id');
      const target = attr(tag.slice(13), 'Target');
      if (id && target) rels[id] = normaliseXlsxPath(target);
    });
    return (String(workbookXml).match(/<sheet\b[^>]*>/g) || []).map((tag) => {
      const a = tag.slice(6);
      return { name: attr(a, 'name') || '', path: rels[attr(a, 'r:id')] };
    }).filter((s) => s.path);
  }

  async function inflateRaw(data) {
    if (typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate-raw');
      const stream = new Blob([data]).stream().pipeThrough(ds);
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    // Node fallback (tests)
    // eslint-disable-next-line no-undef
    return new Uint8Array(require('zlib').inflateRawSync(Buffer.from(data)));
  }
  async function unzipEntries(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    const u16 = (o) => view.getUint16(o, true);
    const u32 = (o) => view.getUint32(o, true);
    const dec = (b) => new TextDecoder('utf-8').decode(b);
    if (bytes.length < 22 || u32(0) !== 0x04034b50) {
      throw new Error('This file is not an Excel .xlsx workbook. If it is an older .xls or a .csv file, open it in Excel and use File > Save As > Excel Workbook (.xlsx), then upload it again.');
    }
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
      if (u32(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('The workbook structure could not be read. Please open the file in Excel, save it again, and upload it.');
    const cdOffset = u32(eocd + 16);
    const total = u16(eocd + 10);
    let p = cdOffset;
    const out = new Map();
    for (let i = 0; i < total; i++) {
      if (u32(p) !== 0x02014b50) break;
      const method = u16(p + 10);
      const compSize = u32(p + 20);
      const nameLen = u16(p + 28);
      const extraLen = u16(p + 30);
      const commentLen = u16(p + 32);
      const localOffset = u32(p + 42);
      const name = dec(bytes.slice(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      if (!/\.(xml|rels)$/i.test(name)) continue; // skip images, printer settings, etc.
      const localNameLen = u16(localOffset + 26);
      const localExtraLen = u16(localOffset + 28);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      let content = bytes.slice(start, start + compSize);
      if (method === 8) content = await inflateRaw(content);
      else if (method !== 0) throw new Error('The workbook uses a compression method this browser cannot read. Please save it again from Excel.');
      out.set(name, dec(content));
    }
    return out;
  }

  const TRIAL_SHEET_NAMES = ['bca data', 'trial_data', 'bca trial data', 'trial data', 'data'];
  async function readWorkbook(arrayBuffer) {
    const files = await unzipEntries(arrayBuffer);
    const workbookXml = files.get('xl/workbook.xml');
    const relsXml = files.get('xl/_rels/workbook.xml.rels');
    if (!workbookXml || !relsXml) throw new Error('The file does not look like a valid Excel workbook. Please save it from Excel as .xlsx and try again.');
    const sst = sharedStrings(files.get('xl/sharedStrings.xml'));
    const sheets = workbookSheets(workbookXml, relsXml).filter((s) => files.has(s.path));
    if (!sheets.length) throw new Error('No worksheets were found in the workbook.');
    // Prefer a sheet with a standard name, otherwise the first sheet that holds a valid header row.
    const ordered = [
      ...sheets.filter((s) => TRIAL_SHEET_NAMES.includes(s.name.trim().toLowerCase())),
      ...sheets.filter((s) => !TRIAL_SHEET_NAMES.includes(s.name.trim().toLowerCase()))
    ];
    let chosen = null;
    const otherDataSheets = [];
    for (const s of ordered) {
      const rows = parseSheet(files.get(s.path), sst);
      if (findHeaderRow(rows) < 0) continue;
      if (!chosen) chosen = { sheetName: s.name, rows };
      else otherDataSheets.push(s.name);
    }
    if (chosen) return { ...chosen, sheetNames: sheets.map((x) => x.name), otherDataSheets };
    throw new Error(`No sheet contains the required header row (Treatment ID, Amendment Name and a crop yield column). Sheets found: ${sheets.map((s) => s.name).join(', ')}. Please use the standard template.`);
  }

  /* ---------------------------------------------------------- column matching */
  /* Headers are matched on a simplified key so that small differences in
     spelling, spacing, underscores, "_ha" versus "_per_ha", "cost" versus
     "total cost", US spelling and the template's own typos all work. */
  function matchKey(h) {
    let s = String(h ?? '').toLowerCase().replace(/&/g, 'and');
    s = s.replace(/fertilizer/g, 'fertiliser').replace(/labor(?!u)/g, 'labour').replace(/maitenance/g, 'maintenance')
      .replace(/organi[sz]ation/g, 'organisation');
    s = s.replace(/\(.*?\)/g, (m) => m.replace(/[$/]/g, ' ')); // "(t/ha)" "($/ha)"
    s = s.replace(/[^a-z0-9]/g, '');
    s = s.replace(/(perhectare|perha|hectare)$/g, '');
    s = s.replace(/ha$/, '');
    s = s.replace(/(aud|dollars?)$/, '');
    s = s.replace(/total|costs|cost|expenses|expense/g, '');
    return s;
  }

  const ID_FIELDS = {
    treatmentId: ['Treatment ID', 'Treatment_ID', 'Treatment code', 'Trt ID', 'TreatmentID'],
    replicateId: ['Replicate ID', 'Replicate', 'Rep', 'Rep ID', 'Block'],
    treatmentName: ['Amendment Name', 'Treatment Name', 'Amendment_Name'],
    practiceLabel: ['Practice Change Label', 'Practice change', 'Practice label', 'Practice'],
    isControl: ['Is Control', 'Control flag', 'Is_Control'],
    cropYield: ['Crop_yield_t_ha', 'Crop_yield_ton_per_ha', 'Crop_yield_t_per_ha', 'Crop yield (t/ha)', 'Crop yield', 'Yield', 'Yield (t/ha)', 'Grain yield', 'Grain yield (t/ha)', 'Crop_yield_tonnes_per_ha'],
    reportedTotal: ['Total Farm Costs_per_ha', 'Total farm costs', 'Total direct costs', 'Total costs', 'Total cost_per_ha', 'Total Farm Cost_per_ha']
  };
  /* Columns that are recognised but are not costs (kept out of the cost sum). */
  const NON_COST_HEADERS = ['Plot Length', 'Plot Width', 'Plot Area', 'Crop_protein_pct', 'Crop_moisture_pct', 'Crop_Other__measure',
    'Flowering_anthesis_biomass_ton_per_ha', 'Harvest_anthesis_biomass_ton_per_ha', 'Flowering_anthesis_biomass_t_per_ha',
    'Harvest_anthesis_biomass_t_per_ha', 'Notes', 'Comments', 'Site', 'Year', 'Crop', 'Season'];

  /* Cost catalogue. Each line item belongs to one group. A group may also have
     a subtotal column; it is used only when that group's line items are blank.
     `amendment: true` marks items that are part of the amendment's own
     establishment cost (optionally treated as a one-off in Settings). */
  const COST_GROUPS = [
    { id: 'seed', label: 'Seed', items: [{ key: 'seed', label: 'Seed', headers: ['Seed cost_ha', 'Seed cost_per_ha', 'Seed'] }] },
    { id: 'amendment', label: 'Amendment product', items: [{ key: 'amendment', label: 'Cost of amendment', amendment: true, headers: ['Cost of amendment_per_ha', 'Amendment cost_per_ha', 'Amendment product cost'] }] },
    { id: 'labour', label: 'Labour', subtotal: ['Labour__total_per_ha', 'Labour_total_per_ha', 'Labour total'], items: [
      { key: 'lab_family', label: 'Family labour', headers: ['Labour_family_per_ha'] },
      { key: 'lab_amend', label: 'Labour: amendment application', amendment: true, headers: ['Labour_amendment application_per_ha', 'Labour_amendment_application_per_ha'] },
      { key: 'lab_clearing', label: 'Hired labour: clearing', headers: ['Labour_hired_clearing_per_ha'] },
      { key: 'lab_tillage', label: 'Hired labour: tillage', headers: ['Labour_hired_tillage_per_ha'] },
      { key: 'lab_sowing', label: 'Hired labour: seeding and sowing', headers: ['Labour_hired_seeding_sowing_per_ha', 'Labour_hired_sowing_per_ha'] },
      { key: 'lab_weeding', label: 'Hired labour: weeding', headers: ['Labour_hired_weeding_per_ha'] },
      { key: 'lab_harvest', label: 'Hired labour: harvesting', headers: ['Labour_hired_harvesting_per_ha'] },
      { key: 'lab_transport', label: 'Hired labour: transport', headers: ['Labour_hired_transportation_per_ha', 'Labour_hired_transport_per_ha'] },
      { key: 'lab_other', label: 'Other labour', headers: ['Labour_other_per_ha'] }
    ] },
    { id: 'machinery', label: 'Machinery', subtotal: ['Machinery_total_per_ha', 'Machinery total'], items: [
      { key: 'mac_tillage', label: 'Machinery: tillage', headers: ['Machinery_tillage_per_ha'] },
      { key: 'mac_amend', label: 'Machinery: amendment application', amendment: true, headers: ['Machinery_amendment_application_per_ha'] },
      { key: 'mac_sowing', label: 'Machinery: sowing', headers: ['Machinery__sowing_per_ha', 'Machinery_sowing_per_ha'] },
      { key: 'mac_weeding', label: 'Machinery: weeding', headers: ['Machinery_weeding_per_ha'] },
      { key: 'mac_harvest', label: 'Machinery: harvesting', headers: ['Machinery_harvesting_per_ha'] },
      { key: 'mac_transport', label: 'Machinery: transport', headers: ['Machinery_transport_per_ha'] },
      { key: 'mac_other', label: 'Other machinery', headers: ['Machinery_other_per_ha'] }
    ] },
    { id: 'fertiliser', label: 'Fertiliser', items: [{ key: 'fertiliser', label: 'Fertiliser', headers: ['Fertiliser_total cost_per_ha', 'Fertiliser_per_ha', 'Fertiliser'] }] },
    { id: 'cropprotection', label: 'Crop protection', subtotal: ['Pesticides_total cost_per_ha', 'Pesticide_total cost_per_ha', 'Pesticides'], items: [
      { key: 'herbicide', label: 'Herbicide', headers: ['Herbicide_total cost_per_ha', 'Herbicide'] },
      { key: 'fungicide', label: 'Fungicide', headers: ['Fungicide_total cost_per_ha', 'Fungicide'] },
      { key: 'insecticide', label: 'Insecticide', headers: ['Insecticide_total cost_per_ha', 'Insecticide'] }
    ] },
    { id: 'fuel', label: 'Fuel', items: [{ key: 'fuel', label: 'Fuel', headers: ['Fuel_total cost_per_ha', 'Fuel'] }] },
    { id: 'marketing', label: 'Marketing and freight', items: [{ key: 'marketing', label: 'Marketing', headers: ['Marketing_total cost_ha', 'Marketing_total cost_per_ha', 'Marketing'] }] },
    { id: 'repairs', label: 'Repairs and maintenance', items: [{ key: 'repairs', label: 'Repairs and maintenance', headers: ['Repairs_and_maitenance_per_ha', 'Repairs_and_maintenance_per_ha', 'Repairs and maintenance'] }] },
    { id: 'overheads', label: 'Services and overheads', items: [
      { key: 'support', label: 'Support services', headers: ['Support services_per_ha'] },
      { key: 'electricity', label: 'Electricity', headers: ['Electricity_per_ha'] },
      { key: 'water', label: 'Water', headers: ['Water_per_ha'] },
      { key: 'insurance', label: 'Insurance', headers: ['Insurance services_per_ha', 'Insurance_per_ha'] },
      { key: 'overheads', label: 'Overheads', headers: ['Overheads_per_ha'] },
      { key: 'interest', label: 'Interest on loans', headers: ['Interest paid on loans_per_ha', 'Interest_per_ha'] },
      { key: 'structure', label: 'Structure maintenance', headers: ['Structure maintenance_per_ha'] }
    ] },
    { id: 'other', label: 'Other costs', items: [{ key: 'other', label: 'Other costs', headers: ['Other costs_per_ha', 'Other'] }] }
  ];
  const GROUP_BY_ID = Object.fromEntries(COST_GROUPS.map((g) => [g.id, g]));

  const KEYMAP = (() => {
    const map = new Map();
    const put = (h, v) => { const k = matchKey(h); if (k && !map.has(k)) map.set(k, v); };
    Object.entries(ID_FIELDS).forEach(([f, hs]) => hs.forEach((h) => put(h, { kind: 'id', field: f })));
    COST_GROUPS.forEach((g) => {
      g.items.forEach((it) => it.headers.forEach((h) => put(h, { kind: 'item', group: g.id, key: it.key, label: it.label, amendment: !!it.amendment })));
      (g.subtotal || []).forEach((h) => put(h, { kind: 'subtotal', group: g.id }));
    });
    NON_COST_HEADERS.forEach((h) => put(h, { kind: 'ignore' }));
    return map;
  })();
  function classifyHeader(h) {
    const raw = String(h ?? '').trim();
    if (!raw) return null;
    const k = matchKey(raw);
    if (KEYMAP.has(k)) return KEYMAP.get(k);
    const low = raw.toLowerCase();
    if (/\btotal\b/.test(low) && /(farm|direct|all)?\s*cost/.test(low) && !/labou?r|machin|pestic/.test(low)) return { kind: 'id', field: 'reportedTotal' };
    if (/yield/.test(low) && !/biomass/.test(low) && /(t\/ha|t_ha|ton|tonne|_t_|\bt\b)/.test(low)) return { kind: 'id', field: 'cropYield' };
    if (/biomass|protein|moisture|plot|_pct|percent|%/.test(low)) return { kind: 'ignore' };
    if (/cost|\$|_per_ha|per ha|expense/.test(low)) return { kind: 'extra', group: 'extra', key: 'extra:' + raw, label: raw };
    return { kind: 'unknown' };
  }

  function findHeaderRow(rows) {
    for (let i = 0; i < Math.min(rows.length, 30); i++) {
      const fields = new Set((rows[i] || []).map((v) => classifyHeader(v)).filter((c) => c && c.kind === 'id').map((c) => c.field));
      if (fields.has('cropYield') && (fields.has('treatmentId') || fields.has('treatmentName'))) return i;
    }
    return -1;
  }

  function boolish(v) {
    return ['true', '1', 'yes', 'y', 'x'].includes(String(v ?? '').trim().toLowerCase());
  }
  const CONTROL_NAME_TERMS = ['control', 'baseline', 'baseline practice', 'untreated', 'untreated control', 'nil', 'nil treatment',
    'no amendment', 'no treatment', 'check', 'check plot', 'standard practice', 'current practice', 'farmer practice',
    'business as usual', 'bau', 'none', 'no change', 'district practice'];
  const CONTROL_LABEL_TERMS = ['no change', 'control', 'baseline', 'none', 'nil', 'no amendment', 'control (no change)'];
  function isControlRow(treatmentId, treatmentName, practiceLabel, controlFlag) {
    if (controlFlag) return true;
    if (/^t?0+$/i.test(String(treatmentId || '').trim())) return true;
    const name = String(treatmentName || '').trim().toLowerCase();
    if (CONTROL_NAME_TERMS.includes(name)) return true;
    if (/\b(control|baseline|untreated)\b/.test(name)) return true;
    const label = String(practiceLabel || '').trim().toLowerCase();
    if (CONTROL_LABEL_TERMS.includes(label)) return true;
    if (/^control\b|\(no change\)|^no change\b/.test(label)) return true;
    return false;
  }

  /* Tolerance for "subtotal agrees with its items" and "reported total agrees
     with calculated total": the larger of 50 cents or 0.5 percent. */
  const agrees = (a, b) => Math.abs(a - b) <= Math.max(0.5, 0.005 * Math.max(Math.abs(a), Math.abs(b)));

  function standardiseRows(rows) {
    const headerIndex = findHeaderRow(rows);
    if (headerIndex < 0) throw new Error('The header row could not be found. The sheet needs at least a Treatment ID (or Amendment Name) column and a crop yield column (for example Crop_yield_ton_per_ha). Please use the standard template.');
    const headerRow = rows[headerIndex] || [];
    const columns = headerRow.map((h, i) => ({ index: i, header: String(h ?? '').trim(), cls: classifyHeader(h) })).filter((c) => c.cls);
    const idCol = {};
    columns.forEach((c) => { if (c.cls.kind === 'id' && idCol[c.cls.field] === undefined) idCol[c.cls.field] = c.index; });
    const costCols = columns.filter((c) => c.cls.kind === 'item' || c.cls.kind === 'extra');
    const subtotalCols = columns.filter((c) => c.cls.kind === 'subtotal');
    const missingId = ['treatmentName', 'replicateId'].filter((f) => idCol[f] === undefined);

    const header = {
      headerRowNumber: headerIndex + 1,
      columnsFound: columns.map((c) => c.header),
      costColumns: costCols.map((c) => ({ header: c.header, group: c.cls.group, label: c.cls.label })),
      subtotalColumns: subtotalCols.map((c) => ({ header: c.header, group: c.cls.group })),
      extraCostColumns: costCols.filter((c) => c.cls.kind === 'extra').map((c) => c.header),
      unknownColumns: columns.filter((c) => c.cls.kind === 'unknown').map((c) => c.header),
      hasReportedTotal: idCol.reportedTotal !== undefined,
      hasControlColumn: idCol.isControl !== undefined,
      missingIdColumns: missingId
    };

    const get = (row, f) => (idCol[f] === undefined ? '' : row[idCol[f]]);
    const cleaned = [];
    const skipped = [];
    header.skippedSummaryRows = skipped;
    for (let r = headerIndex + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const treatmentId = String(get(row, 'treatmentId') ?? '').trim();
      const treatmentNameRaw = String(get(row, 'treatmentName') ?? '').trim();
      const replicateId = String(get(row, 'replicateId') ?? '').trim();
      const yieldRaw = get(row, 'cropYield');
      const anyCost = costCols.some((c) => !isBlank(row[c.index])) || subtotalCols.some((c) => !isBlank(row[c.index]));
      if (!treatmentNameRaw && !treatmentId && !replicateId && isBlank(yieldRaw) && !anyCost) continue;
      // Summary rows (Average, Mean, Total, SD, LSD, ...) below the data are not treatments.
      const SUMMARY = /^(grand\s+)?(totals?|averages?|means?|sums?|std\.?\s*dev\.?|standard\s+deviation|s\.?d\.?|s\.?e\.?m?\.?|cv|cv\s*%|lsd|l\.s\.d\.?|p[\s-]?values?|medians?|min(imum)?|max(imum)?|count)\s*(\(.*\))?\s*[:.]?\s*$/i;
      const label = treatmentNameRaw || treatmentId;
      if ((!replicateId || SUMMARY.test(replicateId)) && (SUMMARY.test(label) || (!label && SUMMARY.test(replicateId)))) {
        skipped.push({ sheetRow: r + 1, label: label || replicateId });
        continue;
      }

      const nonNumeric = [];
      const items = {};          // item key -> value
      const itemGroupSum = {};   // group -> sum of items present
      const itemGroupCount = {};
      let amendmentItems = 0;
      costCols.forEach((c) => {
        const raw = row[c.index];
        if (isBlank(raw)) return;
        const v = n(raw);
        if (v === null) { nonNumeric.push(c.header); return; }
        items[c.cls.key] = (items[c.cls.key] || 0) + v;
        itemGroupSum[c.cls.group] = (itemGroupSum[c.cls.group] || 0) + v;
        itemGroupCount[c.cls.group] = (itemGroupCount[c.cls.group] || 0) + 1;
        if (c.cls.amendment) amendmentItems += v;
      });
      const subtotals = {};
      subtotalCols.forEach((c) => {
        const raw = row[c.index];
        if (isBlank(raw)) return;
        const v = n(raw);
        if (v === null) { nonNumeric.push(c.header); return; }
        if (subtotals[c.cls.group] === undefined) subtotals[c.cls.group] = v;
      });

      // Combine items and subtotals group by group.
      const groups = {};
      const notes = [];
      const allGroupIds = new Set([...Object.keys(itemGroupSum), ...Object.keys(subtotals)]);
      allGroupIds.forEach((gid) => {
        const hasItems = itemGroupCount[gid] > 0;
        const hasSub = subtotals[gid] !== undefined;
        if (hasItems) {
          groups[gid] = itemGroupSum[gid];
          if (hasSub && !agrees(subtotals[gid], itemGroupSum[gid])) {
            notes.push({ type: 'subtotal', group: gid, subtotal: subtotals[gid], items: itemGroupSum[gid] });
          }
        } else if (hasSub) {
          groups[gid] = subtotals[gid];
          items[`subtotal:${gid}`] = subtotals[gid];
          notes.push({ type: 'subtotal-used', group: gid });
        }
      });

      const groupValues = Object.values(groups);
      let calculatedTotal = groupValues.length ? sum(groupValues) : null;
      const reportedTotalRaw = get(row, 'reportedTotal');
      const reportedTotal = isBlank(reportedTotalRaw) ? null : n(reportedTotalRaw);
      if (!isBlank(reportedTotalRaw) && reportedTotal === null) nonNumeric.push('Total Farm Costs');
      let costSource = calculatedTotal === null ? null : 'components';
      let totalDirectCosts = calculatedTotal;
      if (calculatedTotal === null && reportedTotal !== null) {
        totalDirectCosts = reportedTotal;
        costSource = 'reported total';
        groups.unitemised = reportedTotal;
        items.unitemised = reportedTotal;
      }
      const totalMismatch = calculatedTotal !== null && reportedTotal !== null && !agrees(calculatedTotal, reportedTotal);

      const cropYieldValue = n(yieldRaw);
      if (!isBlank(yieldRaw) && cropYieldValue === null) nonNumeric.push('crop yield');
      const controlRaw = get(row, 'isControl');
      const practiceLabel = String(get(row, 'practiceLabel') ?? '').trim();
      const treatmentName = treatmentNameRaw || treatmentId;
      cleaned.push({
        sheetRow: r + 1,
        treatmentId,
        replicateId,
        treatmentName,
        practiceLabel,
        isControl: isControlRow(treatmentId, treatmentName, practiceLabel, boolish(controlRaw)),
        rawControlValue: controlRaw ?? '',
        cropYield: cropYieldValue,
        yieldNonNumeric: !isBlank(yieldRaw) && cropYieldValue === null,
        totalDirectCosts,
        calculatedTotal,
        reportedTotalFarmCosts: reportedTotal,
        totalMismatch,
        costSource,
        groups,
        items,
        amendmentCosts: amendmentItems,
        costNotes: notes,
        nonNumeric
      });
    }
    return { rows: cleaned, header };
  }

  /* ----------------------------------------------------------- aggregation */
  function group(rows) {
    const map = new Map();
    rows.forEach((r) => {
      const display = (r.treatmentName || r.treatmentId).replace(/\s+/g, ' ').trim();
      const key = display.toLowerCase();
      if (!map.has(key)) map.set(key, { treatmentName: display, treatmentId: r.treatmentId, practiceLabel: r.practiceLabel, isControl: false, rows: [] });
      const g = map.get(key);
      g.rows.push(r);
      g.isControl = g.isControl || r.isControl;
      if (!g.treatmentId && r.treatmentId) g.treatmentId = r.treatmentId;
      if (!g.practiceLabel && r.practiceLabel) g.practiceLabel = r.practiceLabel;
    });
    return [...map.values()].map((g) => {
      const y = g.rows.map((r) => r.cropYield).filter((v) => v !== null);
      const costRows = g.rows.filter((r) => r.totalDirectCosts !== null);
      const c = costRows.map((r) => r.totalDirectCosts);
      // Group averages use the same rows as the total, so the breakdown always adds up.
      const groupIds = new Set();
      costRows.forEach((r) => Object.keys(r.groups).forEach((k) => groupIds.add(k)));
      const costBreakdown = {};
      groupIds.forEach((gid) => { costBreakdown[gid] = mean(costRows.map((r) => r.groups[gid] || 0)); });
      const itemKeys = new Set();
      costRows.forEach((r) => Object.keys(r.items).forEach((k) => itemKeys.add(k)));
      const itemBreakdown = {};
      itemKeys.forEach((k) => { itemBreakdown[k] = mean(costRows.map((r) => r.items[k] || 0)); });
      const avgYield = mean(y);
      const yieldSd = sd(y);
      return {
        treatmentName: g.treatmentName,
        treatmentId: g.treatmentId,
        practiceLabel: g.practiceLabel,
        isControl: g.isControl,
        replicateCount: g.rows.length,
        yieldCount: y.length,
        costCount: c.length,
        avgYield,
        yieldSd,
        yieldMin: y.length ? Math.min(...y) : null,
        yieldMax: y.length ? Math.max(...y) : null,
        yieldCv: avgYield ? (yieldSd === null ? null : (yieldSd / avgYield) * 100) : null,
        avgCost: mean(c),
        costSd: sd(c),
        avgAmendmentCost: costRows.length ? mean(costRows.map((r) => r.amendmentCosts || 0)) : 0,
        avgReportedTotal: mean(g.rows.map((r) => r.reportedTotalFarmCosts).filter((v) => v !== null)),
        costBreakdown,
        itemBreakdown
      };
    });
  }

  /* --------------------------------------------------------------- metrics */
  function pvFactor(rates) {
    let total = 0, disc = 1;
    for (const r of rates) { disc *= 1 + r; total += 1 / disc; }
    return total;
  }
  /* Annual flows are received at the end of each year and discounted with the
     chosen schedule. With amendmentTiming 'oneoff', the amendment's own costs
     (product, application labour and machinery) are incurred once, in year 1,
     and only the remaining costs recur every year. With 'recurring' (the default)
     every cost recurs each year. */
  function computeMetrics(avgYield, avgCost, sched, price, benefitAdj = 0, costAdj = 0, opts = {}) {
    if (avgYield === null || avgYield === undefined || avgCost === null || avgCost === undefined) return null;
    const rates = sched.rates && sched.rates.length ? sched.rates : [0];
    const factor = pvFactor(rates);
    const df1 = 1 / (1 + rates[0]);
    const bMult = 1 + (benefitAdj || 0) / 100;
    const cMult = 1 + (costAdj || 0) / 100;
    const oneOff = opts.amendmentTiming === 'oneoff' ? Math.max(0, Math.min(opts.amendmentCost || 0, avgCost)) : 0;
    const annualBenefits = avgYield * price * bMult;
    const annualRecurringCosts = (avgCost - oneOff) * cMult;
    const upfrontCosts = oneOff * cMult;
    const pvBenefits = annualBenefits * factor;
    const pvCosts = annualRecurringCosts * factor + upfrontCosts * df1;
    const npv = pvBenefits - pvCosts;
    const bcr = pvCosts === 0 ? null : pvBenefits / pvCosts;
    const gpm = pvBenefits === 0 ? null : (npv / pvBenefits) * 100;
    const roi = pvCosts === 0 ? null : (npv / pvCosts) * 100;
    // Break-even: the grain price, or the yield, at which NPV = 0.
    const breakEvenPrice = avgYield > 0 && factor > 0 ? pvCosts / (avgYield * bMult * factor) : null;
    const breakEvenYield = price > 0 && factor > 0 ? pvCosts / (price * bMult * factor) : null;
    return { pvBenefits, pvCosts, npv, bcr, gpm, roi, breakEvenPrice, breakEvenYield, annualBenefits, annualCosts: avgCost * cMult, annualRecurringCosts, upfrontCosts, factor };
  }

  /* Incremental comparison of a treatment against the control. */
  function incremental(t, c) {
    if (!t?.metrics || !c?.metrics) return null;
    const dB = t.metrics.pvBenefits - c.metrics.pvBenefits;
    const dC = t.metrics.pvCosts - c.metrics.pvCosts;
    let ibcr = null, note = '';
    if (dC > 0) ibcr = dB / dC;
    else if (dC <= 0 && dB >= 0) note = 'lower or equal cost and higher or equal benefit than the control';
    else note = 'lower cost but lower benefit than the control';
    return {
      dYield: (t.avgYield ?? 0) - (c.avgYield ?? 0),
      dCost: (t.avgCost ?? 0) - (c.avgCost ?? 0),
      dPvBenefits: dB, dPvCosts: dC, dNpv: dB - dC, incrementalBcr: ibcr, note
    };
  }

  const api = {
    n, mean, sd, decodeEntities, parseSheet, sharedStrings, workbookSheets, colIndex, unzipEntries, readWorkbook,
    matchKey, classifyHeader, findHeaderRow, standardiseRows, group, pvFactor, computeMetrics, incremental,
    isControlRow, boolish, COST_GROUPS, GROUP_BY_ID, agrees,
    groupLabel: (id) => (id === 'extra' ? 'Additional cost columns' : id === 'unitemised' ? 'Reported total (not itemised)' : (GROUP_BY_ID[id]?.label || id))
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BCAEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
