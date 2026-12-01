import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TOTAL_PAGES,
  TOC_ENTRIES,
  MAGAZINE_PAGE_IMAGES,
  HARDCODED_MAGAZINE_PDF_SRC,
  CIRCUIT_DESIGN_SHEET_SRC,
  CIRCUIT_SHEET_CROPS,
  extractPdfPageStreams,
  clampPageIndex,
  getDisplayPageNumber,
  formatPageIndicator,
  calculatePreloadProgress,
  computeTreePixelGrowthThreshold,
  getPageSide,
  getCameraTargetForPage,
} from './magazine-logic';

test('clampPageIndex bounds page index between 0 and TOTAL_PAGES - 1', () => {
  assert.equal(clampPageIndex(-3, 6), 0);
  assert.equal(clampPageIndex(0, 6), 0);
  assert.equal(clampPageIndex(3, 6), 3);
  assert.equal(clampPageIndex(5, 6), 5);
  assert.equal(clampPageIndex(9, 6), 5);
});

test('getDisplayPageNumber converts 0-based index to 1-based page number', () => {
  assert.equal(getDisplayPageNumber(0), 1);
  assert.equal(getDisplayPageNumber(1), 2);
  assert.equal(getDisplayPageNumber(5), 6);
});

test('formatPageIndicator outputs expected Page X of Y string', () => {
  assert.equal(formatPageIndicator(0, 6), 'Page 1 of 6');
  assert.equal(formatPageIndicator(1, 6), 'Page 2 of 6');
  assert.equal(formatPageIndicator(5, 6), 'Page 6 of 6');
});

test('getPageSide identifies front cover, back cover, left, and right pages', () => {
  assert.equal(getPageSide(1, 6), 'cover-front');
  assert.equal(getPageSide(2, 6), 'left');
  assert.equal(getPageSide(3, 6), 'right');
  assert.equal(getPageSide(4, 6), 'left');
  assert.equal(getPageSide(5, 6), 'right');
  assert.equal(getPageSide(6, 6), 'cover-back');
});

test('TOC_ENTRIES covers all 6 pages with valid indices', () => {
  assert.equal(TOC_ENTRIES.length, TOTAL_PAGES);
  assert.equal(TOC_ENTRIES[0].pageIndex, 0);
  assert.equal(TOC_ENTRIES[5].pageIndex, 5);
});

test('HARDCODED_MAGAZINE_PDF_SRC points to /magazine.pdf and extractPdfPageStreams extracts all 6 pages', () => {
  assert.equal(HARDCODED_MAGAZINE_PDF_SRC, '/magazine.pdf');
  const pdfBuffer = fs.readFileSync('public/magazine.pdf');
  const streams = extractPdfPageStreams(new Uint8Array(pdfBuffer));
  assert.equal(streams.length, TOTAL_PAGES);
  streams.forEach((pageStream) => {
    assert.ok(pageStream.length > 50000);
    assert.equal(pageStream[0], 0xff);
    assert.equal(pageStream[1], 0xd8);
    assert.equal(pageStream[pageStream.length - 2], 0xff);
    assert.equal(pageStream[pageStream.length - 1], 0xd9);
  });
});

test('MAGAZINE_PAGE_IMAGES defines 6 page metadata entries', () => {
  assert.equal(MAGAZINE_PAGE_IMAGES.length, TOTAL_PAGES);
  assert.equal(MAGAZINE_PAGE_IMAGES[0].isCover, true);
  assert.equal(MAGAZINE_PAGE_IMAGES[5].isCover, true);
});

test('calculatePreloadProgress reaches 100 only when all PDF pages are rendered', () => {
  assert.equal(calculatePreloadProgress(0, 6), 0);
  assert.equal(calculatePreloadProgress(3, 6), 50);
  assert.equal(calculatePreloadProgress(5, 6), 83);
  assert.equal(calculatePreloadProgress(6, 6), 100);
});

test('CIRCUIT_DESIGN_SHEET_SRC and CIRCUIT_SHEET_CROPS reference valid design regions', () => {
  assert.equal(CIRCUIT_DESIGN_SHEET_SRC, '/assets/aistudio/IMG-20261201-WA0009_65e37103.jpg');
  assert.ok(CIRCUIT_SHEET_CROPS.centerTree.width > 400);
  assert.ok(CIRCUIT_SHEET_CROPS.topRightIC.width > 300);
  assert.ok(CIRCUIT_SHEET_CROPS.bottomTraces.width > 900);
});

test('computeTreePixelGrowthThreshold orders growth from roots -> trunk -> outer canopy tips', () => {
  const rootCrown = computeTreePixelGrowthThreshold(0.5, 0.76);
  const midTrunk = computeTreePixelGrowthThreshold(0.5, 0.58);
  const innerCanopy = computeTreePixelGrowthThreshold(0.5, 0.36);
  const outerCanopyTip = computeTreePixelGrowthThreshold(0.15, 0.12);

  assert.ok(rootCrown < midTrunk);
  assert.ok(midTrunk < innerCanopy);
  assert.ok(innerCanopy < outerCanopyTip);
});

test('getCameraTargetForPage returns valid camera coordinates for every page', () => {
  for (let i = 0; i < TOTAL_PAGES; i++) {
    const target = getCameraTargetForPage(i);
    assert.ok(typeof target.azimuth === 'number');
    assert.ok(target.distance > 5);
  }
});
