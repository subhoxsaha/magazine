import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOTAL_PAGES,
  TOC_ENTRIES,
  MAGAZINE_PAGE_IMAGES,
  clampPageIndex,
  getDisplayPageNumber,
  formatPageIndicator,
  calculatePreloadProgress,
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

test('MAGAZINE_PAGE_IMAGES defines 6 hardcoded local image files', () => {
  assert.equal(MAGAZINE_PAGE_IMAGES.length, TOTAL_PAGES);
  MAGAZINE_PAGE_IMAGES.forEach((asset, idx) => {
    assert.equal(asset.pageIndex, idx);
    assert.equal(asset.pageNumber, idx + 1);
    assert.ok(asset.src.startsWith('/images/'));
    assert.ok(asset.src.endsWith('.jpg'));
  });
  assert.equal(MAGAZINE_PAGE_IMAGES[0].isCover, true);
  assert.equal(MAGAZINE_PAGE_IMAGES[5].isCover, true);
});

test('calculatePreloadProgress reaches 100 only when all page images are rendered', () => {
  assert.equal(calculatePreloadProgress(0, 6), 0);
  assert.equal(calculatePreloadProgress(3, 6), 50);
  assert.equal(calculatePreloadProgress(5, 6), 83);
  assert.equal(calculatePreloadProgress(6, 6), 100);
});

test('getCameraTargetForPage returns valid camera coordinates for every page', () => {
  for (let i = 0; i < TOTAL_PAGES; i++) {
    const target = getCameraTargetForPage(i);
    assert.ok(typeof target.azimuth === 'number');
    assert.ok(target.distance > 5);
  }
});
