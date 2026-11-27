SOIL CRC Benefit-Cost Analysis Tool
===================================

Version 2026.19 (v19). A web-based benefit-cost analysis decision aid for
agricultural production trials, such as soil amendments on grain crops.
Open index.html in a browser or deploy the folder to GitHub Pages. There is no
build step and no server. The optional AI Analysis Assistant uses a small
Cloudflare Worker (see worker/ and BACKEND_SETUP.md).

What v19 fixes
--------------
Uploaded workbooks could give wrong, inconsistent costs. Two causes:
1. Empty formatted cells in Excel files made values slide into the wrong
   columns when the file was read.
2. Individual labour, machinery, herbicide, fungicide and insecticide costs
   were ignored; only the group total columns were read.

Both are fixed. Every cost item is now added up for every row, with or without
a Total Farm Costs column. See CHANGELOG.md for details and the new outputs
(cost breakdown, break-even price and yield, incremental BCR, replicate
variation, optional one-off amendment costs).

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
