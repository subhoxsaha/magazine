'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  CIRCUIT_DESIGN_SHEET_SRC,
  CIRCUIT_SHEET_CROPS,
  computeTreePixelGrowthThreshold,
  CropRect,
} from '@/lib/magazine-logic';

interface CircuitTreeStudioProps {
  loadProgress: number;
  isIntroLoading: boolean;
  lightingMode: 'warm' | 'gallery' | 'nocturne';
  onSheetReady?: () => void;
}

interface ProcessedTreeBuffer {
  width: number;
  height: number;
  inkAlpha: Uint8ClampedArray;
  thresholds: Float32Array;
}


/**
 * Precomputes per-pixel ink alpha and organic growth threshold (roots -> trunk -> circuit canopy)
 * for the center Circuit Tree artwork from /assets/aistudio/IMG-20261201-WA0009_65e37103.jpg.
 */
function buildProcessedTreeBuffer(
  sourceImg: HTMLImageElement,
  crop: CropRect
): ProcessedTreeBuffer | null {
  const offCanvas = document.createElement('canvas');
  offCanvas.width = crop.width;
  offCanvas.height = crop.height;
  const ctx = offCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(
    sourceImg,
    crop.left,
    crop.top,
    crop.width,
    crop.height,
    0,
    0,
    crop.width,
    crop.height
  );

  const raw = ctx.getImageData(0, 0, crop.width, crop.height).data;
  const totalPixels = crop.width * crop.height;
  const inkAlpha = new Uint8ClampedArray(totalPixels);
  const thresholds = new Float32Array(totalPixels);

  for (let y = 0; y < crop.height; y++) {
    const yNorm = y / Math.max(1, crop.height - 1);
    for (let x = 0; x < crop.width; x++) {
      const idx = y * crop.width + x;
      const pIdx = idx * 4;
      const lum = 0.299 * raw[pIdx] + 0.587 * raw[pIdx + 1] + 0.114 * raw[pIdx + 2];
      const alpha = Math.max(0, Math.min(255, Math.round((230 - lum) * 2.4)));
      inkAlpha[idx] = alpha;
      if (alpha > 4) {
        const xNorm = x / Math.max(1, crop.width - 1);
        thresholds[idx] = computeTreePixelGrowthThreshold(xNorm, yNorm);
      } else {
        thresholds[idx] = 2.0;
      }
    }
  }

  return {
    width: crop.width,
    height: crop.height,
    inkAlpha,
    thresholds,
  };
}

/**
 * Renders the Circuit Tree at a continuous floating-point growth progress (0.000 -> 1.000)
 * using a soft smoothstep wavefront feather so every root, trunk twist, and 45° branch sprouts smoothly.
 */
