'use client';

import React from 'react';
import { getPageSide, TOTAL_PAGES } from '@/lib/magazine-logic';

export interface PageProps {
  children: React.ReactNode;
  pageNumber: number;
  totalPages?: number;
  isCover?: boolean;
  className?: string;
}

/**
 * Realistic magazine page component wrapped with React.forwardRef as required by react-pageflip.
 * Styled like tactile archival paper or hardcover linen with subtle spine shading and tabular page numbers.
 */
export const Page = React.forwardRef<HTMLDivElement, PageProps>(
  ({ children, pageNumber, totalPages = TOTAL_PAGES, isCover = false, className = '' }, ref) => {
    const side = getPageSide(pageNumber, totalPages);
    const isLeft = side === 'left' || side === 'cover-back';
    const isRight = side === 'right' || side === 'cover-front';

    return (
      <div
        ref={ref}
        data-density={isCover ? 'hard' : 'soft'}
        data-page-number={pageNumber}
        className={`relative w-full h-full select-none overflow-hidden box-border transition-shadow duration-700 ease-out shadow-[0_24px_55px_rgba(0,0,0,0.75)] group-hover/magazine:shadow-[0_28px_72px_rgba(0,0,0,0.85),0_0_54px_rgba(235,205,155,0.22),0_0_18px_rgba(212,175,55,0.16)] ${
          isCover
            ? 'bg-[#1C1917] text-[#FBF9F5] border border-[#38322E] group-hover/magazine:border-amber-200/35'
            : 'bg-[#FBF9F5] text-[#1C1917] border border-[#E5DEC9] group-hover/magazine:border-amber-100'
        } ${className}`}
      >
        {/* Subtle Paper Grain / Linen Texture & Spine Crease Shading */}
        {!isCover && (
          <>
            {/* Inner Spine Shading */}
            {isLeft && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-12 z-20 bg-gradient-to-l from-stone-900/18 via-stone-900/5 to-transparent"
              />
            )}
            {isRight && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-12 z-20 bg-gradient-to-r from-stone-900/18 via-stone-900/5 to-transparent"
              />
            )}
            {/* Subtle Outer Page Edge Highlight */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 ring-1 ring-inset ring-stone-900/8 transition-all duration-700 group-hover/magazine:ring-amber-500/20"
            />
          </>
        )}

        {/* Hardcover Linen Binding & Spine Crease */}
        {isCover && (
          <>
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 w-5 z-20 ${
                pageNumber === 1
                  ? 'left-0 bg-gradient-to-r from-black/65 via-amber-900/15 to-transparent border-r border-white/10'
                  : 'right-0 bg-gradient-to-l from-black/65 via-amber-900/15 to-transparent border-l border-white/10'
              }`}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 ring-1 ring-inset ring-amber-200/15 transition-all duration-700 group-hover/magazine:ring-amber-300/35"
            />
          </>
        )}

        {/* Main Full-Bleed Page Image Container */}
        <div className="relative z-10 w-full h-full">
          {children}
        </div>
      </div>
    );
  }
);

Page.displayName = 'Page';

export default Page;
