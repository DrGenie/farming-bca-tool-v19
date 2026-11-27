SOIL CRC Benefit-Cost Analysis Tool
Release notes: Version 2026.19
==================================

Reading the workbook
- Reads .xlsx files saved by Excel, LibreOffice or other software, including
  empty formatted cells, sparse rows, formula results, text cells and error
  cells (such as #DIV/0!, which are reported as non-numeric).
- Finds the data sheet by name (BCA Data, BCA Trial Data, Trial_Data) or, if
  the name differs, the first sheet with a valid header row. The header row
  may be below title rows.
- Matches column names flexibly: "_ha" or "_per_ha", "cost" or "total cost",
  fertiliser or fertilizer, labour or labor, units in brackets such as
  "(t/ha)". Numbers may include $ signs, thousands separators, accounting
  negatives such as (12) and unit suffixes such as "3.0 t".
- Accepts .xlsx and .xlsm files. Column order does not matter, and columns
  may be missing (a missing cost column counts as zero).
- Summary rows below the data (Average, Mean, Total, SD, SE, CV, LSD,
  P value) are ignored and listed. Blank rows are skipped.
- Treatment names that differ only in capital letters or spaces are combined
  into one treatment.
- If several sheets hold trial data, the first is analysed and the others are
  listed.
- Clear messages for files that are not .xlsx, sheets without a header row,
  sheets with no data rows and missing columns.

Direct costs
- Direct costs for each row are the sum of every individual cost item: seed,
  amendment, nine labour items, seven machinery items, fertiliser, herbicide,
  fungicide, insecticide, fuel, marketing, repairs and maintenance, support
  services, electricity, water, insurance, overheads, interest, structure
  maintenance and other costs. Blank cells count as zero.
- Labour total, Machinery total and Pesticides total are used only when all
  items in that group are blank, so no cost is counted twice. If a group total
  and its items are both filled in and disagree, the items are used and the
  row is listed.
- Total Farm Costs is optional. If entered, it is compared row by row with the
  calculated sum (tolerance: 50 cents or 0.5%) and differences are listed. A
  row with a total but no individual items uses the total.
- Columns that are not in the template but have "cost" in the name are added
  to direct costs and listed. Unrecognised columns are listed as not used.

Calculations (per hectare)
- Annual benefit = mean yield x grain price.
- PV factor = sum over years t = 1..T of 1 / ((1 + r1)(1 + r2)...(1 + rt)),
  with a constant rate, or an initial rate up to the switch year and a later
  rate after it. Settings warn if the chosen direction (increasing or
  declining) does not match the two rates.
- PV benefits = annual benefit x PV factor. PV costs = annual direct costs x
  PV factor.
- Optional one-off amendment costs: the amendment product, application labour
  and application machinery are counted once in year 1 (discounted by
  1 / (1 + r1)); all other costs repeat each year.
- NPV = PV benefits - PV costs. BCR = PV benefits / PV costs. Gross profit
  margin = NPV / PV benefits x 100. ROI = NPV / PV costs x 100.
- Difference versus control = treatment NPV - control NPV.
- Break-even grain price = PV costs / (mean yield x PV factor).
  Break-even yield = PV costs / (grain price x PV factor).
- Incremental BCR = (extra PV benefits) / (extra PV costs) relative to the
  control, reported when the treatment costs more than the control.
- Sensitivity scenarios apply a constant discount rate, a grain price, and a
  percentage change to benefits and to costs for the selected treatment.

Data tab
- Workbook check with messages tagged Fix (must be corrected), Check (results
  may be affected) and Note (how the data were handled).
- Treatment averages with number of replicates, yield range and coefficient of
  variation.
- Cost breakdown by group for each treatment, the difference from the control,
  and the workbook total for reference. Downloadable as CSV (groups and items).
- Row by row check showing calculated costs, the workbook total and whether
  they match. Downloadable as CSV.
- Notes for unusual yields (below 0.5 or above 25 t/ha) and treatments with a
  single replicate.

Results tab
- Eight headline figures: PV benefits, PV costs, NPV, BCR, gross profit
  margin, ROI, difference in NPV versus control, break-even grain price.
- Comparison table of the selected treatment, the control and the difference,
  with the incremental BCR.
- Plain-language interpretation, including what it would take to break even
  when no treatment is profitable, and a caution when replicate yields vary by
  more than 20%.
- Ranking table (compact and detailed) with break-even price; CSV download
  with break-even price, break-even yield and incremental BCR.

Reports
- Word and PDF-ready reports with the project summary, settings (including
  amendment cost timing), narrative, ranking table, cost breakdown table,
  five figures and sensitivity table.
- The local summary uses the actual results, including break-even values, the
  largest cost item and the yield and cost difference from the control.

Sample data
- BCA_Trial_data.xlsx: 12 treatments, 4 replicates. Labour total, Machinery
  total and Total Farm Costs are formulas, so every row reconciles.
- examples/: Bullaring 2022 barley trial with and without Total Farm Costs
  (both give identical results), and a small second dataset.

Tests
- tests/engine.test.js: 46 checks on the real workbooks and edge cases.
- tests/chart_test.js: 1,565 chart layout checks.
- tests/e2e.test.js: browser test (Playwright, optional).
