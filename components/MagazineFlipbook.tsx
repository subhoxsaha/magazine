'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import HTMLFlipBook from 'react-pageflip';
import { motion, AnimatePresence } from 'motion/react';
import Page from '@/components/Page';
import CircuitTreeStudio from '@/components/CircuitTreeStudio';
import VortexDotScene from '@/components/VortexDotScene';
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

interface InternalFlipPage {
  getDensity?: () => 'hard' | 'soft';
  setDrawingDensity?: (density: 'hard' | 'soft') => void;
  setHardDrawingAngle?: (angle: number) => void;
  setHardAngle?: (angle: number) => void;
}

interface PageFlipInstance {
  flip: (pageIndex: number, corner?: 'top' | 'bottom') => void;
  flipNext: (corner?: 'top' | 'bottom') => void;
  flipPrev: (corner?: 'top' | 'bottom') => void;
  turnToPage: (pageIndex: number) => void;
  getCurrentPageIndex: () => number;
  getPageCount: () => number;
  update?: () => void;
  getSettings?: () => {
    usePortrait?: boolean;
    minWidth?: number;
  };
  getRender?: () => {
    finishAnimation?: () => void;
    update?: () => void;
  };
  getFlipController?: () => {
    reset?: () => void;
  };
  getPageCollection?: () => {
    getPages?: () => InternalFlipPage[];
  };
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

const FLIPBOOK_EMPTY_STYLE: React.CSSProperties = {};
const PdfPagesContext = createContext<Record<number, string>>({});

/**
 * Restores interior soft pages in StPageFlip after a hard cover flip so repeated
 * open/close cycles never leave Page 2 stuck with hard drawing density.
 */
function restoreSoftPagesDensity(flipInstance?: PageFlipInstance, forceAllSoft = false) {
  const pages = flipInstance?.getPageCollection?.()?.getPages?.();
  if (!pages) return;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const isCoverPage = i === 0 || i === pages.length - 1;
    const targetDensity = forceAllSoft
      ? 'soft'
      : isCoverPage
      ? 'hard'
      : (p?.getDensity?.() ?? 'soft');
    p?.setDrawingDensity?.(targetDensity);
    p?.setHardAngle?.(0);
    p?.setHardDrawingAngle?.(0);
  }
}

