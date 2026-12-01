'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import HTMLFlipBook from 'react-pageflip';
import { motion, AnimatePresence } from 'motion/react';
import Page from '@/components/Page';
import CircuitTreeStudio from '@/components/CircuitTreeStudio';
import {
  HARDCODED_MAGAZINE_PDF_FILENAME,
  HARDCODED_MAGAZINE_PDF_SRC,
  MAGAZINE_PAGE_IMAGES,
  TOC_ENTRIES,
  TOTAL_PAGES,
  calculatePreloadProgress,
  clampPageIndex,
  extractPdfPageStreams,
} from '@/lib/magazine-logic';

interface FlipEvent {
  data: number;
}

interface PageFlipInstance {
  flip: (pageIndex: number, corner?: 'top' | 'bottom') => void;
  flipNext: (corner?: 'top' | 'bottom') => void;
  flipPrev: (corner?: 'top' | 'bottom') => void;
  turnToPage: (pageIndex: number) => void;
  getCurrentPageIndex: () => number;
  getPageCount: () => number;
}

interface FlipBookHandle {
  pageFlip: () => PageFlipInstance | undefined;
}

const emptySubscribe = () => () => {};
const getClientMountedSnapshot = () => true;
const getServerMountedSnapshot = () => false;

/**
 * Renders a single PDF page JPEG stream onto an offscreen canvas and resolves with a data URL
 * so every page of the magazine is rendered directly from the parsed /magazine.pdf document.
 */
async function renderPdfStreamToCanvasUrl(pageStream: Uint8Array): Promise<string> {
  const copy = new Uint8Array(pageStream.byteLength);
  copy.set(pageStream);
  const blob = new Blob([copy.buffer], { type: 'image/jpeg' });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const img = new window.Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to decode PDF page stream'));
      img.src = objectUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 900;
    canvas.height = img.naturalHeight || 1200;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(objectUrl);
      return canvas.toDataURL('image/jpeg', 0.92);
    }
    return objectUrl;
  } catch {
    return objectUrl;
  }
}

