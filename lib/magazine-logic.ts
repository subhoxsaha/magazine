export interface TocEntry {
  id: string;
  number: string;
  title: string;
  subtitle: string;
  author: string;
  pageNumber: number; // 1-based page number
  pageIndex: number;  // 0-based page index for react-pageflip
  category: string;
}

export interface MagazinePageAsset {
  pageNumber: number;
  pageIndex: number;
  src: string;
  alt: string;
  title: string;
  isCover: boolean;
}

export interface CropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const TOTAL_PAGES = 6;

/**
 * Hardcoded single PDF file in /public folder containing the complete magazine.
 */
export const HARDCODED_MAGAZINE_PDF_SRC = '/magazine.pdf';
export const HARDCODED_MAGAZINE_PDF_FILENAME = 'magazine.pdf';
export const HARDCODED_PDF_WORKER_SRC = '/pdf.worker.min.mjs';

/**
 * Top-left brand logo variants from /public:
 * - Black logo (/kgec-logo-dark.svg) for Light theme
 * - Light/white logo (/kgec-logo-light.svg) for Dark theme
 */
export const LOGO_LIGHT_THEME_SRC = '/kgec-logo-dark.svg';
export const LOGO_DARK_THEME_SRC = '/kgec-logo-light.svg';

/**
 * Computes the number of priority PDF pages to render during the initial preloader animation
 * before opening the magazine (all pages for short PDFs, or the first 16 pages for large 80+ page issues
 * while remaining pages continue rendering in the background).
 */
export function getPreloadTargetCount(totalPages: number): number {
  if (totalPages <= 0) return 1;
  return Math.min(totalPages, 16);
}

/**
 * Direct reference to the user-provided ECE Circuit Tree, IC Chip, and Circuit Traces sheet.
 */
export const CIRCUIT_DESIGN_SHEET_SRC = '/assets/aistudio/IMG-20261201-WA0009_65e37103.jpg';

/**
 * Verified zero-bleed crop regions from the 1131x1599 circuit design sheet,
 * isolating the 3 artwork components while excluding handwritten annotations.
 */
export const CIRCUIT_SHEET_CROPS: {
  topRightIC: CropRect;
  centerTree: CropRect;
  bottomTraces: CropRect;
} = {
  topRightIC: { left: 735, top: 15, width: 385, height: 475 },
  centerTree: { left: 338, top: 495, width: 464, height: 640 },
  bottomTraces: { left: 38, top: 1282, width: 950, height: 310 },
};

/**
 * Page metadata for the 6 pages inside /public/magazine.pdf.
 */
export const MAGAZINE_PAGE_IMAGES: MagazinePageAsset[] = [
  {
    pageNumber: 1,
    pageIndex: 0,
    src: '/images/cover_architectural_monolith.jpg',
    alt: 'Page 1 — Front Cover: Monolith Brutalist Sanctuary architectural plate',
    title: 'Cover Plate: The Brutalist Sanctuary',
    isCover: true,
  },
  {
    pageNumber: 2,
    pageIndex: 1,
    src: '/images/toc_curatorial_index.jpg',
    alt: 'Page 2 — Curatorial Index and Table of Contents plate',
    title: 'Curatorial Index & Archive',
    isCover: false,
  },
  {
    pageNumber: 3,
    pageIndex: 2,
    src: '/images/editorial_spread_left.jpg',
    alt: 'Page 3 — Editorial Monograph Spread Left: The Architecture of Light Part I',
    title: 'The Architecture of Light: Part I',
    isCover: false,
  },
  {
    pageNumber: 4,
    pageIndex: 3,
    src: '/images/editorial_light_pavilion.jpg',
    alt: 'Page 4 — Editorial Monograph Spread Right: Travertine & Zenithal Aperture',
    title: 'The Architecture of Light: Part II',
    isCover: false,
  },
  {
    pageNumber: 5,
    pageIndex: 4,
    src: '/images/full_bleed_concrete_void.jpg',
    alt: 'Page 5 — Portfolio Plate IV: Cantilevered Ascent spiral concrete geometry',
    title: 'Plate IV: Cantilevered Ascent',
    isCover: false,
  },
  {
    pageNumber: 6,
    pageIndex: 5,
    src: '/images/back_cover_colophon.jpg',
    alt: 'Page 6 — Back Cover: Colophon & Foundation Press emblem plate',
    title: 'Colophon & Exhibition Provenance',
    isCover: true,
  },
];