function PdfPageSheet({
  pageNumber,
  pageIndex,
  totalPages,
}: {
  pageNumber: number;
  pageIndex: number;
  totalPages: number;
}) {
  const pdfPageUrls = useContext(PdfPagesContext);
  const pdfRenderedSrc = pdfPageUrls[pageIndex];

  return (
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
  );
}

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
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isClosingRef = useRef(false);
  const isSinglePageReadModeRef = useRef(false);
  const prevScrollTopRef = useRef(0);
  const isAutoScrollingToReadRef = useRef(false);
  const openTimerRef = useRef<number | null>(null);
  const spreadReadyTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const autoScrollTimerRef = useRef<number | null>(null);
  const coverResetTimerRef = useRef<number | null>(null);
  const coverResetFinishTimerRef = useRef<number | null>(null);
  const isMounted = useSyncExternalStore(
    emptySubscribe,
    getClientMountedSnapshot,
    getServerMountedSnapshot
  );

  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [singleReadStartPage, setSingleReadStartPage] = useState(0);
  const [isReading, setIsReading] = useState(false);
  const [isSinglePageReadMode, setIsSinglePageReadMode] = useState(false);
  const [lightingMode, setLightingMode] = useState<'warm' | 'gallery' | 'nocturne'>('nocturne');
  const [scrollProgress, setScrollProgress] = useState(0);
  const [footerProgress, setFooterProgress] = useState(0);
  const [isSpreadFullyOpen, setIsSpreadFullyOpen] = useState(false);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 800,
  });
  const viewportWidth = viewportSize.width;
  const viewportHeight = viewportSize.height;
  const isDesktopViewport = viewportWidth >= 768;
  const isSplitDesktop = viewportWidth >= 1024;
  const [pointerTilt, setPointerTilt] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isHoveringStage, setIsHoveringStage] = useState(false);
  const [coverDragRotate, setCoverDragRotate] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDraggingCover, setIsDraggingCover] = useState(false);
  const [isResettingCoverRotation, setIsResettingCoverRotation] = useState(false);
  const coverDragLatestRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const coverDragSessionRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    baseX: 0,
    baseY: 0,
  });

  // Track viewport width & height so split-desktop and compact-mobile geometry stay collision-free
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateViewport = () => {
      setViewportSize({
        width: Math.max(320, window.innerWidth),
        height: Math.max(480, window.innerHeight),
      });
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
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
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfRetryNonce, setPdfRetryNonce] = useState(0);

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
        setPreloadRenderedCount(Math.min(preloadLimit, totalDone));
      }
    },
    []
  );

  const handleCircuitSheetReady = useCallback(() => {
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

        // Build page queue: render Front Cover (0) and Back Cover / Last Page (numPages - 1) first,
        // followed by inner priority pages (1 .. priorityCount - 1), then remaining pages.
        const queue: number[] = [];
        if (numPages > 0) queue.push(0);
        if (numPages > 1) queue.push(numPages - 1);
        for (let i = 1; i < numPages - 1; i++) {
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
        if (!cancelled) {
          const message =
            err instanceof Error ? err.message : 'Unable to load magazine document.';
          setPdfError(message);
          setIsIntroLoading(false);
        }
      }
    }

    loadAndRenderMagazinePdf();

    return () => {
      cancelled = true;
      urlsToCleanup.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [markPageRendered, pdfRetryNonce]);

  // Strictly sequential 0 -> 1 -> 2 -> ... -> 100 preloader counter:
  // Every single number from 0 (0000000) to 100 (1100100) is displayed one by one (+1 per tick)
  // without ever skipping any integer, dynamically adjusting tick speed (fast or slow) based on
  // PDF page rendering progress and easing at the start/finish.
  useEffect(() => {
    if (!circuitSheetReady) return;

    const isAutostart =
      typeof window !== 'undefined' && window.location.search.includes('autostart=1');

    if (isAutostart && totalPages > 0 && preloadRenderedCount >= preloadTargetCount) {
      const t = window.setTimeout(() => {
        setLoadProgress(100);
        setIsIntroLoading(false);
      }, 0);
      return () => window.clearTimeout(t);
    }

    if (loadProgress >= 100) return;

    const pdfReady = totalPages > 0 && preloadRenderedCount >= preloadTargetCount;
    const rawTarget =
      totalPages <= 0
        ? 18
        : pdfReady
        ? 100
        : Math.min(
            96,
            Math.max(22, calculatePreloadProgress(preloadRenderedCount, preloadTargetCount))
          );

    if (loadProgress >= rawTarget) return;

    const remainingToTarget = rawTarget - loadProgress;

    // Variable cadence (fast in middle or when catching up, slower at start/end or when waiting for PDF pages)
    let tickDelayMs = 24;
    if (!pdfReady) {
      if (remainingToTarget <= 3) {
        tickDelayMs = 85;
      } else if (remainingToTarget <= 8) {
        tickDelayMs = 52;
      } else if (remainingToTarget <= 18) {
        tickDelayMs = 34;
      } else {
        tickDelayMs = 22;
      }
    } else {
      // PDF priority pages are ready: sweep sequentially through every remaining number 1-by-1
      if (loadProgress < 12) {
        tickDelayMs = 34;
      } else if (loadProgress > 90) {
        tickDelayMs = 36;
      } else {
        tickDelayMs = 20;
      }
    }

    const timer = window.setTimeout(() => {
      setLoadProgress((prev) => (prev < rawTarget ? prev + 1 : prev));
    }, tickDelayMs);

    return () => window.clearTimeout(timer);
  }, [
    circuitSheetReady,
    totalPages,
    preloadRenderedCount,
    preloadTargetCount,
    loadProgress,
  ]);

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

  // Exact scroll distance required for the 1st-screen paragraph (starting at 52vh) to reach top & lock
  const lockScrollDistance = useMemo(
    () =>
      Math.max(
        220,
        Math.round(viewportHeight * (isSplitDesktop ? 0.52 : 0.54) - (isDesktopViewport ? 20 : 14))
      ),
    [viewportHeight, isDesktopViewport, isSplitDesktop]
  );

  // Footer holds until Screen 2 magazine has fully opened AND user scrolls past the Screen 2 dwell zone
  const footerRevealStart = useMemo(
    () => lockScrollDistance + Math.round(viewportHeight * (isSplitDesktop ? 0.44 : 0.24)),
    [lockScrollDistance, viewportHeight, isSplitDesktop]
  );
  const footerRevealSpan = useMemo(
    () => Math.max(180, Math.round(viewportHeight * (isSplitDesktop ? 0.48 : 0.4))),
    [viewportHeight, isSplitDesktop]
  );

  const handleScrollToSpread = useCallback(() => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;
    scrollEl.scrollTo({ top: lockScrollDistance + 8, behavior: 'smooth' });
  }, [lockScrollDistance]);

  const handleRetryPdfLoad = useCallback(() => {
    renderedPagesRef.current.clear();
    setTotalPages(0);
    setPdfPageUrls({});
    setRenderedCount(0);
    setPreloadRenderedCount(0);
    setLoadProgress(0);
    setPdfError(null);
    setIsIntroLoading(true);
    setPdfRetryNonce((n) => n + 1);
  }, []);

  // Cleanup any open/close/reset timers on unmount
  useEffect(() => {
    return () => {
      if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
      if (spreadReadyTimerRef.current !== null) window.clearTimeout(spreadReadyTimerRef.current);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      if (autoScrollTimerRef.current !== null) window.clearTimeout(autoScrollTimerRef.current);
      if (coverResetTimerRef.current !== null) window.clearTimeout(coverResetTimerRef.current);
      if (coverResetFinishTimerRef.current !== null) {
        window.clearTimeout(coverResetFinishTimerRef.current);
      }
    };
  }, []);

  const clearCoverResetTimers = useCallback(() => {
    if (coverResetTimerRef.current !== null) {
      window.clearTimeout(coverResetTimerRef.current);
      coverResetTimerRef.current = null;
    }
    if (coverResetFinishTimerRef.current !== null) {
      window.clearTimeout(coverResetFinishTimerRef.current);
      coverResetFinishTimerRef.current = null;
    }
    setIsResettingCoverRotation(false);
  }, []);

  const scheduleCoverResetToOriginal = useCallback(() => {
    clearCoverResetTimers();
    const { x, y } = coverDragLatestRef.current;
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) return;

    // Wait a few seconds after interaction ends, then slowly return to the original 3D orientation
    coverResetTimerRef.current = window.setTimeout(() => {
      coverResetTimerRef.current = null;
      if (coverDragSessionRef.current.active) return;
      coverDragLatestRef.current = { x: 0, y: 0 };
      setIsResettingCoverRotation(true);
      setCoverDragRotate({ x: 0, y: 0 });
      setPointerTilt({ x: 0, y: 0 });

      coverResetFinishTimerRef.current = window.setTimeout(() => {
        coverResetFinishTimerRef.current = null;
        setIsResettingCoverRotation(false);
      }, 2050);
    }, 2600);
  }, [clearCoverResetTimers]);

  /**
   * Switches the live StPageFlip instance between:
   * - One Page Only View (singlePagePortrait = true -> StPageFlip "portrait" orientation, minWidth = 260 <= maxWidth = 424) when Read button is clicked
   * - Two Pages Side-by-Side View (singlePagePortrait = false -> StPageFlip "landscape" orientation, minWidth = 130) on scroll
   */
  const applyFlipbookViewMode = useCallback((singlePagePortrait: boolean) => {
    const inst = bookRef.current?.pageFlip?.();
    if (!inst) return;
    inst.getRender?.()?.finishAnimation?.();
    inst.getFlipController?.()?.reset?.();
    const settings = inst.getSettings?.();
    if (settings) {
      settings.usePortrait = singlePagePortrait;
      settings.minWidth = singlePagePortrait ? 220 : 120;
    }
    restoreSoftPagesDensity(inst, singlePagePortrait);
    inst.update?.();
  }, []);

  // Effect to re-sync StPageFlip boundsRect whenever single-page vs two-page container width changes in the DOM
  useEffect(() => {
    if (!isMounted || totalPages <= 0) return;
    applyFlipbookViewMode(isSinglePageReadMode);
    const rafId = window.requestAnimationFrame(() => {
      applyFlipbookViewMode(isSinglePageReadMode);
    });
    const timerId = window.setTimeout(() => {
      applyFlipbookViewMode(isSinglePageReadMode);
    }, 65);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [isMounted, totalPages, isSinglePageReadMode, isDesktopViewport, viewportHeight, applyFlipbookViewMode]);

  const handleFlip = useCallback(
    (e: FlipEvent) => {
      if (typeof e?.data !== 'number') return;
      const nextIdx = clampPageIndex(e.data, activeTotalPages);

      // While an explicit close action is returning to the front cover, ignore intermediate non-zero spread events
      if (isClosingRef.current) {
        if (nextIdx === 0) {
          isClosingRef.current = false;
          restoreSoftPagesDensity(bookRef.current?.pageFlip?.());
          setCurrentPageIndex(0);
          setIsReading(false);
        }
        return;
      }

      setCurrentPageIndex(nextIdx);
      if (nextIdx > 0 || isSinglePageReadModeRef.current) {
        setIsReading(true);
      } else {
        restoreSoftPagesDensity(bookRef.current?.pageFlip?.());
        setIsReading(false);
      }
    },
    [activeTotalPages]
  );

  // Open the 2-page spread when locked in Screen 2 on scroll (TWO PAGES SIDE BY SIDE, no Prev/Next/Close dock buttons)
  const openScrollTwoPageSpread = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (spreadReadyTimerRef.current !== null) {
      window.clearTimeout(spreadReadyTimerRef.current);
      spreadReadyTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    isClosingRef.current = false;
    isSinglePageReadModeRef.current = false;
    setIsSinglePageReadMode(false);
    setIsSpreadFullyOpen(false);
    setIsHoveringStage(false);
    setPointerTilt({ x: 0, y: 0 });
    clearCoverResetTimers();
    coverDragLatestRef.current = { x: 0, y: 0 };
    setCoverDragRotate({ x: 0, y: 0 });
    setIsDraggingCover(false);
    coverDragSessionRef.current.active = false;
    setIsReading(true);

    applyFlipbookViewMode(false);

    if (activeTotalPages > 1) {
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        if (isClosingRef.current) return;
        const inst = bookRef.current?.pageFlip?.();
        if (!inst) {
          setCurrentPageIndex(1);
          setIsSpreadFullyOpen(true);
          return;
        }
        applyFlipbookViewMode(false);
        const actualIdx = inst.getCurrentPageIndex?.() ?? 0;
        if (actualIdx === 0) {
          if (typeof inst.flipNext === 'function') {
            inst.flipNext('top');
          } else if (typeof inst.flip === 'function') {
            inst.flip(1);
          }
          setCurrentPageIndex(1);
        }
        // Hold footer initialization until the 2-page spread flip finishes opening (~840ms)
        spreadReadyTimerRef.current = window.setTimeout(() => {
          spreadReadyTimerRef.current = null;
          if (!isClosingRef.current) {
            setIsSpreadFullyOpen(true);
          }
        }, 840);
      }, 95);
    } else {
      spreadReadyTimerRef.current = window.setTimeout(() => {
        spreadReadyTimerRef.current = null;
        if (!isClosingRef.current) {
          setIsSpreadFullyOpen(true);
        }
      }, 450);
    }
  }, [activeTotalPages, applyFlipbookViewMode, clearCoverResetTimers]);

  // Open One Page Only View when clicking the Read button in the bottom dock:
  // No scrolling, no editorial text overlay — just each single readable page centered on screen with Prev/Next/Close/Download buttons.
  const openSinglePageReadView = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (spreadReadyTimerRef.current !== null) {
      window.clearTimeout(spreadReadyTimerRef.current);
      spreadReadyTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    const resumeIdx = currentPageIndex > 0 ? currentPageIndex : 0;
    setSingleReadStartPage(resumeIdx);

    isClosingRef.current = false;
    isSinglePageReadModeRef.current = true;
    setIsSinglePageReadMode(true);
    setIsSpreadFullyOpen(false);
    setIsHoveringStage(false);
    setPointerTilt({ x: 0, y: 0 });
    clearCoverResetTimers();
    coverDragLatestRef.current = { x: 0, y: 0 };
    setCoverDragRotate({ x: 0, y: 0 });
    setIsDraggingCover(false);
    coverDragSessionRef.current.active = false;
    setIsReading(true);

    if (activeTotalPages > 1) {
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        if (isClosingRef.current) return;
        const inst = bookRef.current?.pageFlip?.();
        if (!inst) {
          setCurrentPageIndex(resumeIdx > 0 ? resumeIdx : 1);
          return;
        }
        applyFlipbookViewMode(true);
        const actualIdx = inst.getCurrentPageIndex?.() ?? 0;
        if (resumeIdx === 0 && actualIdx === 0) {
          if (typeof inst.flipNext === 'function') {
            inst.flipNext('top');
          } else if (typeof inst.flip === 'function') {
            inst.flip(1);
          }
          setCurrentPageIndex(1);
        }
      }, 110);
    }
  }, [activeTotalPages, currentPageIndex, applyFlipbookViewMode, clearCoverResetTimers]);

  // Close Magazine & return to Front Cover in 3D Tilted Unread State
  const closeToCover = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (spreadReadyTimerRef.current !== null) {
      window.clearTimeout(spreadReadyTimerRef.current);
      spreadReadyTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    isClosingRef.current = true;
    isSinglePageReadModeRef.current = false;
    setIsSinglePageReadMode(false);
    setIsSpreadFullyOpen(false);
    setIsReading(false);
    setCurrentPageIndex(0);
    clearCoverResetTimers();
    coverDragLatestRef.current = { x: 0, y: 0 };
    setCoverDragRotate({ x: 0, y: 0 });
    setIsDraggingCover(false);
    coverDragSessionRef.current.active = false;

    const flipInstance = bookRef.current?.pageFlip?.();
    if (!flipInstance) {
      isClosingRef.current = false;
      return;
    }

    // Restore 2-page landscape cover geometry before closing to front cover
    applyFlipbookViewMode(false);

    const actualPage = flipInstance.getCurrentPageIndex?.() ?? currentPageIndex;
    if (actualPage > 0) {
      // If deeper than the first inner spread, snap underlying spread to page 1 first so the cover closes cleanly
      if (actualPage > 2 && typeof flipInstance.turnToPage === 'function') {
        flipInstance.turnToPage(1);
      }
      restoreSoftPagesDensity(flipInstance);

      if (typeof flipInstance.flipPrev === 'function') {
        flipInstance.flipPrev('top');
      } else if (typeof flipInstance.flip === 'function') {
        flipInstance.flip(0);
      } else if (typeof flipInstance.turnToPage === 'function') {
        flipInstance.turnToPage(0);
      }

      // Guarantee the flipbook settles on page 0 and restores soft density after the closing animation
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        const inst = bookRef.current?.pageFlip?.();
        inst?.getRender?.()?.finishAnimation?.();
        if ((inst?.getCurrentPageIndex?.() ?? 0) !== 0) {
          inst?.turnToPage?.(0);
        }
        restoreSoftPagesDensity(inst);
        setCurrentPageIndex(0);
        setIsReading(false);
        isClosingRef.current = false;
      }, 840);
    } else {
      flipInstance.turnToPage?.(0);
      restoreSoftPagesDensity(flipInstance);
      isClosingRef.current = false;
    }
  }, [currentPageIndex, applyFlipbookViewMode, clearCoverResetTimers]);

  // Enter Single-Page Reading Mode (via Read button in bottom dock):
  // Opens each page in clean single-page view mode WITHOUT scrolling, showing only the page and the bottom nav.
  const handleStartReading = useCallback(() => {
    isAutoScrollingToReadRef.current = false;
    if (autoScrollTimerRef.current !== null) {
      window.clearTimeout(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }

    const scrollEl = scrollContainerRef.current;
    if (scrollEl) {
      scrollEl.scrollTo({ top: 0, behavior: 'auto' });
    }
    prevScrollTopRef.current = 0;
    setScrollProgress(0);
    setFooterProgress(0);
    setIsSpreadFullyOpen(false);
    openSinglePageReadView();
  }, [openSinglePageReadView]);

  // Close Magazine (via Close button or Escape): return to 1st screen above introduction text, close cover & tilt back in 3D
  const handleReturnHome = useCallback(() => {
    isAutoScrollingToReadRef.current = false;
    if (autoScrollTimerRef.current !== null) {
      window.clearTimeout(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }

    const scrollEl = scrollContainerRef.current;
    if (scrollEl) {
      scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
    }
    prevScrollTopRef.current = 0;
    setScrollProgress(0);
    setFooterProgress(0);
    setIsSpreadFullyOpen(false);
    closeToCover();
  }, [closeToCover]);

  // Scroll-driven two-screen transition (active only when NOT in Single-Page Read button mode):
  // - Screen 1 (progress <= 0.04): closed 3D magazine can be rotated (showing last PDF page on back cover), no scale up on touch.
  // - Between Screen 1 and Screen 2 (0.04 < progress < 0.88): magazine translates smoothly with ZERO touch or interaction.
  // - Screen 2 (progress >= 0.88): magazine locks and opens TWO PAGES SIDE BY SIDE; footer holds until spread fully opens.
  const handleContainerScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (isSinglePageReadModeRef.current) return;

      const top = e.currentTarget.scrollTop;
      const prevTop = prevScrollTopRef.current;
      prevScrollTopRef.current = top;

      const progress = Math.max(0, Math.min(1, top / lockScrollDistance));
      setScrollProgress(progress);

      const nextFooterProgress = Math.max(
        0,
        Math.min(1, (top - footerRevealStart) / footerRevealSpan)
      );
      setFooterProgress(nextFooterProgress);

      if (progress <= 0.25) {
        setIsSpreadFullyOpen(false);
      }

      // As soon as scrolling leaves Screen 1, reset any Screen 1 3D rotation or hover state
      if (progress > 0.03) {
        clearCoverResetTimers();
        if (coverDragSessionRef.current.active) {
          coverDragSessionRef.current.active = false;
          setIsDraggingCover(false);
        }
        coverDragLatestRef.current = { x: 0, y: 0 };
        setCoverDragRotate((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
        setPointerTilt((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
        setIsHoveringStage(false);
      }

      if (isIntroLoading || totalPages <= 0) return;

      const isScrollingDown = top > prevTop + 0.5;
      const isScrollingUp = top < prevTop - 0.5;

      if (
        isScrollingDown &&
        progress >= 0.88 &&
        !isReading &&
        !isSinglePageReadModeRef.current &&
        !isClosingRef.current
      ) {
        openScrollTwoPageSpread();
      } else if (
        isScrollingUp &&
        progress <= 0.72 &&
        isReading &&
        !isAutoScrollingToReadRef.current &&
        !isClosingRef.current
      ) {
        closeToCover();
      }
    },
    [
      lockScrollDistance,
      footerRevealStart,
      footerRevealSpan,
      isIntroLoading,
      totalPages,
      isReading,
      openScrollTwoPageSpread,
      closeToCover,
      clearCoverResetTimers,
    ]
  );

  // Strict interaction states across Screen 1, Transition, Screen 2, and Read Button Mode:
  const isOnScreen1 =
    !isIntroLoading && !isReading && !isSinglePageReadMode && scrollProgress <= 0.04;
  const isInScrollTransition =
    !isIntroLoading && !isSinglePageReadMode && scrollProgress > 0.04 && scrollProgress < 0.88;
  const isScreen2Locked =
    !isIntroLoading && !isSinglePageReadMode && scrollProgress >= 0.88;

  // Screen 1 pointer/touch 3D rotation handlers (rotates closed magazine up to ±180° to reveal last PDF page on back cover, without scaling up;
  // after releasing, waits a few seconds then slowly returns to the original 3D orientation)
  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isOnScreen1) return;
      clearCoverResetTimers();
      coverDragSessionRef.current = {
        active: true,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        baseX: coverDragRotate.x,
        baseY: coverDragRotate.y,
      };
      setIsDraggingCover(true);
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore pointer capture errors on synthetic events
      }
    },
    [isOnScreen1, coverDragRotate.x, coverDragRotate.y, clearCoverResetTimers]
  );

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isOnScreen1) return;

      if (coverDragSessionRef.current.active) {
        const dx = e.clientX - coverDragSessionRef.current.startX;
        const dy = e.clientY - coverDragSessionRef.current.startY;
        const nextY = Math.max(
          -180,
          Math.min(180, coverDragSessionRef.current.baseY + dx * 0.95)
        );
        const nextX = Math.max(
          -22,
          Math.min(22, coverDragSessionRef.current.baseX - dy * 0.35)
        );
        coverDragLatestRef.current = { x: nextX, y: nextY };
        setCoverDragRotate({ x: nextX, y: nextY });
        return;
      }

      if (e.pointerType === 'touch') return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const normX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const normY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      setPointerTilt({
        x: Math.max(-7.5, Math.min(7.5, -normY * 6.5)),
        y: Math.max(-8.5, Math.min(8.5, normX * 7.5)),
      });
    },
    [isOnScreen1]
  );

  const handleStagePointerUpOrCancel = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (coverDragSessionRef.current.active) {
        coverDragSessionRef.current.active = false;
        setIsDraggingCover(false);
        try {
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        } catch {
          // Ignore pointer capture errors
        }
        scheduleCoverResetToOriginal();
      }
    },
    [scheduleCoverResetToOriginal]
  );

  const handleStagePointerEnter = useCallback(() => {
    if (isOnScreen1) {
      setIsHoveringStage(true);
    }
  }, [isOnScreen1]);

  const handleStagePointerLeave = useCallback(() => {
    setIsHoveringStage(false);
    setPointerTilt({ x: 0, y: 0 });
    if (coverDragSessionRef.current.active) {
      coverDragSessionRef.current.active = false;
      setIsDraggingCover(false);
      scheduleCoverResetToOriginal();
    }
  }, [scheduleCoverResetToOriginal]);

  const handlePrevPage = useCallback(() => {
    const flipInstance = bookRef.current?.pageFlip?.();
    const actualPage = flipInstance?.getCurrentPageIndex?.() ?? currentPageIndex;
    if (actualPage <= 0) {
      if (!isSinglePageReadModeRef.current) {
        handleReturnHome();
      }
      return;
    }
    // In 2-page spread mode, if on the first inner spread (Page 2-3), going back closes the cover;
    // in 1-page-only Read button mode, flip back one single page at a time all the way to Page 1.
    if (!isSinglePageReadModeRef.current && actualPage <= 2) {
      handleReturnHome();
      return;
    }
    if (flipInstance && typeof flipInstance.flipPrev === 'function') {
      flipInstance.flipPrev();
    } else {
      const nextIdx = clampPageIndex(currentPageIndex - 1, activeTotalPages);
      setCurrentPageIndex(nextIdx);
      if (nextIdx === 0 && !isSinglePageReadModeRef.current) setIsReading(false);
    }
  }, [currentPageIndex, activeTotalPages, handleReturnHome]);

  const handleNextPage = useCallback(() => {
    const flipInstance = bookRef.current?.pageFlip?.();
    if (flipInstance && typeof flipInstance.flipNext === 'function') {
      flipInstance.flipNext();
    } else {
      setCurrentPageIndex((prev) => clampPageIndex(prev + 1, activeTotalPages));
    }
  }, [activeTotalPages]);

  // Memoize the flipbook page elements on [totalPages, isSinglePageReadMode] so that in single-page
  // Read button mode all pages use soft single-page portrait density, while 2-page scroll mode uses hard covers.
  const flipbookPages = useMemo(() => {
    if (totalPages <= 0) return [];
    return Array.from({ length: totalPages }, (_, pageIndex) => {
      const pageNumber = pageIndex + 1;
      const isCover = !isSinglePageReadMode && (pageNumber === 1 || pageNumber === totalPages);

      return (
        <Page
          key={`${isSinglePageReadMode ? 'single' : 'double'}-${pageNumber}`}
          pageNumber={pageNumber}
          totalPages={totalPages}
          isCover={isCover}
        >
          <PdfPageSheet
            pageNumber={pageNumber}
            pageIndex={pageIndex}
            totalPages={totalPages}
          />
        </Page>
      );
    });
  }, [totalPages, isSinglePageReadMode]);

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

  const PAGE_ASPECT = 424 / 600;
  const leftRailWidth = isSplitDesktop ? (viewportWidth >= 1280 ? 370 : 320) : 0;
  const railTotalOffset = isSplitDesktop ? leftRailWidth + 44 : 0;
  const desktopStageShiftX = isSplitDesktop ? Math.round((railTotalOffset - 16) * 0.5) : 0;

  // Responsive single-page dimensions for 2-page spread mode vs single-page reader mode
  const availSpreadW = isSplitDesktop
    ? Math.max(380, viewportWidth - railTotalOffset - 32)
    : Math.min(viewportWidth * 0.94, 760);
  const availSpreadH = isSplitDesktop
    ? Math.max(300, viewportHeight - 150)
    : Math.max(220, viewportHeight - 250);
  const spreadPageH = Math.round(
    Math.min(
      isSplitDesktop ? 580 : 450,
      isSplitDesktop ? availSpreadH : availSpreadH * 0.88,
      (availSpreadW * 0.5) / PAGE_ASPECT
    )
  );
  const spreadPageW = Math.round(spreadPageH * PAGE_ASPECT);

  const availReadW = Math.min(viewportWidth * 0.92, 460);
  const availReadH = Math.max(260, viewportHeight - 132);
  const readPageH = Math.round(Math.min(620, availReadH, availReadW / PAGE_ASPECT));
  const readPageW = Math.round(readPageH * PAGE_ASPECT);

  const activePageW = isSinglePageReadMode ? readPageW : spreadPageW;
  const activePageH = isSinglePageReadMode ? readPageH : spreadPageH;

  // Scroll-driven trajectory from Screen 1 (tilted 3D cover) to Screen 2 (flat open spread):
  const rawScrollMove = isReading && !isSinglePageReadMode ? 1 : scrollProgress;
  const easedScrollMove = 1 - Math.pow(1 - rawScrollMove, 3);
  const hoverTransitionBlend =
    isOnScreen1 && isHoveringStage && !isDraggingCover && isSplitDesktop ? 0.55 : 0;
  const activePoseBlend = Math.min(1, easedScrollMove + hoverTransitionBlend * (1 - easedScrollMove));

  // Screen 1 initial coordinates (clean right-center on split desktop, upper safe zone on mobile/tablet)
  const mobileCoverMaxScale = Math.min(0.95, (viewportHeight * 0.4) / Math.max(1, spreadPageH));
  const screen1Scale = isSplitDesktop ? 0.86 : mobileCoverMaxScale;
  const screen1X = isSplitDesktop ? desktopStageShiftX : -6;
  const screen1Y = isSplitDesktop ? -10 : Math.round(-viewportHeight * 0.2);
  const screen1RotateY = isSplitDesktop ? -18 : -19;
  const screen1RotateX = isSplitDesktop ? 10 : 12;
  const screen1RotateZ = isSplitDesktop ? -4.5 : -6;

  // Screen 2 locked coordinates (split right-center on desktop, lower reading zone below docked text on mobile/tablet)
  const mobileSpreadScale = Math.min(
    0.96,
    (viewportHeight * 0.44) / Math.max(1, spreadPageH)
  );
  const screen2TargetScale = isSplitDesktop
    ? currentPageIndex === 0 || currentPageIndex === activeTotalPages - 1
      ? 0.94
      : 1
    : mobileSpreadScale;
  const screen2X = isSplitDesktop ? desktopStageShiftX : 0;
  const screen2Y = isSplitDesktop ? -8 : Math.round(viewportHeight * 0.145);

  const stageScale = isSinglePageReadMode
    ? 1
    : screen1Scale + (screen2TargetScale - screen1Scale) * easedScrollMove;
  const stageX = isSinglePageReadMode
    ? 0
    : screen1X +
      (screen2X - screen1X) * activePoseBlend +
      (isOnScreen1 ? pointerTilt.y * 0.65 * (1 - easedScrollMove) : 0);
  const canRevealFooter = !isIntroLoading && !isSinglePageReadMode && isScreen2Locked && isSpreadFullyOpen;
  const effectiveFooterProgress = canRevealFooter ? footerProgress : 0;

  const footerLiftY = isSinglePageReadMode
    ? 0
    : Math.round(effectiveFooterProgress * viewportHeight * (isSplitDesktop ? 0.28 : 0.42));
  const stageY = isSinglePageReadMode
    ? -14
    : screen1Y +
      (screen2Y - screen1Y) * easedScrollMove -
      footerLiftY -
      (isOnScreen1 ? pointerTilt.x * 0.55 * (1 - easedScrollMove) : 0);
  const stageOpacityInScroll =
    isIntroLoading
      ? 0
      : isSinglePageReadMode
      ? 1
      : Math.max(0, 1 - effectiveFooterProgress * 1.25);

  // Unified Apple-style frosted UI button surfaces shared by bottom dock & in-UI controls
  const appleBtnSurface =
    lightingMode === 'nocturne'
      ? 'bg-white/[0.09] hover:bg-white/[0.17] active:bg-white/[0.22] text-[#f5f5f7] border border-white/[0.12]'
      : 'bg-black/[0.05] hover:bg-black/[0.10] active:bg-black/[0.14] text-[#1d1d1f] border border-black/[0.08]';
  const applePillBtnClass = `inline-flex items-center justify-center gap-1.5 rounded-full backdrop-blur-xl transition-all duration-200 cursor-pointer ${appleBtnSurface}`;
  const appleIconBtnClass = `relative z-10 w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-all duration-200 cursor-pointer ${appleBtnSurface}`;
  const stageRotateY = isSinglePageReadMode
    ? 0
    : screen1RotateY * (1 - activePoseBlend) +
      (isOnScreen1 ? (coverDragRotate.y + pointerTilt.y) * (1 - easedScrollMove) : 0);
  const stageRotateX = isSinglePageReadMode
    ? 0
    : screen1RotateX * (1 - activePoseBlend) +
      (isOnScreen1 ? (coverDragRotate.x + pointerTilt.x) * (1 - easedScrollMove) : 0);
  const stageRotateZ = isSinglePageReadMode
    ? 0
    : screen1RotateZ * (1 - activePoseBlend) +
      (isOnScreen1 ? pointerTilt.y * 0.15 * (1 - easedScrollMove) : 0);

  // When rotated past ±90° on Screen 1, the back of the closed magazine faces the viewer and displays the LAST page of the PDF
  const isShowingBackCover =
    !isReading && !isSinglePageReadMode && currentPageIndex === 0 && Math.abs(stageRotateY) > 90;
  const lastPdfPageUrl = totalPages > 0 ? pdfPageUrls[totalPages - 1] : undefined;

  // Heading horizontal translation:
  // - On Mobile/Tablet: translates smoothly from 0px to 56px beside top-left logo on Screen 2
  // - On Split Desktop: aligned beside top-left logo (68px)
  const headingLogoOffsetPx = isSplitDesktop ? 68 : Math.round(easedScrollMove * 56);
  const headingMinHeightPx = isSplitDesktop ? 52 : Math.round(28 + easedScrollMove * 16);

  // Page alteration (clicking/dragging flipbook pages) is ONLY active in Single-Page Read Mode OR when locked in Screen 2
  const canInteractWithFlipbookPages =
    isSinglePageReadMode || (isScreen2Locked && isReading && !isInScrollTransition);

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleContainerScroll}
      data-state={
        isIntroLoading ? 'loading' : isReading ? `reading-page-${currentPageIndex + 1}` : 'unread'
      }
      data-reading={isReading ? 'true' : 'false'}
      data-view-mode={isSinglePageReadMode ? 'one-page-only' : 'two-pages-side-by-side'}
      data-screen-lock={
        isSinglePageReadMode
          ? 'read-button-single-page'
          : isScreen2Locked
          ? 'locked-screen-2'
          : isInScrollTransition
          ? 'transitioning'
          : 'screen-1'
      }
      data-total-pages={totalPages}
      data-rendered-pages={renderedCount}
      data-pdf-source={HARDCODED_MAGAZINE_PDF_SRC}
      data-scroll-progress={scrollProgress.toFixed(2)}
      className={`magazine-scroll-track relative w-screen h-screen overflow-x-hidden select-none ${
        !isIntroLoading && !isSinglePageReadMode ? 'overflow-y-auto scroll-smooth' : 'overflow-hidden'
      }`}
    >
      {/* Circuit Tree Preloader (Observable Growing Tree + Binary 0-100) & Permanent Website Circuit Background */}
      <CircuitTreeStudio
        loadProgress={loadProgress}
        isIntroLoading={isIntroLoading}
        lightingMode={lightingMode}
        onSheetReady={handleCircuitSheetReady}
      />

      {/* Semantic & Dynamic Cosmic Vortex Dot Scene Backdrop (z-[2]) */}
      <div
        aria-hidden={isIntroLoading}
        data-testid="magazine-vortex-dot-scene"
        className={`pointer-events-none fixed inset-0 z-[2] transition-opacity duration-1000 ease-out ${
          isIntroLoading
            ? 'opacity-0'
            : isSinglePageReadMode
            ? lightingMode === 'nocturne'
              ? 'opacity-45'
              : 'opacity-25'
            : lightingMode === 'nocturne'
            ? 'opacity-95'
            : 'opacity-40'
        }`}
      >
        <VortexDotScene
          theme={lightingMode === 'nocturne' ? 'dark' : 'light'}
          zoom={isSplitDesktop ? 1.18 : 1.05}
          scrollProgress={scrollProgress}
          paused={isIntroLoading}
          voidConfig={{
            x: isSplitDesktop ? 0.5 : 0.54,
            y: isSplitDesktop ? 0.5 : 0.42,
          }}
          caption="Monochrome dot vortex and lone silhouette backdrop for Synapse magazine."
        />
        {/* Subtle left editorial scrim on split desktop so Synapse typography stays crisp over the zoomed vortex */}
        <div
          aria-hidden="true"
          className={`hidden lg:block absolute inset-y-0 left-0 w-[440px] xl:w-[500px] transition-colors duration-700 ${
            lightingMode === 'nocturne'
              ? 'bg-gradient-to-r from-[#060A12]/88 via-[#060A12]/50 to-transparent'
              : 'bg-gradient-to-r from-[#FAF8F3]/85 via-[#FAF8F3]/45 to-transparent'
          }`}
        />
      </div>

      {/* Smooth Bottom Gradient Mask (z-[8]: Above behind-layer text z-[5], below bottom circuit traces z-10) */}
      <div
        aria-hidden="true"
        data-testid="bottom-text-gradient-mask"
        className={`pointer-events-none fixed bottom-0 inset-x-0 h-[112px] sm:h-[136px] z-[8] transition-colors duration-700 ${
          lightingMode === 'nocturne'
            ? 'bg-gradient-to-t from-[#060A12] via-[#060A12]/85 to-transparent'
            : 'bg-gradient-to-t from-[#FAF8F3] via-[#FAF8F3]/85 to-transparent'
        }`}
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

      {/* Fixed Viewport Interactive 3D Magazine Stage:
          - Screen 1: Closed magazine can be rotated in 3D (showing last page of PDF on back cover when rotated > 90°), no scale increase on touch.
          - Between Screen 1 & Screen 2 transition: ZERO touch or interaction on magazine (pointer-events-none).
          - Screen 2: Locked below paragraph and opens two pages side by side; pages can be altered only in Screen 2.
          - Read button click: Opens clean centered single-page readable view without scrolling, with Prev/Next/Close/Download dock buttons. */}
      <main
        className="fixed inset-0 z-20 w-full h-full flex flex-col items-center justify-center px-3 sm:px-8 pt-2 pb-16 pointer-events-none overflow-hidden"
        style={{ perspective: '1400px' }}
      >
        <motion.div
          data-testid="magazine-3d-stage"
          data-tilt-state={isReading ? 'flat-reading' : 'tilted-3d'}
          data-spread-mode={isSinglePageReadMode ? 'one-page-only' : 'two-pages-side-by-side'}
          data-back-cover-visible={isShowingBackCover ? 'true' : 'false'}
          data-interaction-locked={isInScrollTransition ? 'true' : 'false'}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUpOrCancel}
          onPointerCancel={handleStagePointerUpOrCancel}
          onPointerEnter={handleStagePointerEnter}
          onPointerLeave={handleStagePointerLeave}
          initial={{
            opacity: 0,
            scale: 0.52,
            rotateY: -32,
            rotateX: 18,
            rotateZ: -8,
            x: -16,
            y: -24,
          }}
          animate={{
            opacity: stageOpacityInScroll,
            scale: isIntroLoading ? 0.52 : stageScale,
            rotateY: isIntroLoading ? -32 : stageRotateY,
            rotateX: isIntroLoading ? 18 : stageRotateX,
            rotateZ: isIntroLoading ? -8 : stageRotateZ,
            x: isIntroLoading ? -16 : stageX,
            y: isIntroLoading ? -24 : stageY,
          }}
          transition={{
            duration: isDraggingCover
              ? 0.05
              : isResettingCoverRotation
              ? 1.45
              : isInScrollTransition || effectiveFooterProgress > 0.01
              ? 0.16
              : isHoveringStage && isOnScreen1
              ? 0.3
              : 0.62,
            ease: [0.22, 1, 0.36, 1],
          }}
          style={{
            transformStyle: 'preserve-3d',
            touchAction: isOnScreen1 ? 'pan-y' : 'auto',
            width: isSinglePageReadMode ? activePageW : activePageW * 2,
            height: activePageH,
          }}
          className={`${
            isInScrollTransition ? 'pointer-events-none' : 'pointer-events-auto'
          } group/magazine relative flex items-center justify-center ${
            isInScrollTransition
              ? 'cursor-default'
              : 'cursor-grab active:cursor-grabbing'
          }`}
        >
          {/* 3D Back Cover Plane (Displays the LAST page of the PDF via GPU backfaceVisibility when rotated past ±90° on Screen 1) */}
          {!isReading && !isSinglePageReadMode && currentPageIndex === 0 && (
            <div
              data-testid="magazine-back-cover-last-page"
              aria-label={`Magazine Back Cover (Page ${activeTotalPages})`}
              style={{
                transform: 'rotateY(180deg) translateZ(2px)',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
              }}
              className="pointer-events-none absolute inset-0 flex items-center justify-center z-30"
            >
              <div
                style={{ width: activePageW, height: activePageH }}
                className="relative rounded-[2px] overflow-hidden bg-white shadow-2xl border border-stone-300/60"
              >
                {lastPdfPageUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={lastPdfPageUrl}
                    alt={`Magazine Last Page ${activeTotalPages}`}
                    data-back-cover-pdf-page={activeTotalPages}
                    className="w-full h-full object-fill object-center select-none pointer-events-none"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-[#FAF8F5]">
                    <div className="w-6 h-6 rounded-full border-2 border-stone-300 border-t-stone-800 animate-spin" />
                  </div>
                )}
                {/* Subtle physical back-cover spine edge & print sheen */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-2.5 bg-gradient-to-l from-black/22 via-black/8 to-transparent"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/10 via-transparent to-white/10"
                />
              </div>
            </div>
          )}

          <div
            style={{
              transform:
                !isReading && !isSinglePageReadMode && currentPageIndex === 0
                  ? 'translateZ(2px)'
                  : undefined,
              backfaceVisibility:
                !isReading && !isSinglePageReadMode && currentPageIndex === 0
                  ? 'hidden'
                  : 'visible',
              WebkitBackfaceVisibility:
                !isReading && !isSinglePageReadMode && currentPageIndex === 0
                  ? 'hidden'
                  : 'visible',
              filter: !isReading
                ? lightingMode === 'nocturne'
                  ? 'drop-shadow(8px 14px 20px rgba(0,0,0,0.38))'
                  : 'drop-shadow(8px 14px 18px rgba(15,23,42,0.11))'
                : lightingMode === 'nocturne'
                ? 'drop-shadow(0px 10px 22px rgba(0,0,0,0.40))'
                : 'drop-shadow(0px 10px 20px rgba(15,23,42,0.10))',
            }}
            className={`w-full h-full flex items-center justify-center transition-transform duration-800 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              canInteractWithFlipbookPages ? 'pointer-events-auto' : 'pointer-events-none'
            } ${
              isSinglePageReadMode
                ? 'translate-x-0'
                : currentPageIndex === 0
                ? '-translate-x-1/4'
                : currentPageIndex === activeTotalPages - 1
                ? 'translate-x-1/4'
                : 'translate-x-0'
            }`}
          >
            {pdfError ? (
              <div
                role="alert"
                className={`pointer-events-auto mx-auto max-w-xs rounded-2xl border p-5 text-center backdrop-blur-xl ${
                  lightingMode === 'nocturne'
                    ? 'border-white/15 bg-black/75 text-stone-100'
                    : 'border-stone-300 bg-white/90 text-stone-900'
                }`}
              >
                <p className="font-serif text-lg">Unable to open edition</p>
                <p className="mt-1 font-sans text-xs opacity-75">{pdfError}</p>
                <button
                  type="button"
                  onClick={handleRetryPdfLoad}
                  className={`mt-4 px-4 py-1.5 font-sans text-[11px] font-medium tracking-[0.12em] uppercase ${applePillBtnClass}`}
                >
                  Retry
                </button>
              </div>
            ) : !isMounted || totalPages <= 0 ? (
              <div style={{ width: activePageW, height: activePageH }} />
            ) : (
              <PdfPagesContext.Provider value={pdfPageUrls}>
                <HTMLFlipBook
                  key={`pdf-flipbook-${totalPages}-${isSinglePageReadMode ? 'single' : 'double'}`}
                  ref={bookRef}
                  width={activePageW}
                  height={activePageH}
                  size="stretch"
                  minWidth={isSinglePageReadMode ? 220 : 120}
                  maxWidth={600}
                  minHeight={185}
                  maxHeight={850}
                  maxShadowOpacity={0.22}
                  showCover={!isSinglePageReadMode}
                  usePortrait={isSinglePageReadMode}
                  flippingTime={800}
                  mobileScrollSupport={true}
                  drawShadow={true}
                  autoSize={true}
                  clickEventForward={true}
                  useMouseEvents={true}
                  swipeDistance={30}
                  showPageCorners={true}
                  disableFlipByClick={false}
                  renderOnlyPageLengthChange={true}
                  startPage={isSinglePageReadMode ? singleReadStartPage : 0}
                  startZIndex={0}
                  style={FLIPBOOK_EMPTY_STYLE}
                  className="magazine-flipbook mx-auto transition-transform duration-700 ease-out"
                  onFlip={handleFlip}
                >
                  {flipbookPages}
                </HTMLFlipBook>
              </PdfPagesContext.Provider>
            )}
          </div>
        </motion.div>
      </main>

      {/* Behind-Layer (z-[5]) Two-Whole-Screen Scrollable Track (Hidden in Single-Page Read Button Mode so view mode has no scrolling):
          - Mobile Screen 1: Magazine above, Synapse heading + paragraphs below at 57vh.
          - Mobile Screen 2: Paragraph scrolls to top and locks; Synapse heading translates beside top-left logo; Magazine locks below paragraph.
          - PC View: Left-aligned Synapse beside top-left logo with hairline rule under both logo & Synapse and passage below at same width. */}
      <AnimatePresence>
        {!isIntroLoading && !isSinglePageReadMode && !pdfError && (
          <motion.div
            key="synapse-scrollable-article"
            data-testid="two-screen-scroll-track"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10, transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } }}
            transition={{ duration: 0.6, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-[14] w-full min-h-[245vh] lg:min-h-[275vh] pointer-events-none flex flex-col justify-between"
          >
            <div className="px-4 sm:px-6 flex-1 flex flex-col">
              <div className="mx-auto lg:mx-0 w-full max-w-[440px] lg:max-w-[320px] xl:max-w-[370px] flex-1 pt-[52vh] lg:pt-5 flex flex-col justify-between text-left">
                <article
                  data-testid="synapse-editorial-block"
                  aria-label="Synapse Magazine Overview"
                  style={{
                    opacity: Math.max(0, 1 - effectiveFooterProgress * 1.35),
                    transform: `translate3d(0, ${-Math.round(effectiveFooterProgress * 36)}px, 0)`,
                  }}
                  className={`sticky top-3.5 sm:top-5 transition-[color,opacity,transform] duration-200 ease-out ${
                    lightingMode === 'nocturne' ? 'text-stone-100' : 'text-stone-900'
                  }`}
                >
                {/* Wikipedia-Style Serif Title + Bottom Hairline Rule */}
                <div
                  data-testid="synapse-heading-bar"
                  style={{
                    marginLeft: `${headingLogoOffsetPx}px`,
                    minHeight: `${headingMinHeightPx}px`,
                  }}
                  className={`flex items-end justify-between pb-1.5 mb-2.5 border-b transition-[margin-left,min-height,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    lightingMode === 'nocturne' ? 'border-white/85' : 'border-stone-300'
                  }`}
                >
                  <h1
                    className={`font-serif text-2xl sm:text-[28px] font-normal tracking-tight leading-none ${
                      lightingMode === 'nocturne' ? 'text-white' : 'text-[#101418]'
                    }`}
                  >
                    Synapse
                  </h1>
                </div>

                {/* Encyclopedic Editorial Overview */}
                <p
                  className={`text-[11.5px] sm:text-[12.5px] font-sans leading-[1.55] text-justify mb-2 ${
                    lightingMode === 'nocturne' ? 'text-white/90' : 'text-[#202122]'
                  }`}
                >
                  <strong
                    className={`font-semibold ${
                      lightingMode === 'nocturne' ? 'text-white' : 'text-black'
                    }`}
                  >
                    Synapse
                  </strong>{' '}
                  <span
                    className={lightingMode === 'nocturne' ? 'text-white/65' : 'text-stone-500'}
                  >
                    (/ˈsɪnæps/)
                  </span>{' '}
                  is the annual technical and literary periodical of the Department of Electronics
                  and Communication Engineering at Kalyani Government Engineering College, curating
                  student research in VLSI, signal processing, embedded systems, and creative
                  writing.
                </p>

                <p
                  className={`text-[11.5px] sm:text-[12.5px] font-sans leading-[1.55] text-justify ${
                    lightingMode === 'nocturne' ? 'text-white/90' : 'text-[#202122]'
                  }`}
                >
                  Designed as an archival reading room in miniature, each edition pairs
                  student-authored hardware studies and circuit design notes with essays, visual
                  plates, and reflections from across the department.
                </p>

                {isOnScreen1 && (
                  <button
                    type="button"
                    onClick={handleScrollToSpread}
                    className={`pointer-events-auto mt-3 px-3.5 py-1.5 font-sans text-[10px] font-medium tracking-[0.14em] uppercase ${applePillBtnClass}`}
                  >
                    <span>Scroll to open</span>
                    <span aria-hidden="true">↓</span>
                  </button>
                )}
              </article>

              {/* 2nd Screen Locked Magazine Stage Spacer (gives PC extra dwell room before footer rises) */}
              <div
                data-testid="magazine-reading-stage-slot"
                aria-hidden="true"
                className="w-full flex-1 min-h-[76vh] lg:min-h-[96vh]"
              />
              </div>
            </div>

            {/* Proper Full-Bleed Apple-Style Gradient Footer (holds on PC until spread opens properly) */}
            <AnimatePresence>
              {canRevealFooter && (
                <motion.footer
                  key="synapse-footer"
                  data-testid="synapse-footer"
                  initial={{ opacity: 0, y: 32 }}
                  animate={{
                    opacity: Math.max(0.06, Math.min(1, 0.16 + effectiveFooterProgress * 0.9)),
                    y: Math.round((1 - effectiveFooterProgress) * 20),
                  }}
                  exit={{ opacity: 0, y: 24, transition: { duration: 0.25 } }}
                  transition={{ duration: 0.48, ease: [0.22, 1, 0.36, 1] }}
                  className={`pointer-events-auto relative w-full pt-24 sm:pt-32 pb-24 sm:pb-28 ${
                    lightingMode === 'nocturne' ? 'text-[#a1a1a6]' : 'text-[#6e6e73]'
                  }`}
                >
                  {/* Seamless Apple-style starting fade mask (dissolves blur + aurora mesh from 0% with zero top edge seam) */}
                  <div
                    aria-hidden="true"
                    style={{
                      maskImage:
                        'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 14%, black 32%, black 100%)',
                      WebkitMaskImage:
                        'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 14%, black 32%, black 100%)',
                      backgroundImage:
                        lightingMode === 'nocturne'
                          ? [
                              'radial-gradient(ellipse 72% 52% at 20% 42%, rgba(56, 189, 248, 0.15), transparent 72%)',
                              'radial-gradient(ellipse 68% 54% at 82% 36%, rgba(129, 140, 248, 0.15), transparent 72%)',
                              'radial-gradient(ellipse 55% 45% at 50% 90%, rgba(251, 191, 36, 0.06), transparent 74%)',
                              'linear-gradient(180deg, rgba(6, 10, 18, 0.25) 0%, rgba(7, 10, 18, 0.78) 28%, rgba(5, 7, 14, 0.96) 58%, #04060c 100%)',
                            ].join(', ')
                          : [
                              'radial-gradient(ellipse 72% 52% at 20% 42%, rgba(59, 130, 246, 0.09), transparent 72%)',
                              'radial-gradient(ellipse 68% 54% at 82% 36%, rgba(217, 119, 6, 0.07), transparent 72%)',
                              'linear-gradient(180deg, rgba(250, 248, 243, 0.25) 0%, rgba(245, 245, 247, 0.85) 28%, rgba(242, 242, 247, 0.97) 58%, #efeff4 100%)',
                            ].join(', '),
                    }}
                    className="pointer-events-none absolute inset-0 backdrop-blur-xl"
                  />

                  {/* Soft Apple-style symmetric top gradient hairline */}
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none relative z-10 mx-auto max-w-6xl h-px ${
                      lightingMode === 'nocturne'
                        ? 'bg-gradient-to-r from-transparent via-white/15 to-transparent'
                        : 'bg-gradient-to-r from-transparent via-black/12 to-transparent'
                    }`}
                  />

                  <div className="relative z-10 mx-auto w-full max-w-6xl px-6 sm:px-10 pt-10 sm:pt-12">
                    {/* Brand Editorial Header */}
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-8 sm:pb-10">
                      <div className="max-w-xl">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <span
                            className={`font-serif text-3xl sm:text-4xl font-normal tracking-tight ${
                              lightingMode === 'nocturne' ? 'text-[#f5f5f7]' : 'text-[#1d1d1f]'
                            }`}
                          >
                            Synapse
                          </span>
                          <span className="font-num text-[11px] font-medium tracking-[0.16em] uppercase opacity-75">
                            Edition 2026
                          </span>
                        </div>
                        <p className="mt-2 font-sans text-xs sm:text-[13px] leading-relaxed">
                          Annual technical and literary periodical of the Department of Electronics
                          and Communication Engineering, Kalyani Government Engineering College.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={handleReturnHome}
                        className={`self-start sm:self-auto px-4 py-1.5 font-sans text-[11px] font-medium tracking-[0.12em] uppercase ${applePillBtnClass}`}
                      >
                        <span>Back to Top</span>
                        <span aria-hidden="true">↑</span>
                      </button>
                    </div>

                    {/* Structured 4-Column Apple-Style Directory */}
                    <div
                      className={`grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-8 py-8 border-y font-sans text-xs ${
                        lightingMode === 'nocturne' ? 'border-white/10' : 'border-black/10'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <h2
                          className={`text-[11px] font-semibold tracking-wide ${
                            lightingMode === 'nocturne' ? 'text-[#f5f5f7]' : 'text-[#1d1d1f]'
                          }`}
                        >
                          Edition
                        </h2>
                        <ul className="space-y-2">
                          <li>
                            <button
                              type="button"
                              onClick={handleReturnHome}
                              className="hover:underline underline-offset-4 cursor-pointer text-left"
                            >
                              Front Cover (3D)
                            </button>
                          </li>
                          <li>
                            <button
                              type="button"
                              onClick={handleScrollToSpread}
                              className="hover:underline underline-offset-4 cursor-pointer text-left"
                            >
                              Two-Page Spread
                            </button>
                          </li>
                          <li>
                            <button
                              type="button"
                              onClick={handleStartReading}
                              className="hover:underline underline-offset-4 cursor-pointer text-left"
                            >
                              Single-Page Reader
                            </button>
                          </li>
                          <li>
                            <button
                              type="button"
                              onClick={handleDownloadPdf}
                              className="hover:underline underline-offset-4 cursor-pointer text-left"
                            >
                              Download PDF (
                              <span className="font-num">{activeTotalPages}</span> pp)
                            </button>
                          </li>
                        </ul>
                      </div>

                      <div className="space-y-2.5">
                        <h2
                          className={`text-[11px] font-semibold tracking-wide ${
                            lightingMode === 'nocturne' ? 'text-[#f5f5f7]' : 'text-[#1d1d1f]'
                          }`}
                        >
                          Discipline Focus
                        </h2>
                        <ul className="space-y-2 opacity-85">
                          <li>VLSI &amp; Microelectronics</li>
                          <li>Signal Processing</li>
                          <li>Embedded Systems</li>
                          <li>Essays &amp; Visual Plates</li>
                        </ul>
                      </div>

                      <div className="space-y-2.5">
                        <h2
                          className={`text-[11px] font-semibold tracking-wide ${
                            lightingMode === 'nocturne' ? 'text-[#f5f5f7]' : 'text-[#1d1d1f]'
                          }`}
                        >
                          Department
                        </h2>
                        <ul className="space-y-2 opacity-85">
                          <li>Dept. of ECE</li>
                          <li>Kalyani Govt. Engg. College</li>
                          <li>Kalyani, Nadia</li>
                          <li>
                            West Bengal —{' '}
                            <span className="font-num">741235</span>
                          </li>
                        </ul>
                      </div>

                      <div className="space-y-2.5">
                        <h2
                          className={`text-[11px] font-semibold tracking-wide ${
                            lightingMode === 'nocturne' ? 'text-[#f5f5f7]' : 'text-[#1d1d1f]'
                          }`}
                        >
                          Appearance
                        </h2>
                        <ul className="space-y-2">
                          <li>
                            <button
                              type="button"
                              onClick={handleToggleTheme}
                              className="hover:underline underline-offset-4 cursor-pointer text-left"
                            >
                              {lightingMode === 'nocturne'
                                ? 'Switch to Gallery Light'
                                : 'Switch to Nocturne Dark'}
                            </button>
                          </li>
                          <li className="opacity-85">
                            Mode: {lightingMode === 'nocturne' ? 'Nocturne' : 'Gallery'}
                          </li>
                          <li className="opacity-85">
                            Rendered:{' '}
                            <span className="font-num">
                              {renderedCount}/{activeTotalPages}
                            </span>{' '}
                            pages
                          </li>
                        </ul>
                      </div>
                    </div>

                    {/* Bottom Provenance Strip */}
                    <div className="pt-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between font-sans text-[11px] opacity-80">
                      <p>
                        Copyright © <span className="font-num">2026</span> Synapse ·
                        Dept. of ECE, KGEC. Archival digital edition.
                      </p>
                      <p>
                        Interactive Flipbook · Edition{' '}
                        <span className="font-num">2026</span>
                      </p>
                    </div>
                  </div>
                </motion.footer>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ===================================================================== */}
      {/* FLOATING BOTTOM SIMPLE APPLE-STYLE GLASS CONTROL DOCK                 */}
      {/* Default & Scroll 2-Page Spread: 2 monochrome buttons (Read + Download)*/}
      {/* Read Button Single-Page Mode: Prev + Page Counter + Next + Close + DL */}
      {/* ===================================================================== */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: isIntroLoading ? 0 : 1, y: isIntroLoading ? 16 : 0 }}
        transition={{ duration: 0.55, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
        className="fixed bottom-4 sm:bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center justify-center"
        role="region"
        aria-label="Magazine controls"
      >
        <motion.div
          layout
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          className={`relative overflow-hidden flex items-center gap-1.5 px-1.5 py-1.5 rounded-full backdrop-blur-2xl backdrop-saturate-150 transition-colors duration-300 ${
            lightingMode === 'nocturne'
              ? 'bg-[#16181e]/72 border border-white/[0.12] shadow-[0_10px_30px_rgba(0,0,0,0.45)]'
              : 'bg-white/75 border border-black/[0.08] shadow-[0_8px_24px_rgba(15,23,42,0.10)]'
          }`}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {!isSinglePageReadMode ? (
              /* DEFAULT & SCROLL 2-PAGE SPREAD STATE: SIMPLE APPLE READ + DOWNLOAD */
              <motion.button
                key="btn-read"
                layout
                type="button"
                data-testid="btn-read"
                onClick={handleStartReading}
                aria-label="Read Magazine"
                title="Read Magazine (One Page View)"
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.94 }}
                transition={{ type: 'spring', stiffness: 450, damping: 28 }}
                className={`${appleIconBtnClass} group`}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="w-4 h-4 transition-transform duration-200 group-hover:scale-105"
                >
                  <path
                    d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </motion.button>
            ) : (
              /* ONE-PAGE READER STATE: PREV + PAGE COUNTER + NEXT + CLOSE */
              <motion.div
                key="reading-controls-group"
                layout
                initial={{ opacity: 0, scale: 0.88 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.88 }}
                transition={{ type: 'spring', stiffness: 430, damping: 30 }}
                className="relative z-10 flex items-center gap-1.5"
              >
                <motion.button
                  type="button"
                  data-testid="btn-prev"
                  onClick={handlePrevPage}
                  disabled={currentPageIndex <= 0}
                  aria-label="Previous Page"
                  title="Previous Page"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.94 }}
                  className={`${appleIconBtnClass} disabled:opacity-30 disabled:pointer-events-none group`}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="w-4 h-4 transition-transform duration-200 group-hover:-translate-x-0.5"
                  >
                    <path
                      d="M15 18l-6-6 6-6"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </motion.button>

                <span
                  aria-live="polite"
                  data-testid="reader-page-indicator"
                  className={`px-2 font-num text-[11.5px] font-medium tracking-[0.06em] ${
                    lightingMode === 'nocturne' ? 'text-[#f5f5f7]/85' : 'text-[#1d1d1f]/80'
                  }`}
                >
                  {String(currentPageIndex + 1).padStart(2, '0')}/
                  {String(activeTotalPages).padStart(2, '0')}
                </span>

                <motion.button
                  type="button"
                  data-testid="btn-next"
                  onClick={handleNextPage}
                  disabled={currentPageIndex >= activeTotalPages - 1}
                  aria-label="Next Page"
                  title="Next Page"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.94 }}
                  className={`${appleIconBtnClass} disabled:opacity-30 disabled:pointer-events-none group`}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
                  >
                    <path
                      d="M9 18l6-6-6-6"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </motion.button>

                <motion.button
                  type="button"
                  data-testid="btn-close"
                  onClick={handleReturnHome}
                  aria-label="Close Magazine"
                  title="Close Magazine"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.94 }}
                  className={`${appleIconBtnClass} group`}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="w-4 h-4 transition-transform duration-200 group-hover:rotate-90"
                  >
                    <path
                      d="M6 6l12 12M18 6L6 18"
                      stroke="currentColor"
                      strokeWidth="1.65"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* DOWNLOAD PDF BUTTON (MATCHING APPLE MONOCHROME CIRCLE + 3-2-1 RING) */}
          <motion.button
            layout
            type="button"
            data-testid="btn-download"
            data-download-state={downloadState}
            data-download-countdown={downloadState === 'downloading' ? downloadCountdown : undefined}
            onClick={handleDownloadPdf}
            aria-label="Download Magazine PDF"
            title="Download Magazine PDF"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.94 }}
            className={appleIconBtnClass}
          >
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
                  strokeWidth="1.5"
                  className="opacity-20"
                />
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={downloadState === 'done' ? 0 : strokeDashoffset}
                  className="transition-all duration-75"
                />
              </svg>
            )}

            <AnimatePresence mode="wait" initial={false}>
              {downloadState === 'downloading' ? (
                <motion.svg
                  key={`countdown-${downloadCountdown}`}
                  viewBox="0 0 24 24"
                  fill="none"
                  initial={{ scale: 0.65, opacity: 0, y: 2 }}
                  animate={{ scale: 1, opacity: 1, y: 0 }}
                  exit={{ scale: 0.65, opacity: 0, y: -2 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 28 }}
                  className="w-4 h-4"
                >
                  <text
                    x="12"
                    y="16.2"
                    textAnchor="middle"
                    fill="currentColor"
                    fontSize="12"
                    fontWeight="600"
                    fontFamily="var(--font-num), system-ui, sans-serif"
                  >
                    {downloadCountdown}
                  </text>
                </motion.svg>
              ) : downloadState === 'done' ? (
                <motion.svg
                  key="icon-done"
                  viewBox="0 0 24 24"
                  fill="none"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 26 }}
                  className="w-4 h-4"
                >
                  <path
                    d="M5.5 12.8l4.2 4.2L18.5 7.5"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </motion.svg>
              ) : (
                <motion.svg
                  key="icon-download"
                  viewBox="0 0 24 24"
                  fill="none"
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.8, opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  className="w-4 h-4"
                >
                  <path
                    d="M12 4.5v10.5m0 0l-3.5-3.5M12 15l3.5-3.5M5 17.5v1A1.5 1.5 0 006.5 20h11a1.5 1.5 0 001.5-1.5v-1"
                    stroke="currentColor"
                    strokeWidth="1.6"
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
