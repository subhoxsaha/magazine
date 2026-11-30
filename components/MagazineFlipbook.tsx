'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import HTMLFlipBook from 'react-pageflip';
import { motion, AnimatePresence } from 'motion/react';
import Page from '@/components/Page';
import StudioScene3D from '@/components/StudioScene3D';
import {
  MAGAZINE_PAGE_IMAGES,
  TOC_ENTRIES,
  TOTAL_PAGES,
  calculatePreloadProgress,
  clampPageIndex,
  formatPageIndicator,
} from '@/lib/magazine-logic';
import {
  ChevronLeft,
  ChevronRight,
  Sun,
} from 'lucide-react';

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

export default function MagazineFlipbook() {
  const bookRef = useRef<FlipBookHandle | null>(null);
  const isMounted = useSyncExternalStore(
    emptySubscribe,
    getClientMountedSnapshot,
    getServerMountedSnapshot
  );
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [lightingMode, setLightingMode] = useState<'warm' | 'gallery' | 'nocturne'>('warm');

  // Track which of the 6 hardcoded magazine page images have finished decoding & rendering
  const renderedPagesRef = useRef<Set<number>>(new Set());
  const [renderedCount, setRenderedCount] = useState(0);
  const [loadProgress, setLoadProgress] = useState(0);
  const [isIntroLoading, setIsIntroLoading] = useState(true);

  const markPageRendered = useCallback((pageIndex: number) => {
    if (!renderedPagesRef.current.has(pageIndex)) {
      renderedPagesRef.current.add(pageIndex);
      setRenderedCount(renderedPagesRef.current.size);
    }
  }, []);

  // Preload and decode all 6 hardcoded local magazine image files from /public/images
  useEffect(() => {
    let cancelled = false;

    MAGAZINE_PAGE_IMAGES.forEach((asset) => {
      const img = new window.Image();
      img.decoding = 'async';
      img.src = asset.src;

      const onDone = () => {
        if (!cancelled) {
          markPageRendered(asset.pageIndex);
        }
      };

      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(onDone)
          .catch(() => {
            // Fallback if decode resolves via standard onload
            onDone();
          });
      } else {
        img.onload = onDone;
        img.onerror = onDone;
      }
    });

    // Safety fallback so the preloader never hangs if an image event is throttled in background tabs
    const fallbackTimer = window.setTimeout(() => {
      if (!cancelled) {
        MAGAZINE_PAGE_IMAGES.forEach((asset) => markPageRendered(asset.pageIndex));
      }
    }, 3200);

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
    };
  }, [markPageRendered]);

  // Smoothly animate loadProgress toward real image-render progress; only reach 100 after all 6 images render
  useEffect(() => {
    const isAutostart =
      typeof window !== 'undefined' && window.location.search.includes('autostart=1');

    const targetProgress = calculatePreloadProgress(renderedCount, TOTAL_PAGES);

    if (isAutostart && renderedCount >= TOTAL_PAGES) {
      const t = window.setTimeout(() => {
        setLoadProgress(100);
        setIsIntroLoading(false);
      }, 0);
      return () => window.clearTimeout(t);
    }

    let rafId = 0;
    const step = () => {
      setLoadProgress((prev) => {
        // Hold below 100 until all 6 page images are decoded & rendered
        const cap = renderedCount >= TOTAL_PAGES ? 100 : Math.min(96, Math.max(targetProgress, prev));
        if (prev < cap) {
          const delta = Math.max(1, Math.ceil((cap - prev) * 0.18));
          return Math.min(cap, prev + delta);
        }
        return prev;
      });
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [renderedCount]);

  // Once loadProgress reaches 100 (after all 6 images are rendered), smoothly dismiss the 3D preloader
  useEffect(() => {
    if (loadProgress >= 100 && renderedCount >= TOTAL_PAGES) {
      const isAutostart =
        typeof window !== 'undefined' && window.location.search.includes('autostart=1');
      const delay = isAutostart ? 40 : 280;
      const timer = window.setTimeout(() => {
        setIsIntroLoading(false);
      }, delay);
      return () => window.clearTimeout(timer);
    }
  }, [loadProgress, renderedCount]);

  const handleFlip = useCallback((e: FlipEvent) => {
    if (typeof e?.data === 'number') {
      setCurrentPageIndex(clampPageIndex(e.data, TOTAL_PAGES));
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

  const handlePrevPage = useCallback(() => {
    const flipInstance = bookRef.current?.pageFlip?.();
    if (flipInstance && typeof flipInstance.flipPrev === 'function') {
      flipInstance.flipPrev();
    } else {
      setCurrentPageIndex((prev) => clampPageIndex(prev - 1, TOTAL_PAGES));
    }
  }, []);

  const handleNextPage = useCallback(() => {
    const flipInstance = bookRef.current?.pageFlip?.();
    if (flipInstance && typeof flipInstance.flipNext === 'function') {
      flipInstance.flipNext();
    } else {
      setCurrentPageIndex((prev) => clampPageIndex(prev + 1, TOTAL_PAGES));
    }
  }, []);

  // Keyboard navigation support (Left and Right arrow keys, plus H for dock collapse)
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
        handleNextPage();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevPage();
      } else if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNextPage, handlePrevPage]);

  const cycleLighting = useCallback(() => {
    setLightingMode((prev) =>
      prev === 'warm' ? 'gallery' : prev === 'gallery' ? 'nocturne' : 'warm'
    );
  }, []);

  return (
    <div
      data-state={isIntroLoading ? 'loading' : `page-${currentPageIndex + 1}`}
      data-rendered-pages={renderedCount}
      className="relative w-screen h-screen overflow-hidden flex flex-col justify-between select-none"
    >
      {/* Full-Bleed Three.js 3D ECE Electromagnetic Wave Propagation & Current Conduction Scene */}
      <StudioScene3D
        currentPageIndex={currentPageIndex}
        lightingMode={lightingMode}
        isIntroLoading={isIntroLoading}
      />

      {/* Minimalist 3D Studio Preloader Overlay (Reaches 100% only after all 6 magazine page images are rendered) */}
      <AnimatePresence>
        {isIntroLoading && (
          <motion.div
            key="studio-loader"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, filter: 'blur(8px)' }}
            transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-40 pointer-events-none flex flex-col items-center justify-end pb-20 bg-gradient-to-t from-black/75 via-black/20 to-transparent"
          >
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col items-center gap-3"
            >
              <span
                className="text-2xl sm:text-3xl font-serif tracking-[0.38em] text-[#FBF9F5] uppercase"
                style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
              >
                MONOLITH
              </span>
              <div className="w-48 h-[1.5px] bg-white/15 overflow-hidden">
                <motion.div
                  className="h-full bg-gradient-to-r from-cyan-400 via-amber-400 to-amber-300"
                  style={{ width: `${loadProgress}%` }}
                />
              </div>
              <span
                data-testid="preloader-percentage"
                className="text-[10px] font-mono tabular-nums tracking-[0.28em] text-stone-300"
              >
                {String(loadProgress).padStart(3, '0')}%
              </span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Compact Black Glassmorphism Navbar (CSS selector 3: div:nth-of-type(2) > header:nth-of-type(1)) */}
      <motion.header
        initial={{ opacity: 0, y: -18 }}
        animate={{ opacity: isIntroLoading ? 0 : 1, y: isIntroLoading ? -18 : 0 }}
        transition={{ duration: 0.7, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-20 mx-auto mt-2 sm:mt-2.5 flex items-center justify-between gap-2 sm:gap-6 px-3.5 sm:px-4 py-1.5 w-[min(920px,94vw)] rounded-full bg-black/45 backdrop-blur-md border border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.45)]"
      >
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            jumpToPage(0);
          }}
          className="text-xs sm:text-sm font-serif font-semibold tracking-[0.22em] text-[#FBF9F5] whitespace-nowrap shrink-0 pl-1"
          style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
        >
          MONOLITH
        </a>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav
          aria-label="Magazine sections"
          className="flex items-center gap-2.5 sm:gap-5 text-[10px] sm:text-[11px] font-medium tracking-wider uppercase text-stone-300/80 overflow-x-auto"
          style={{ fontFamily: 'var(--font-jakarta), sans-serif' }}
        >
          <button
            type="button"
            onClick={() => jumpToPage(0)}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer py-0.5 ${
              currentPageIndex === 0 ? 'text-white border-b border-amber-400' : ''
            }`}
          >
            Cover
          </button>
          <button
            type="button"
            onClick={() => jumpToPage(1)}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer py-0.5 ${
              currentPageIndex === 1 ? 'text-white border-b border-amber-400' : ''
            }`}
          >
            Index
          </button>
          <button
            type="button"
            onClick={() => jumpToPage(2)}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer py-0.5 ${
              currentPageIndex === 2 || currentPageIndex === 3
                ? 'text-white border-b border-amber-400'
                : ''
            }`}
          >
            Essay
          </button>
          <button
            type="button"
            onClick={() => jumpToPage(4)}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer py-0.5 ${
              currentPageIndex === 4 ? 'text-white border-b border-amber-400' : ''
            }`}
          >
            Plate
          </button>
          <button
            type="button"
            onClick={() => jumpToPage(5)}
            className={`hidden sm:inline-block hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer py-0.5 ${
              currentPageIndex === 5 ? 'text-white border-b border-amber-400' : ''
            }`}
          >
            Colophon
          </button>
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={cycleLighting}
            aria-label={`Studio lighting mode: ${lightingMode}`}
            className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 text-[10px] sm:text-[11px] font-medium text-stone-100 bg-white/10 hover:bg-white/15 backdrop-blur-sm border border-white/15 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sun className="w-3 h-3 text-amber-400" />
            <span className="hidden sm:inline">
              {lightingMode === 'warm' ? 'Warm Key' : lightingMode === 'gallery' ? 'Daylight' : 'Nocturne'}
            </span>
          </button>
        </div>
      </motion.header>

      {/* Center Interactive Magazine Flipbook Stage (CSS selector 2: div:nth-of-type(2) > main:nth-of-type(1)) */}
      <main
        className="relative z-10 flex-1 w-full flex items-center justify-center px-3 sm:px-8 pt-1 pb-14 bg-black/10 overflow-hidden"
        style={{ perspective: '1600px' }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.68, rotateY: -22, rotateX: 8, rotateZ: -2, y: 24 }}
          animate={{
            opacity: isIntroLoading ? 0 : 1,
            // Smaller in unread state (Front Cover / Back Cover), expands smoothly to full reading scale on inner spreads
            scale: isIntroLoading
              ? 0.68
              : currentPageIndex === 0 || currentPageIndex === TOTAL_PAGES - 1
              ? 0.78
              : 1,
            rotateY: isIntroLoading ? -22 : 0,
            rotateX: isIntroLoading ? 8 : 0,
            rotateZ: isIntroLoading ? -2 : 0,
            y: isIntroLoading ? 24 : 0,
          }}
          transition={{ duration: 0.95, ease: [0.16, 1, 0.3, 1] }}
          style={{ transformStyle: 'preserve-3d' }}
          className="group/magazine w-full max-w-[960px] h-full max-h-[580px] sm:max-h-[650px] flex items-center justify-center cursor-grab active:cursor-grabbing"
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
              <div className="w-[340px] sm:w-[440px] h-[480px] sm:h-[600px] flex items-center justify-center" />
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
                {MAGAZINE_PAGE_IMAGES.map((pageAsset) => (
                  <Page
                    key={pageAsset.pageNumber}
                    pageNumber={pageAsset.pageNumber}
                    isCover={pageAsset.isCover}
                  >
                    <div className="relative w-full h-full overflow-hidden bg-stone-950">
                      {/* Hardcoded Full-Page Magazine Image Plate */}
                      <Image
                        src={pageAsset.src}
                        alt={pageAsset.alt}
                        fill
                        priority
                        loading="eager"
                        sizes="(max-width: 768px) 92vw, 480px"
                        referrerPolicy="no-referrer"
                        onLoad={() => markPageRendered(pageAsset.pageIndex)}
                        onError={() => markPageRendered(pageAsset.pageIndex)}
                        className="object-cover object-center w-full h-full select-none pointer-events-none will-change-transform transition-transform duration-700"
                      />

                      {/* Subtle physical print sheen & vignette for smooth realism */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/18 via-transparent to-white/8"
                      />

                      {/* Transparent Clickable TOC Chapter Hotspots on Page 2 (preserves pure image look) */}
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
                                jumpToPage(item.pageIndex);
                              }}
                              className="w-full flex-1 rounded transition-colors bg-transparent hover:bg-amber-900/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-700/50 cursor-pointer"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </Page>
                ))}
              </HTMLFlipBook>
            )}
          </div>
        </motion.div>
      </main>

      {/* Floating Bottom Control Bar (CSS selector 1: div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1)) */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: isIntroLoading ? 0 : 1, y: isIntroLoading ? 20 : 0 }}
        transition={{ duration: 0.7, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
        className="fixed bottom-3.5 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center w-auto"
        role="region"
        aria-label="Magazine page navigation controls"
      >
        {!dockCollapsed && (
          <div className="flex items-center gap-2.5 px-2.5 py-1.5 bg-black/50 backdrop-blur-md border border-white/10 rounded-full shadow-[0_12px_36px_rgba(0,0,0,0.6)]">
            {/* Compact Glassmorphism Previous Button */}
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={currentPageIndex <= 0}
              aria-label="Previous Page"
              className="flex items-center gap-1 px-3 py-1 text-xs font-medium text-white bg-white/10 hover:bg-white/20 backdrop-blur-md disabled:opacity-35 disabled:pointer-events-none border border-white/15 rounded-full transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="w-3.5 h-3.5 text-amber-400" />
              <span>Prev</span>
            </button>

            {/* Current Page Indicator (e.g., "Page 2 of 6") synced via onFlip */}
            <div
              data-testid="page-indicator"
              aria-live="polite"
              className="px-2 text-xs font-mono tabular-nums font-medium text-stone-200/90 whitespace-nowrap shrink-0"
            >
              {formatPageIndicator(currentPageIndex, TOTAL_PAGES)}
            </div>

            {/* Compact Glassmorphism Next Button */}
            <button
              type="button"
              onClick={handleNextPage}
              disabled={currentPageIndex >= TOTAL_PAGES - 1}
              aria-label="Next Page"
              className="flex items-center gap-1 px-3 py-1 text-xs font-medium text-white bg-white/10 hover:bg-white/20 backdrop-blur-md disabled:opacity-35 disabled:pointer-events-none border border-white/15 rounded-full transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5 text-amber-400" />
            </button>
          </div>
        )}
      </motion.div>
    </div>
  );
}