export const TOC_ENTRIES: TocEntry[] = [
  {
    id: 'cover',
    number: '00',
    title: 'Cover Plate: The Brutalist Sanctuary',
    subtitle: 'Monolithic form and light in post-industrial concrete',
    author: 'Editorial Board',
    pageNumber: 1,
    pageIndex: 0,
    category: 'Frontispiece',
  },
  {
    id: 'toc',
    number: '01',
    title: 'Curatorial Index & Archive',
    subtitle: 'Catalogue of essays, plates, and spatial installations',
    author: 'Dr. Helena Vance',
    pageNumber: 2,
    pageIndex: 1,
    category: 'Index',
  },
  {
    id: 'spread-left',
    number: '02',
    title: 'The Architecture of Light: Part I',
    subtitle: 'A retrospective on dialogues between void and solid',
    author: 'Julian Thorne',
    pageNumber: 3,
    pageIndex: 2,
    category: 'Lead Essay',
  },
  {
    id: 'spread-right',
    number: '03',
    title: 'The Architecture of Light: Part II',
    subtitle: 'Travertine acoustics, tectonic mass, and solar apertures',
    author: 'Julian Thorne',
    pageNumber: 4,
    pageIndex: 3,
    category: 'Lead Essay',
  },
  {
    id: 'photo-feature',
    number: '04',
    title: 'Plate IV: Cantilevered Ascent',
    subtitle: 'Full-bleed photographic inquiry into spiral concrete geometry',
    author: 'Soren Lindqvist',
    pageNumber: 5,
    pageIndex: 4,
    category: 'Portfolio Plate',
  },
  {
    id: 'back-cover',
    number: '05',
    title: 'Colophon & Exhibition Provenance',
    subtitle: 'Archival notes, printing specifications, and edition registry',
    author: 'Foundation Press',
    pageNumber: 6,
    pageIndex: 5,
    category: 'Colophon',
  },
];

/**
 * Pure binary PDF parser that extracts all embedded /DCTDecode page streams from /public/magazine.pdf
 * so the browser renders the entire magazine from the single PDF file without external worker dependencies.
 */
export function extractPdfPageStreams(pdfBytes: Uint8Array): Uint8Array[] {
  const pages: Uint8Array[] = [];
  // Convert ASCII header bytes into a Latin-1 string for fast stream offset scanning
  let latin1 = '';
  const chunkSize = 32768;
  for (let i = 0; i < pdfBytes.length; i += chunkSize) {
    const sub = pdfBytes.subarray(i, Math.min(pdfBytes.length, i + chunkSize));
    latin1 += String.fromCharCode.apply(null, Array.from(sub));
  }

  const regex = /\/Filter\s*\/DCTDecode\s*\/Length\s+(\d+)\s*>>\s*stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(latin1)) !== null) {
    const streamByteLen = parseInt(match[1], 10);
    const streamStart = match.index + match[0].length;
    if (streamByteLen > 0 && streamStart + streamByteLen <= pdfBytes.length) {
      pages.push(pdfBytes.subarray(streamStart, streamStart + streamByteLen));
    }
  }
  return pages;
}

/**
 * Clamp a page index between 0 and totalPages - 1.
 */
export function clampPageIndex(index: number, totalPages: number = TOTAL_PAGES): number {
  if (totalPages <= 0) return 0;
  if (index < 0) return 0;
  if (index >= totalPages) return totalPages - 1;
  return Math.floor(index);
}

/**
 * Convert 0-based page index from react-pageflip to 1-based page number.
 */
