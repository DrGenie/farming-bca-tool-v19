SOIL CRC Benefit-Cost Analysis Tool
===================================

Version 2026.19. A web-based benefit-cost analysis decision aid for
agricultural production trials, such as soil amendments on grain crops.
Open index.html in a browser or deploy the folder to GitHub Pages. There is no
build step and no server. The optional AI Analysis Assistant uses a small
Cloudflare Worker (see worker/ and BACKEND_SETUP.md).

What your workbook needs
------------------------
- One row per replicate, with a Treatment ID or Amendment Name, a Replicate
  ID and a crop yield in tonnes per hectare.
- A control: name it Control, Baseline, Untreated or Nil, give it Treatment
  ID T0 or 0, label its practice "no change", or add an "Is Control" column
  with TRUE on its rows.
- Costs in dollars per hectare, in any of the template's cost columns. Any
  subset of columns, in any order, works. Totals are optional.
- Title rows above the header, blank rows, summary rows (Average, LSD, ...)
  and extra columns are handled. Everything the tool did is reported on the
  Data tab.

How costs are calculated
------------------------
- Direct costs per row = the sum of every individual cost column. Blank cells
  count as zero.
- Labour total, Machinery total and Pesticides total are used only when that
  group's items are blank, so nothing is counted twice.
- Total Farm Costs is optional. If present, it is compared with the calculated
  sum and differences are listed on the Data tab. Rows with a total but no
  items use the total.
- Treatment values are averages across replicate rows.

Outputs include PV benefits and costs, NPV, BCR, gross profit margin, ROI,
difference from the control, break-even grain price and yield, incremental BCR,
a cost breakdown by group, and replicate yield variation. Settings allow an
optional one-off (year 1) treatment of the amendment's own costs. See
RELEASE_NOTES.md for the full list of features and formulas.

Files
-----
- index.html ............ the application
- engine.js ............. Excel reader and all calculations (no DOM; tested)
- app.js ................ interface, charts, reports
- assistant.js .......... AI Analysis Assistant frontend (talks only to Worker)
- styles.css ............ styles
- guide.html ............ full user guide
- BCA_template.xlsx ..... data-entry template with a data dictionary
- BCA_Trial_data.xlsx ... sample dataset (also built into "Load sample data")
- examples/ ............. Bullaring 2022 barley data (with and without totals)
                          and a small second test workbook
- tests/ ................ automated tests
- worker/ ............... Cloudflare Worker for the assistant
- RELEASE_NOTES.md ...... features and formulas in this version

Deploy to GitHub Pages
----------------------
1. Copy everything in this folder to the root of the repository (keep the
   .nojekyll file) and push.
2. Settings > Pages > Build and deployment > Source: Deploy from a branch;
   Branch: main, folder / (root). Save.
3. Open https://YOURNAME.github.io/REPO/ once the green check appears.
4. Asset links end in ?v=19-1. Bump this (for example ?v=19-2) in index.html
   whenever you publish changes, so browsers fetch the new files.

Tests
-----
    npm test            # engine (real workbooks + edge cases) and chart geometry
    npm run test:e2e    # browser test; needs: npm i -D playwright && npx playwright install chromium

Notes
-----
- Results are per hectare. Annual benefits = mean yield x grain price.
  Trial-year yield and costs are assumed to repeat each year of the analysis
  period and are discounted with the chosen schedule.
- Word reports are Word-compatible RTF with tables, charts and a time stamp.
  The PDF option opens a print-ready page.
