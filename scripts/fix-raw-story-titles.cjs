'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { normalizeCatalogTitles, isBadStoryTitle } = require('../story-title-normalizer.cjs');

const root = path.resolve(__dirname, '..');
const catalogPath = path.join(root, 'data', 'catalog.json');
const wikiPath = path.join(root, 'data', 'wiki-titles.json');

function main() {
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  const wikiEntries = JSON.parse(fs.readFileSync(wikiPath, 'utf8')).entries || {};
  const { changed } = normalizeCatalogTitles(catalog, wikiEntries);
  const remainingBad = catalog.filter((r) => isBadStoryTitle(r.title));
  fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 1) + '\n', 'utf8');
  console.log(JSON.stringify({
    total: catalog.length,
    changed,
    remainingBad: remainingBad.length
  }, null, 2));
}

main();