function drawGrowingCircuitTreeFrame(
  buffer: ProcessedTreeBuffer,
  targetCanvas: HTMLCanvasElement,
  progress01: number,
  invertForDark: boolean
) {
  if (targetCanvas.width !== buffer.width || targetCanvas.height !== buffer.height) {
    targetCanvas.width = buffer.width;
    targetCanvas.height = buffer.height;
  }
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  const imgData = ctx.createImageData(buffer.width, buffer.height);
  const out = imgData.data;
  const { inkAlpha, thresholds } = buffer;
  const total = inkAlpha.length;

  // Base settled ink color
  const baseR = invertForDark ? 218 : 16;
  const baseG = invertForDark ? 240 : 18;
  const baseB = invertForDark ? 255 : 22;

  // Active growing wavefront highlight color (Warm Amber / Electric Cyan)
  const frontR = invertForDark ? 56 : 194;
  const frontG = invertForDark ? 189 : 102;
  const frontB = invertForDark ? 248 : 16;

  const featherIn = 0.045; // Soft leading edge fade-in
  const colorBand = 0.095; // Glowing growth wavefront band

  for (let i = 0; i < total; i++) {
    const a = inkAlpha[i];
    if (a <= 4) continue;

    const thresh = thresholds[i];
    const pIdx = i * 4;
    const delta = progress01 - thresh;

    if (delta >= -featherIn) {
      // Smoothstep opacity transition across the leading edge [-featherIn .. +featherIn]
      const rawFade = Math.max(0, Math.min(1, (delta + featherIn) / (featherIn * 2)));
      const smoothFade = rawFade * rawFade * (3 - 2 * rawFade);

      // Color blend from glowing sprout tip to deep architectural black ink
      const colorT =
        progress01 >= 0.995
          ? 1
          : Math.max(0, Math.min(1, (delta + featherIn * 0.5) / colorBand));

      out[pIdx] = Math.round(frontR + (baseR - frontR) * colorT);
      out[pIdx + 1] = Math.round(frontG + (baseG - frontG) * colorT);
      out[pIdx + 2] = Math.round(frontB + (baseB - frontB) * colorT);

      const ghostAlpha = a * 0.07;
      out[pIdx + 3] = Math.round(ghostAlpha + (a - ghostAlpha) * smoothFade);
    } else {
      // Faint unetched silicon blueprint ghost ahead of the growth wavefront
      out[pIdx] = baseR;
      out[pIdx + 1] = baseG;
      out[pIdx + 2] = baseB;
      out[pIdx + 3] = Math.round(a * 0.07);
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

export default function CircuitTreeStudio({
  loadProgress,
  isIntroLoading,
  lightingMode,
  onSheetReady,
}: CircuitTreeStudioProps) {
  const preloaderTreeCanvasRef = useRef<HTMLCanvasElement>(null);

  const sourceImgRef = useRef<HTMLImageElement | null>(null);
  const treeBufferRef = useRef<ProcessedTreeBuffer | null>(null);
  const targetProgressRef = useRef<number>(loadProgress / 100);
  const smoothProgressRef = useRef<number>(0);
  const [sheetReady, setSheetReady] = useState(false);

  const isDark = lightingMode === 'nocturne';

  useEffect(() => {
    targetProgressRef.current = Math.max(0, Math.min(1, loadProgress / 100));
  }, [loadProgress]);

  // 1. Load /assets/aistudio/IMG-20261201-WA0009_65e37103.jpg once and build clean alpha buffers for preloader
  useEffect(() => {
    let cancelled = false;
    const img = new window.Image();
    img.decoding = 'async';
    img.src = CIRCUIT_DESIGN_SHEET_SRC;

    const handleLoaded = () => {
      if (cancelled) return;
      sourceImgRef.current = img;
      treeBufferRef.current = buildProcessedTreeBuffer(img, CIRCUIT_SHEET_CROPS.centerTree);
      setSheetReady(true);
      onSheetReady?.();
    };

    img.onload = handleLoaded;
    return () => {
      cancelled = true;
    };
  }, [onSheetReady]);

  // 2. Continuous 60fps Sub-Pixel Interpolation Loop for the Preloader Growing Circuit Tree
  useEffect(() => {
    if (!sheetReady || !isIntroLoading) return;
    const treeBuf = treeBufferRef.current;
    if (!treeBuf) return;

    let rafId = 0;
    const animateTreeGrowth = () => {
      const canvas = preloaderTreeCanvasRef.current;
      if (canvas && treeBuf) {
        const target = targetProgressRef.current;
        const current = smoothProgressRef.current;
        // Smooth damping toward target progress for observable, fluid organic growth
        const next =
          target >= 0.995 && current > 0.96
            ? 1.0
            : current + (target - current) * 0.14;
        smoothProgressRef.current = next;
        drawGrowingCircuitTreeFrame(treeBuf, canvas, next, isDark);
      }
      rafId = requestAnimationFrame(animateTreeGrowth);
    };

    rafId = requestAnimationFrame(animateTreeGrowth);
    return () => cancelAnimationFrame(rafId);
  }, [sheetReady, isIntroLoading, isDark]);

  return (
    <>
      {/* ===================================================================== */}
      {/* BASE BACKGROUND LAYER (z-0): Clean Solid Canvas */}
      {/* ===================================================================== */}
      <div
        data-testid="circuit-website-bg"
        aria-hidden="true"
        className={`fixed inset-0 pointer-events-none z-0 overflow-hidden transition-colors duration-700 ${
          lightingMode === 'nocturne'
            ? 'bg-[#060A12]'
            : lightingMode === 'warm'
            ? 'bg-[#FAF8F3]'
            : 'bg-[#FFFFFF]'
        }`}
      />

      {/* ===================================================================== */}
      {/* PRELOADER OVERLAY: GROWING CIRCUIT TREE (0% -> 100%) + "LOADING 100%" */}
      {/* ===================================================================== */}
      <AnimatePresence>
        {isIntroLoading && (
          <motion.div
            key="circuit-tree-preloader"
            data-testid="circuit-tree-preloader"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.02, filter: 'blur(6px)' }}
            transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-40 pointer-events-none flex flex-col items-center justify-center pb-14 sm:pb-24 px-4"
          >
            {/* Center Growing Circuit Tree Container (Compact on mobile, observable growth) */}
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="relative flex flex-col items-center"
            >
              {/* Circuit Tree Canvas + Animated Growth Wavefront SVG */}
              <div className="relative w-[165px] sm:w-[255px] md:w-[305px] aspect-[464/640] flex items-center justify-center">
                <canvas
                  ref={preloaderTreeCanvasRef}
                  data-testid="growing-tree-canvas"
                  className="w-full h-full object-contain drop-shadow-[0_10px_25px_rgba(0,0,0,0.05)]"
                />

                {/* Animated Upward Growth Energy Pulses (Roots -> Trunk -> Canopy Via Nodes) */}
                <svg
                  viewBox="0 0 464 640"
                  fill="none"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  <g
                    stroke={isDark ? '#38bdf8' : '#0284c7'}
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    opacity={Math.min(1, loadProgress / 30)}
                  >
                    <path
                      d="M 232 545 C 228 475, 224 395, 232 310 L 165 242 L 165 135"
                      strokeDasharray="26 360"
                      className="animate-[risePulse_2.2s_linear_infinite]"
                    />
                    <path
                      d="M 238 540 C 234 468, 240 390, 236 305 L 302 238 L 302 140"
                      stroke={isDark ? '#fbbf24' : '#d97706'}
                      strokeDasharray="26 360"
                      className="animate-[risePulse_2.5s_linear_infinite]"
                    />
                    <path
                      d="M 232 325 L 122 265 L 78 265 L 78 345"
                      strokeDasharray="20 300"
                      className="animate-[risePulse_2.8s_linear_infinite]"
                    />
                    <path
                      d="M 236 325 L 344 265 L 386 265 L 386 345"
                      stroke={isDark ? '#fbbf24' : '#d97706'}
                      strokeDasharray="20 300"
                      className="animate-[risePulse_2.6s_linear_infinite]"
                    />
                  </g>
                </svg>
              </div>

              {/* Binary 0-100 Readout (0000000 -> 1100100) Only Below Preloader Tree */}
              <div
                className={`mt-2 sm:mt-2.5 px-3 py-0.5 flex items-center justify-center tabular-nums ${
                  isDark ? 'text-stone-100' : 'text-stone-900'
                }`}
              >
                <span
                  data-testid="preloader-percentage"
                  data-progress-decimal={loadProgress}
                  className="text-base sm:text-xl md:text-2xl font-mono font-semibold tracking-[0.26em]"
                >
                  {Math.max(0, Math.min(100, Math.round(loadProgress)))
                    .toString(2)
                    .padStart(7, '0')}
                </span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