export default function MagazineFlipbook() {
  const bookRef = useRef<FlipBookHandle | null>(null);
  const isMounted = useSyncExternalStore(
    emptySubscribe,
    getClientMountedSnapshot,
    getServerMountedSnapshot
  );

  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [isReading, setIsReading] = useState(false);
  const [lightingMode] = useState<'warm' | 'gallery' | 'nocturne'>('gallery');

  // Whole-PDF page rendering state (fetched & parsed from /public/magazine.pdf)
  const pdfBlobRef = useRef<Blob | null>(null);
  const renderedPagesRef = useRef<Set<number>>(new Set());
  const [pdfPageUrls, setPdfPageUrls] = useState<Record<number, string>>({});
  const [renderedCount, setRenderedCount] = useState(0);
  const [circuitSheetReady, setCircuitSheetReady] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [isIntroLoading, setIsIntroLoading] = useState(true);
  const growStartTimeRef = useRef<number>(0);

  // Download button animated UI feedback state: 'idle' | 'downloading' | 'done'
  const [downloadState, setDownloadState] = useState<'idle' | 'downloading' | 'done'>('idle');
  const [downloadProgress, setDownloadProgress] = useState(0);

  const markPageRendered = useCallback((pageIndex: number, renderedUrl?: string) => {
    if (renderedUrl) {
      setPdfPageUrls((prev) =>
        prev[pageIndex] === renderedUrl ? prev : { ...prev, [pageIndex]: renderedUrl }
      );
    }
    if (!renderedPagesRef.current.has(pageIndex)) {
      renderedPagesRef.current.add(pageIndex);
      setRenderedCount(renderedPagesRef.current.size);
    }
  }, []);

  const handleCircuitSheetReady = useCallback(() => {
    if (growStartTimeRef.current === 0) {
      growStartTimeRef.current = performance.now();
    }
    setCircuitSheetReady(true);
  }, []);

  // Fetch the single hardcoded PDF file (/magazine.pdf from /public/magazine.pdf) and render all 6 pages
  useEffect(() => {
    let cancelled = false;

    async function loadWholeMagazinePdf() {
      try {
        const res = await fetch(HARDCODED_MAGAZINE_PDF_SRC);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arrayBuf = await res.arrayBuffer();
        if (cancelled) return;

        pdfBlobRef.current = new Blob([arrayBuf], { type: 'application/pdf' });
        const pdfBytes = new Uint8Array(arrayBuf);
        const pageStreams = extractPdfPageStreams(pdfBytes);

        if (pageStreams.length > 0) {
          for (let i = 0; i < pageStreams.length; i++) {
            if (cancelled) return;
            const renderedUrl = await renderPdfStreamToCanvasUrl(pageStreams[i]);
            if (!cancelled) {
              markPageRendered(i, renderedUrl);
            }
          }
        } else {
          MAGAZINE_PAGE_IMAGES.forEach((asset) => markPageRendered(asset.pageIndex, asset.src));
        }
      } catch {
        if (!cancelled) {
          MAGAZINE_PAGE_IMAGES.forEach((asset) => markPageRendered(asset.pageIndex, asset.src));
        }
      }
    }

    loadWholeMagazinePdf();

    // Safety fallback so the preloader never hangs in background tabs
    const fallbackTimer = window.setTimeout(() => {
      if (!cancelled) {
        if (growStartTimeRef.current === 0) {
          growStartTimeRef.current = performance.now();
        }
        setCircuitSheetReady(true);
        MAGAZINE_PAGE_IMAGES.forEach((asset) => markPageRendered(asset.pageIndex));
      }
    }, 3600);

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
    };
  }, [markPageRendered]);

  // Smoothly animate loadProgress (0% -> 100%) over a 3.0s observable tree-growth curve once the
  // circuit tree sheet is ready, reaching 100% only after all 6 PDF pages have rendered.
  useEffect(() => {
    const isAutostart =
      typeof window !== 'undefined' && window.location.search.includes('autostart=1');

    if (isAutostart && renderedCount >= TOTAL_PAGES) {
      const t = window.setTimeout(() => {
        setLoadProgress(100);
        setIsIntroLoading(false);
      }, 0);
      return () => window.clearTimeout(t);
    }

    if (!circuitSheetReady) return;
    if (growStartTimeRef.current === 0) {
      growStartTimeRef.current = performance.now();
    }

    const targetProgress = calculatePreloadProgress(renderedCount, TOTAL_PAGES);
    let rafId = 0;
    const growDurationMs = 3000;

    const step = (now: number) => {
      const elapsed = Math.max(0, now - growStartTimeRef.current);
      const t = Math.min(1, elapsed / growDurationMs);
      const eased01 = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const timeCap = Math.min(100, Math.round(eased01 * 100));

      setLoadProgress((prev) => {
        const pdfCap =
          renderedCount >= TOTAL_PAGES ? 100 : Math.min(96, Math.max(targetProgress, prev));
        const nextVal = Math.min(pdfCap, timeCap);
        return Math.max(prev, nextVal);
      });

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [renderedCount, circuitSheetReady]);

  // Hold briefly at 100% so the completed Circuit Tree is clearly visible, then reveal the unread magazine
  useEffect(() => {
    if (loadProgress >= 100 && renderedCount >= TOTAL_PAGES) {
      const isAutostart =
        typeof window !== 'undefined' && window.location.search.includes('autostart=1');
      const delay = isAutostart ? 30 : 480;
      const timer = window.setTimeout(() => {
        setIsIntroLoading(false);
      }, delay);
      return () => window.clearTimeout(timer);
    }
  }, [loadProgress, renderedCount]);

  const handleFlip = useCallback((e: FlipEvent) => {
    if (typeof e?.data === 'number') {
      const nextIdx = clampPageIndex(e.data, TOTAL_PAGES);
      setCurrentPageIndex(nextIdx);
      if (nextIdx > 0) {
        setIsReading(true);
      }
    }
  }, []);

  const jumpToPage = useCallback((pageIndex: number) => {
    const target = clampPageIndex(pageIndex, TOTAL_PAGES);
    const flipInstance = bookRef.current?.pageFlip?.();
    if (flipInstance && typeof flipInstance.flip === 'function') {
      flipInstance.flip(target);
      setCurrentPageIndex(target);
    } else {
      setCurrentPageIndex(target);
    }
  }, []);

  // Enter Reading State from Unread State
  const handleStartReading = useCallback(() => {
    setIsReading(true);
    if (currentPageIndex === 0) {
      jumpToPage(1);
    }
  }, [currentPageIndex, jumpToPage]);

  // Return to Unread State & Front Cover ("Home" SVG button)
  const handleReturnHome = useCallback(() => {
    const flipInstance = bookRef.current?.pageFlip?.();
    if (flipInstance && typeof flipInstance.flip === 'function' && currentPageIndex !== 0) {
      flipInstance.flip(0);
    }
    setCurrentPageIndex(0);
    setIsReading(false);
  }, [currentPageIndex]);

  const handlePrevPage = useCallback(() => {
    const flipInstance = bookRef.current?.pageFlip?.();
    if (currentPageIndex <= 0) {
      setIsReading(false);
      return;
    }
    if (flipInstance && typeof flipInstance.flipPrev === 'function') {
      flipInstance.flipPrev();
    } else {
      setCurrentPageIndex((prev) => clampPageIndex(prev - 1, TOTAL_PAGES));
    }
  }, [currentPageIndex]);

  const handleNextPage = useCallback(() => {
    const flipInstance = bookRef.current?.pageFlip?.();
    if (flipInstance && typeof flipInstance.flipNext === 'function') {
      flipInstance.flipNext();
    } else {
      setCurrentPageIndex((prev) => clampPageIndex(prev + 1, TOTAL_PAGES));
    }
  }, []);

  // Animated PDF Download Handler with multi-stage SVG progress & checkmark feedback
  const handleDownloadPdf = useCallback(() => {
    if (downloadState !== 'idle') return;
    setDownloadState('downloading');
    setDownloadProgress(0);

    const start = performance.now();
    const duration = 720;

    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      setDownloadProgress(Math.round(p * 100));
      if (p < 1) {
        requestAnimationFrame(tick);
      } else {
        // Trigger real download of /public/magazine.pdf
        const url = pdfBlobRef.current
          ? URL.createObjectURL(pdfBlobRef.current)
          : HARDCODED_MAGAZINE_PDF_SRC;
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = HARDCODED_MAGAZINE_PDF_FILENAME;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        if (pdfBlobRef.current) {
          window.setTimeout(() => URL.revokeObjectURL(url), 3000);
        }

        setDownloadState('done');
        window.setTimeout(() => {
          setDownloadState('idle');
          setDownloadProgress(0);
        }, 1400);
      }
    };

    requestAnimationFrame(tick);
  }, [downloadState]);

  // Keyboard navigation support (Left / Right arrow keys, Escape for Home)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (!isReading) {
          handleStartReading();
        } else {
          handleNextPage();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (isReading) {
          handlePrevPage();
        }
      } else if (e.key === 'Escape' && isReading) {
        e.preventDefault();
        handleReturnHome();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isReading, handleStartReading, handleNextPage, handlePrevPage, handleReturnHome]);

  const circumference = 2 * Math.PI * 15;
  const strokeDashoffset = circumference - (downloadProgress / 100) * circumference;

  return (
    <div
      data-state={isIntroLoading ? 'loading' : isReading ? `reading-page-${currentPageIndex + 1}` : 'unread'}
      data-reading={isReading ? 'true' : 'false'}
      data-rendered-pages={renderedCount}
      data-pdf-source={HARDCODED_MAGAZINE_PDF_SRC}
      className="relative w-screen h-screen overflow-hidden flex flex-col justify-center select-none"
    >
      {/* Circuit Tree Preloader (Observable Growing Tree + LOADING 100%) & Permanent Website Circuit Background */}
      <CircuitTreeStudio
        loadProgress={loadProgress}
        isIntroLoading={isIntroLoading}
        lightingMode={lightingMode}
        onSheetReady={handleCircuitSheetReady}
      />

      {/* Center Interactive Magazine Flipbook Stage (Rendered from /public/magazine.pdf) */}
      <main
        className="relative z-10 flex-1 w-full flex items-center justify-center px-4 sm:px-8 pt-4 pb-16 overflow-hidden"
        style={{ perspective: '1600px' }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.65, rotateY: -22, rotateX: 8, rotateZ: -2, y: 24 }}
          animate={{
            opacity: isIntroLoading ? 0 : 1,
            // Compact in Unread State, smoothly expands when in Reading State
            scale: isIntroLoading
              ? 0.65
              : !isReading
              ? 0.72
              : currentPageIndex === 0 || currentPageIndex === TOTAL_PAGES - 1
              ? 0.82
              : 0.94,
            rotateY: isIntroLoading ? -22 : 0,
            rotateX: isIntroLoading ? 8 : 0,
            rotateZ: isIntroLoading ? -2 : 0,
            y: isIntroLoading ? 24 : 0,
          }}
          transition={{ duration: 0.85, ease: [0.16, 1, 0.3, 1] }}
          style={{ transformStyle: 'preserve-3d' }}
          className="group/magazine w-full max-w-[330px] sm:max-w-[920px] h-full max-h-[470px] sm:max-h-[630px] flex items-center justify-center cursor-grab active:cursor-grabbing"
        >
          <div
            className={`w-full h-full flex items-center justify-center transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              currentPageIndex === 0
                ? 'md:-translate-x-1/4'
                : currentPageIndex === TOTAL_PAGES - 1
                ? 'md:translate-x-1/4'
                : 'translate-x-0'
            }`}
          >
            {!isMounted ? (
              <div className="w-[310px] sm:w-[440px] h-[430px] sm:h-[600px] flex items-center justify-center" />
            ) : (
              <HTMLFlipBook
                ref={bookRef}
                width={440}
                height={600}
                size="stretch"
                minWidth={260}
                maxWidth={480}
                minHeight={360}
                maxHeight={640}
                maxShadowOpacity={0.5}
                showCover={true}
                usePortrait={true}
                flippingTime={800}
                mobileScrollSupport={true}
                drawShadow={true}
                autoSize={true}
                clickEventForward={true}
                useMouseEvents={true}
                swipeDistance={30}
                showPageCorners={true}
                disableFlipByClick={false}
                startPage={0}
                startZIndex={0}
                style={{}}
                className="magazine-flipbook mx-auto transition-transform duration-700 ease-out group-hover/magazine:scale-[1.015]"
                onFlip={handleFlip}
              >
                {MAGAZINE_PAGE_IMAGES.map((pageAsset) => {
                  const pdfRenderedSrc = pdfPageUrls[pageAsset.pageIndex] || pageAsset.src;
                  return (
                    <Page
                      key={pageAsset.pageNumber}
                      pageNumber={pageAsset.pageNumber}
                      isCover={pageAsset.isCover}
                    >
                      <div className="relative w-full h-full overflow-hidden bg-stone-950">
                        {/* Page rendered directly from the parsed /public/magazine.pdf stream */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={pdfRenderedSrc}
                          alt={pageAsset.alt}
                          decoding="async"
                          data-pdf-page={pageAsset.pageNumber}
                          className="object-cover object-center w-full h-full select-none pointer-events-none will-change-transform transition-transform duration-700"
                        />

                        {/* Subtle physical print sheen & vignette */}
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/18 via-transparent to-white/8"
                        />

                        {/* Transparent Clickable TOC Chapter Hotspots on Page 2 */}
                        {pageAsset.pageNumber === 2 && (
                          <div
                            className="absolute left-[10%] right-[48%] top-[22%] bottom-[12%] z-20 flex flex-col justify-between"
                            onPointerDown={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                          >
                            {TOC_ENTRIES.slice(1).map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                aria-label={`Jump to ${item.title}`}
                                data-testid={`toc-jump-${item.pageIndex}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setIsReading(true);
                                  jumpToPage(item.pageIndex);
                                }}
                                className="w-full flex-1 rounded transition-colors bg-transparent hover:bg-amber-900/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-700/50 cursor-pointer"
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </Page>
                  );
                })}
              </HTMLFlipBook>
            )}
          </div>
        </motion.div>
      </main>

      {/* ===================================================================== */}
      {/* FLOATING BOTTOM SVG-ONLY GLASSMORPHISM CONTROL DOCK                   */}
      {/* Unread State: 2 SVG buttons only (Read + Download with animated ring) */}
      {/* Reading State: 4 SVG buttons only (Prev + Next + Home + Download)     */}
      {/* ===================================================================== */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: isIntroLoading ? 0 : 1, y: isIntroLoading ? 20 : 0 }}
        transition={{ duration: 0.65, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
        className="fixed bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center justify-center"
        role="region"
        aria-label="Magazine controls"
      >
        <motion.div
          layout
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          className="flex items-center gap-2 sm:gap-2.5 px-2.5 py-1.5 bg-black/85 backdrop-blur-xl border border-white/15 rounded-full shadow-[0_14px_38px_rgba(0,0,0,0.42)]"
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {!isReading ? (
              /* UNREAD STATE: ONLY READ BUTTON (SVG) & DOWNLOAD BUTTON (SVG) */
              <motion.button
                key="btn-read"
                layout
                type="button"
                data-testid="btn-read"
                onClick={handleStartReading}
                aria-label="Read Magazine"
                title="Read Magazine"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                transition={{ type: 'spring', stiffness: 450, damping: 26 }}
                className="relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center bg-white/10 hover:bg-amber-400/20 border border-white/15 hover:border-amber-400/50 text-white transition-colors cursor-pointer group"
              >
                {/* Custom Open Book / Read Magazine SVG Icon */}
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-amber-400 group-hover:text-amber-300 transition-transform duration-300 group-hover:scale-105"
                >
                  <path
                    d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
                    stroke="currentColor"
                    strokeWidth="1.85"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </motion.button>
            ) : (
              /* READING STATE: PREV (SVG), NEXT (SVG), HOME (SVG) */
              <motion.div
                key="reading-controls-group"
                layout
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                transition={{ type: 'spring', stiffness: 430, damping: 28 }}
                className="flex items-center gap-2 sm:gap-2.5"
              >
                {/* PREV SVG BUTTON */}
                <motion.button
                  type="button"
                  data-testid="btn-prev"
                  onClick={handlePrevPage}
                  disabled={currentPageIndex <= 0}
                  aria-label="Previous Page"
                  title="Previous Page"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.92 }}
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:pointer-events-none border border-white/15 text-white transition-colors cursor-pointer group"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-amber-400 transition-transform duration-200 group-hover:-translate-x-0.5"
                  >
                    <path
                      d="M15 18l-6-6 6-6"
                      stroke="currentColor"
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </motion.button>

                {/* NEXT SVG BUTTON */}
                <motion.button
                  type="button"
                  data-testid="btn-next"
                  onClick={handleNextPage}
                  disabled={currentPageIndex >= TOTAL_PAGES - 1}
                  aria-label="Next Page"
                  title="Next Page"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.92 }}
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:pointer-events-none border border-white/15 text-white transition-colors cursor-pointer group"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-amber-400 transition-transform duration-200 group-hover:translate-x-0.5"
                  >
                    <path
                      d="M9 18l6-6-6-6"
                      stroke="currentColor"
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </motion.button>

                {/* HOME SVG BUTTON */}
                <motion.button
                  type="button"
                  data-testid="btn-home"
                  onClick={handleReturnHome}
                  aria-label="Home"
                  title="Return to Unread Cover"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.92 }}
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center bg-white/10 hover:bg-amber-400/20 border border-white/15 hover:border-amber-400/50 text-white transition-colors cursor-pointer group"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="w-4 h-4 sm:w-[17px] sm:h-[17px] text-stone-100 group-hover:text-amber-300 transition-colors"
                  >
                    <path
                      d="M3 10.5L12 3l9 7.5v9a1.5 1.5 0 01-1.5 1.5h-4.5v-6h-6v6H4.5A1.5 1.5 0 013 19.5v-9z"
                      stroke="currentColor"
                      strokeWidth="1.85"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* DOWNLOAD PDF BUTTON (SVG ONLY WITH ANIMATED RING & CHECKMARK FEEDBACK) */}
          <motion.button
            layout
            type="button"
            data-testid="btn-download"
            data-download-state={downloadState}
            onClick={handleDownloadPdf}
            aria-label="Download Magazine PDF"
            title="Download Magazine PDF"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition-colors cursor-pointer group ${
              downloadState === 'done'
                ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-300'
                : downloadState === 'downloading'
                ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
            }`}
          >
            {/* Animated SVG Circular Progress Ring during Download */}
            {downloadState !== 'idle' && (
              <svg
                viewBox="0 0 36 36"
                className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
              >
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="opacity-20"
                />
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={downloadState === 'done' ? 0 : strokeDashoffset}
                  className="transition-all duration-100"
                />
              </svg>
            )}

            <AnimatePresence mode="wait" initial={false}>
              {downloadState === 'done' ? (
                /* Animated Checkmark SVG on Download Completion */
                <motion.svg
                  key="icon-done"
                  viewBox="0 0 24 24"
                  fill="none"
                  initial={{ scale: 0.5, opacity: 0, rotate: -15 }}
                  animate={{ scale: 1, opacity: 1, rotate: 0 }}
                  exit={{ scale: 0.5, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                  className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-emerald-400"
                >
                  <path
                    d="M5 13l4 4L19 7"
                    stroke="currentColor"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </motion.svg>
              ) : (
                /* Download Arrow & Tray SVG (pulses downward while downloading) */
                <motion.svg
                  key="icon-download"
                  viewBox="0 0 24 24"
                  fill="none"
                  animate={
                    downloadState === 'downloading'
                      ? { y: [0, 2.5, 0] }
                      : { y: 0 }
                  }
                  transition={
                    downloadState === 'downloading'
                      ? { repeat: Infinity, duration: 0.55 }
                      : { duration: 0.2 }
                  }
                  className="w-4 h-4 sm:w-[17px] sm:h-[17px] text-stone-100 group-hover:text-amber-300 transition-colors"
                >
                  <path
                    d="M12 4v11m0 0l-4-4m4 4l4-4M4 17v1.5A1.5 1.5 0 005.5 20h13a1.5 1.5 0 001.5-1.5V17"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </motion.svg>
              )}
            </AnimatePresence>
          </motion.button>
        </motion.div>
      </motion.div>
    </div>
  );
}