export function getDisplayPageNumber(pageIndex: number, totalPages: number = TOTAL_PAGES): number {
  return clampPageIndex(pageIndex, totalPages) + 1;
}

/**
 * Format the page indicator text (e.g., "Page 2 of 6").
 */
export function formatPageIndicator(pageIndex: number, totalPages: number = TOTAL_PAGES): string {
  const current = getDisplayPageNumber(pageIndex, totalPages);
  return `Page ${current} of ${totalPages}`;
}

/**
 * Compute integer percentage (0..100) for preloading and decoding magazine PDF pages.
 * Reaches 100 only when all PDF pages (loadedCount >= totalCount) have finished rendering.
 */
export function calculatePreloadProgress(
  loadedCount: number,
  totalCount: number = TOTAL_PAGES
): number {
  if (totalCount <= 0) return 100;
  const clamped = Math.max(0, Math.min(loadedCount, totalCount));
  return Math.round((clamped / totalCount) * 100);
}

/**
 * Computes the normalized growth threshold (0.0 to 0.98) for any pixel (xNorm, yNorm in 0..1)
 * of the Circuit Tree so that as preloader progress rises from 0% to 100%:
 * 1. The roots anchor and sprout outward from the base (0.00 -> 0.28)
 * 2. The twisted trunk ascends vertically upward (0.18 -> 0.52)
 * 3. The PCB circuit branches & hanging traces grow outward from the trunk crown to the terminal via nodes (0.42 -> 0.98).
 */
export function computeTreePixelGrowthThreshold(xNorm: number, yNorm: number): number {
  const dxCenter = Math.abs(xNorm - 0.5);

  if (yNorm >= 0.72) {
    const rootSpread = Math.hypot((xNorm - 0.5) * 1.15, (yNorm - 0.74) * 1.35);
    return Math.min(0.3, Math.max(0.0, rootSpread * 0.58));
  }

  if (yNorm >= 0.46 && dxCenter < 0.16) {
    const trunkProgress = (0.72 - yNorm) / (0.72 - 0.46);
    return 0.16 + trunkProgress * 0.34 + dxCenter * 0.25;
  }

  const radialFromFork = Math.hypot((xNorm - 0.5) * 1.08, (yNorm - 0.48) * 0.96);
  const upwardLift = Math.max(0, 0.52 - yNorm) * 0.22;
  const rawCanopy = 0.40 + radialFromFork * 0.92 + upwardLift;
  return Math.min(0.98, Math.max(0.36, rawCanopy));
}

/**
 * Determine if the current page is on the left side or right side of an open spread,
 * or if it is a standalone cover.
 */
export function getPageSide(pageNumber: number, totalPages: number = TOTAL_PAGES): 'cover-front' | 'cover-back' | 'left' | 'right' {
  if (pageNumber <= 1) return 'cover-front';
  if (pageNumber >= totalPages) return 'cover-back';
  return pageNumber % 2 === 0 ? 'left' : 'right';
}

/**
 * Compute camera preset angles for the 3D background studio based on active page index.
 */
export function getCameraTargetForPage(pageIndex: number): {
  azimuth: number;
  elevation: number;
  distance: number;
  focusY: number;
} {
  if (pageIndex < 0) {
    return { azimuth: -0.58, elevation: 0.56, distance: 10.4, focusY: 0.3 };
  }
  const clamped = clampPageIndex(pageIndex, TOTAL_PAGES);
  const presets = [
    { azimuth: 0.15, elevation: 0.42, distance: 8.8, focusY: 0.2 },
    { azimuth: -0.32, elevation: 0.50, distance: 8.3, focusY: 0.12 },
    { azimuth: 0.0, elevation: 0.36, distance: 7.9, focusY: 0.15 },
    { azimuth: 0.24, elevation: 0.38, distance: 8.0, focusY: 0.15 },
    { azimuth: -0.42, elevation: 0.30, distance: 7.6, focusY: 0.28 },
    { azimuth: 0.52, elevation: 0.46, distance: 9.0, focusY: 0.2 },
  ];
  return presets[clamped] || presets[0];
}
