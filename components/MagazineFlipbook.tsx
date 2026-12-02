'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import HTMLFlipBook from 'react-pageflip';
import { motion, AnimatePresence } from 'motion/react';
import Page from '@/components/Page';
import CircuitTreeStudio from '@/components/CircuitTreeStudio';
import {
  HARDCODED_MAGAZINE_PDF_FILENAME,
  HARDCODED_MAGAZINE_PDF_SRC,
  HARDCODED_PDF_WORKER_SRC,
  LOGO_DARK_THEME_SRC,
  LOGO_LIGHT_THEME_SRC,
  calculatePreloadProgress,
  clampPageIndex,
  getPreloadTargetCount,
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

interface PdfPageRenderProxy {
  getViewport: (params: { scale: number }) => { width: number; height: number };
  render: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
  }) => { promise: Promise<void> };
  cleanup?: () => void;
}

interface PdfDocumentRenderProxy {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageRenderProxy>;
}

const emptySubscribe = () => () => {};
const getClientMountedSnapshot = () => true;
const getServerMountedSnapshot = () => false;

/**
 * Renders a single PDF page from the loaded PDF.js document onto an offscreen canvas
 * and returns a fast blob URL (or data URL fallback).
 */
async function renderPdfPageToUrl(
  pdfDoc: PdfDocumentRenderProxy,
  pageNumber1Based: number,
  scale = 1.5
): Promise<string> {
  const page = await pdfDoc.getPage(pageNumber1Based);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error(`Could not create 2D canvas context for page ${pageNumber1Based}`);
  }

  // Crisp paper-white base coat so transparent PDF regions render accurately
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: ctx,
    viewport,
  }).promise;

  page.cleanup?.();

  return new Promise<string>((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(URL.createObjectURL(blob));
        } else {
          resolve(canvas.toDataURL('image/jpeg', 0.9));
        }
      },
      'image/jpeg',
      0.9
    );
  });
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
  const [lightingMode, setLightingMode] = useState<'warm' | 'gallery' | 'nocturne'>('gallery');

  // Sync theme with prefers-color-scheme changes while defaulting to crisp light gallery mode
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      setLightingMode(e.matches ? 'nocturne' : 'gallery');
    };
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setLightingMode((prev) => (prev === 'nocturne' ? 'gallery' : 'nocturne'));
  }, []);

  // Dynamic PDF document state loaded exclusively from /public/magazine.pdf
  const pdfBlobRef = useRef<Blob | null>(null);
  const createdObjectUrlsRef = useRef<string[]>([]);
  const renderedPagesRef = useRef<Set<number>>(new Set());
  const [totalPages, setTotalPages] = useState<number>(0);
  const [pdfPageUrls, setPdfPageUrls] = useState<Record<number, string>>({});
  const [renderedCount, setRenderedCount] = useState(0);
  const [preloadRenderedCount, setPreloadRenderedCount] = useState(0);
  const [circuitSheetReady, setCircuitSheetReady] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [isIntroLoading, setIsIntroLoading] = useState(true);
  const growStartTimeRef = useRef<number>(0);

  // Download button animated UI feedback state: 'idle' | 'downloading' | 'done'
  const [downloadState, setDownloadState] = useState<'idle' | 'downloading' | 'done'>('idle');
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadCountdown, setDownloadCountdown] = useState<number>(3);

  const preloadTargetCount = getPreloadTargetCount(totalPages);

  const markPageRendered = useCallback(
    (pageIndex: number, renderedUrl: string, preloadLimit: number) => {
      if (renderedUrl.startsWith('blob:')) {
        createdObjectUrlsRef.current.push(renderedUrl);
      }
      setPdfPageUrls((prev) =>
        prev[pageIndex] === renderedUrl ? prev : { ...prev, [pageIndex]: renderedUrl }
      );
      if (!renderedPagesRef.current.has(pageIndex)) {
        renderedPagesRef.current.add(pageIndex);
        const totalDone = renderedPagesRef.current.size;
        setRenderedCount(totalDone);

        let priorityDone = 0;
        for (let i = 0; i < preloadLimit; i++) {
          if (renderedPagesRef.current.has(i)) {
            priorityDone++;
          }
        }
        setPreloadRenderedCount(priorityDone);
      }
    },
    []
  );

  const handleCircuitSheetReady = useCallback(() => {
    if (growStartTimeRef.current === 0) {
      growStartTimeRef.current = performance.now();
    }
    setCircuitSheetReady(true);
  }, []);

  // Load and render all pages directly from /public/magazine.pdf via PDF.js (no fallback to old static images)
  useEffect(() => {
    let cancelled = false;
    const urlsToCleanup = createdObjectUrlsRef.current;

    async function loadAndRenderMagazinePdf() {
      try {
        // Always bypass browser HTTP cache so updating /public/magazine.pdf reflects immediately
        const res = await fetch(HARDCODED_MAGAZINE_PDF_SRC, { cache: 'no-store' });
        if (!res.ok) {
          throw new Error(`Failed to fetch ${HARDCODED_MAGAZINE_PDF_SRC}: HTTP ${res.status}`);
        }
        const arrayBuf = await res.arrayBuffer();
        if (cancelled) return;

        // Keep a copy of the raw PDF blob for instant download
        pdfBlobRef.current = new Blob([arrayBuf.slice(0)], { type: 'application/pdf' });

        // Dynamically load pdfjs-dist in the browser and configure the local worker from /public/pdf.worker.min.mjs
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = HARDCODED_PDF_WORKER_SRC;

        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(arrayBuf),
          cMapPacked: true,
        });
        const pdfDoc = (await loadingTask.promise) as unknown as PdfDocumentRenderProxy;
        if (cancelled) return;

        const numPages = pdfDoc.numPages;
        const priorityCount = getPreloadTargetCount(numPages);
        setTotalPages(numPages);

        // Build page queue: render priority pages (0 .. priorityCount - 1) first, then remaining pages
        const queue: number[] = [];
        for (let i = 0; i < numPages; i++) {
          queue.push(i);
        }

        let cursor = 0;
        const concurrency = 3;

        async function runWorker() {
          while (!cancelled) {
            const idx = cursor++;
            if (idx >= queue.length) break;
            const pageIndex = queue[idx];
            try {
              const url = await renderPdfPageToUrl(pdfDoc, pageIndex + 1, 1.5);
              if (!cancelled) {
                markPageRendered(pageIndex, url, priorityCount);
              }
            } catch (pageErr) {
              console.error(`Error rendering PDF page ${pageIndex + 1}:`, pageErr);
            }
          }
        }

        const workers = Array.from({ length: Math.min(concurrency, numPages) }, () => runWorker());
        await Promise.all(workers);
      } catch (err) {
        console.error('Failed to load /magazine.pdf:', err);
      }
    }

    loadAndRenderMagazinePdf();

    return () => {
      cancelled = true;
      urlsToCleanup.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [markPageRendered]);

  // Smoothly animate loadProgress (0% -> 100%) over a 3.0s observable tree-growth curve once the
  // circuit tree sheet is ready, reaching 100% once the priority PDF pages have rendered.
  useEffect(() => {
    if (totalPages <= 0) return;

    const isAutostart =
      typeof window !== 'undefined' && window.location.search.includes('autostart=1');

    if (isAutostart && preloadRenderedCount >= preloadTargetCount) {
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

    const targetProgress = calculatePreloadProgress(preloadRenderedCount, preloadTargetCount);
    let rafId = 0;
    const growDurationMs = 3000;

    const step = (now: number) => {
      const elapsed = Math.max(0, now - growStartTimeRef.current);
      const t = Math.min(1, elapsed / growDurationMs);
      const eased01 = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const timeCap = Math.min(100, Math.round(eased01 * 100));

      setLoadProgress((prev) => {
        const pdfCap =
          preloadRenderedCount >= preloadTargetCount
            ? 100
            : Math.min(96, Math.max(targetProgress, prev));
        const nextVal = Math.min(pdfCap, timeCap);
        return Math.max(prev, nextVal);
      });

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [totalPages, preloadRenderedCount, preloadTargetCount, circuitSheetReady]);

  // Hold briefly at 100% so the completed Circuit Tree is clearly visible, then reveal the unread magazine
  useEffect(() => {
    if (totalPages > 0 && loadProgress >= 100 && preloadRenderedCount >= preloadTargetCount) {
      const isAutostart =
        typeof window !== 'undefined' && window.location.search.includes('autostart=1');
      const delay = isAutostart ? 30 : 480;
      const timer = window.setTimeout(() => {
        setIsIntroLoading(false);
      }, delay);
      return () => window.clearTimeout(timer);
    }
  }, [totalPages, loadProgress, preloadRenderedCount, preloadTargetCount]);

  const activeTotalPages = Math.max(1, totalPages);

  const handleFlip = useCallback(
    (e: FlipEvent) => {
      if (typeof e?.data === 'number') {
        const nextIdx = clampPageIndex(e.data, activeTotalPages);
        setCurrentPageIndex(nextIdx);
        if (nextIdx > 0) {
          setIsReading(true);
        } else {
          setIsReading(false);
        }
      }
    },
    [activeTotalPages]
  );

  const jumpToPage = useCallback(
    (pageIndex: number) => {
      const target = clampPageIndex(pageIndex, activeTotalPages);
      const flipInstance = bookRef.current?.pageFlip?.();
      if (flipInstance && typeof flipInstance.flip === 'function') {
        flipInstance.flip(target);
        setCurrentPageIndex(target);
      } else {
        setCurrentPageIndex(target);
      }
    },
    [activeTotalPages]
  );

  // Enter Reading State from Unread State with smooth visible 3D untilt & page flip
  const handleStartReading = useCallback(() => {
    setIsReading(true);
    if (currentPageIndex === 0 && activeTotalPages > 1) {
      window.setTimeout(() => {
        jumpToPage(1);
      }, 120);
    }
  }, [currentPageIndex, activeTotalPages, jumpToPage]);

  // Return to Unread State & Front Cover ("Home" SVG button) with smooth 3D tilt return
  const handleReturnHome = useCallback(() => {
    setIsReading(false);
    const flipInstance = bookRef.current?.pageFlip?.();
    if (flipInstance && typeof flipInstance.flip === 'function' && currentPageIndex !== 0) {
      flipInstance.flip(0);
    }
    setCurrentPageIndex(0);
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
      const nextIdx = clampPageIndex(currentPageIndex - 1, activeTotalPages);
      setCurrentPageIndex(nextIdx);
      if (nextIdx === 0) setIsReading(false);
    }
  }, [currentPageIndex, activeTotalPages]);

  const handleNextPage = useCallback(() => {
    const flipInstance = bookRef.current?.pageFlip?.();
    if (flipInstance && typeof flipInstance.flipNext === 'function') {
      flipInstance.flipNext();
    } else {
      setCurrentPageIndex((prev) => clampPageIndex(prev + 1, activeTotalPages));
    }
  }, [activeTotalPages]);

  // Animated PDF Download Handler with 3-2-1 internal countdown & monochrome SVG feedback
  const handleDownloadPdf = useCallback(() => {
    if (downloadState !== 'idle') return;
    setDownloadState('downloading');
    setDownloadProgress(0);
    setDownloadCountdown(3);

    const start = performance.now();
    const duration = 1200; // 400ms per countdown step (3 -> 2 -> 1)

    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      setDownloadProgress(Math.round(p * 100));
      const remainingStep = Math.max(1, Math.min(3, Math.ceil((1 - p) * 3)));
      setDownloadCountdown(remainingStep);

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
          setDownloadCountdown(3);
        }, 1050);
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
      data-state={
        isIntroLoading ? 'loading' : isReading ? `reading-page-${currentPageIndex + 1}` : 'unread'
      }
      data-reading={isReading ? 'true' : 'false'}
      data-total-pages={totalPages}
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

      {/* Top-Left Logo from /public (Black logo for light theme, Light logo for dark theme) */}
      <div className="fixed top-4 left-4 sm:top-5 sm:left-6 z-30">
        <button
          type="button"
          onClick={handleToggleTheme}
          data-testid="top-left-logo"
          data-theme-mode={lightingMode === 'nocturne' ? 'dark' : 'light'}
          aria-label="KGEC Logo"
          title="Switch light / dark theme"
          className="group relative flex items-center justify-center rounded-xl p-1 transition-transform duration-300 hover:scale-105 active:scale-95 cursor-pointer"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightingMode === 'nocturne' ? LOGO_DARK_THEME_SRC : LOGO_LIGHT_THEME_SRC}
            alt="KGEC Logo"
            className="w-11 h-11 sm:w-14 sm:h-14 object-contain select-none pointer-events-none transition-opacity duration-300"
          />
        </button>
      </div>

      {/* Center Interactive Magazine Flipbook Stage (Rendered 100% from /public/magazine.pdf) */}
      <main
        className="relative z-10 flex-1 w-full flex items-center justify-center px-4 sm:px-8 pt-4 pb-16 overflow-hidden"
        style={{ perspective: '1250px' }}
      >
        <motion.div
          data-testid="magazine-3d-stage"
          data-tilt-state={!isReading ? 'tilted-3d' : 'flat-reading'}
          initial={{
            opacity: 0,
            scale: 0.56,
            rotateY: -34,
            rotateX: 18,
            rotateZ: -7,
            y: 36,
          }}
          animate={{
            opacity: isIntroLoading ? 0 : 1,
            // Compact & 3D-tilted in Unread State; smoothly untilts and expands in Reading State
            scale: isIntroLoading
              ? 0.56
              : !isReading
              ? 0.72
              : currentPageIndex === 0 || currentPageIndex === activeTotalPages - 1
              ? 0.84
              : 0.94,
            rotateY: isIntroLoading ? -34 : !isReading ? -18 : 0,
            rotateX: isIntroLoading ? 18 : !isReading ? 11 : 0,
            rotateZ: isIntroLoading ? -7 : !isReading ? -3.5 : 0,
            y: isIntroLoading ? 36 : !isReading ? -4 : 0,
          }}
          whileHover={
            !isReading && !isIntroLoading
              ? {
                  scale: 0.75,
                  rotateY: -12,
                  rotateX: 7,
                  rotateZ: -2,
                  y: -10,
                }
              : undefined
          }
          transition={{
            duration: 1.05,
            ease: [0.22, 1, 0.36, 1],
          }}
          style={{ transformStyle: 'preserve-3d' }}
          className="group/magazine relative w-full max-w-[330px] sm:max-w-[920px] h-full max-h-[470px] sm:max-h-[630px] flex items-center justify-center cursor-grab active:cursor-grabbing"
        >
          <div
            className={`w-full h-full flex items-center justify-center transition-transform duration-1000 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              currentPageIndex === 0
                ? 'md:-translate-x-1/4'
                : currentPageIndex === activeTotalPages - 1
                ? 'md:translate-x-1/4'
                : 'translate-x-0'
            }`}
          >
            {!isMounted || totalPages <= 0 ? (
              <div className="w-[310px] sm:w-[440px] h-[430px] sm:h-[600px] flex items-center justify-center" />
            ) : (
              <HTMLFlipBook
                key={`pdf-flipbook-${totalPages}`}
                ref={bookRef}
                width={424}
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
                {Array.from({ length: totalPages }, (_, pageIndex) => {
                  const pageNumber = pageIndex + 1;
                  const isCover = pageNumber === 1 || pageNumber === totalPages;
                  const pdfRenderedSrc = pdfPageUrls[pageIndex];

                  return (
                    <Page
                      key={pageNumber}
                      pageNumber={pageNumber}
                      totalPages={totalPages}
                      isCover={isCover}
                    >
                      <div className="relative w-full h-full overflow-hidden bg-white">
                        {pdfRenderedSrc ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={pdfRenderedSrc}
                            alt={`Magazine PDF Page ${pageNumber} of ${totalPages}`}
                            decoding="async"
                            data-pdf-page={pageNumber}
                            className="object-fill object-center w-full h-full select-none pointer-events-none"
                          />
                        ) : (
                          <div
                            data-pdf-page-loading={pageNumber}
                            className="w-full h-full flex items-center justify-center bg-[#FAF8F5]"
                          >
                            <div className="w-7 h-7 rounded-full border-2 border-stone-300 border-t-stone-800 animate-spin" />
                          </div>
                        )}

                        {/* Subtle physical print sheen & vignette */}
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/10 via-transparent to-white/5"
                        />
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
                  disabled={currentPageIndex >= activeTotalPages - 1}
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

                {/* CLOSE MAGAZINE SVG BUTTON */}
                <motion.button
                  type="button"
                  data-testid="btn-close"
                  onClick={handleReturnHome}
                  aria-label="Close Magazine"
                  title="Close Magazine"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.92 }}
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center bg-white/10 hover:bg-amber-400/20 border border-white/15 hover:border-amber-400/50 text-white transition-colors cursor-pointer group"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="w-4 h-4 sm:w-[17px] sm:h-[17px] text-stone-100 group-hover:text-amber-300 transition-all duration-200 group-hover:rotate-90"
                  >
                    <path
                      d="M6 6l12 12M18 6L6 18"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* DOWNLOAD PDF BUTTON (MONOCHROME WITH INTERNAL 3-2-1 SVG COUNTDOWN & RING) */}
          <motion.button
            layout
            type="button"
            data-testid="btn-download"
            data-download-state={downloadState}
            data-download-countdown={downloadState === 'downloading' ? downloadCountdown : undefined}
            onClick={handleDownloadPdf}
            aria-label="Download Magazine PDF"
            title="Download Magazine PDF"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            className="relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 border border-white/15 text-stone-100 transition-transform cursor-pointer"
          >
            {/* Monochrome SVG Circular Countdown Ring */}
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
                  strokeWidth="1.6"
                  className="opacity-20"
                />
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={downloadState === 'done' ? 0 : strokeDashoffset}
                  className="transition-all duration-75"
                />
              </svg>
            )}

            <AnimatePresence mode="wait" initial={false}>
              {downloadState === 'downloading' ? (
                /* Compact SVG Countdown Number (3 -> 2 -> 1) Inside Button */
                <motion.svg
                  key={`countdown-${downloadCountdown}`}
                  viewBox="0 0 24 24"
                  fill="none"
                  initial={{ scale: 0.6, opacity: 0, y: 2 }}
                  animate={{ scale: 1, opacity: 1, y: 0 }}
                  exit={{ scale: 0.6, opacity: 0, y: -2 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 26 }}
                  className="w-4 h-4 sm:w-[17px] sm:h-[17px] text-stone-100"
                >
                  <text
                    x="12"
                    y="16.2"
                    textAnchor="middle"
                    fill="currentColor"
                    fontSize="12.5"
                    fontWeight="700"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
                  >
                    {downloadCountdown}
                  </text>
                </motion.svg>
              ) : downloadState === 'done' ? (
                /* Monochrome Checkmark SVG on Download Completion */
                <motion.svg
                  key="icon-done"
                  viewBox="0 0 24 24"
                  fill="none"
                  initial={{ scale: 0.55, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.55, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                  className="w-4 h-4 sm:w-[17px] sm:h-[17px] text-stone-100"
                >
                  <path
                    d="M5.5 12.8l4.2 4.2L18.5 7.5"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </motion.svg>
              ) : (
                /* Clean Monochrome Download Arrow & Tray SVG */
                <motion.svg
                  key="icon-download"
                  viewBox="0 0 24 24"
                  fill="none"
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.8, opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="w-4 h-4 sm:w-[17px] sm:h-[17px] text-stone-100"
                >
                  <path
                    d="M12 4v11m0 0l-3.75-3.75M12 15l3.75-3.75M4.5 17.25v1.25A1.5 1.5 0 006 20h12a1.5 1.5 0 001.5-1.5v-1.25"
                    stroke="currentColor"
                    strokeWidth="1.85"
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
