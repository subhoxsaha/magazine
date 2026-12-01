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
 * Extracts a rectangular crop from the source image and converts paper-white pixels
 * into transparent alpha while preserving crisp black ink circuit traces.
 */
function renderCleanInkCanvas(
  sourceImg: HTMLImageElement,
  crop: CropRect,
  targetCanvas: HTMLCanvasElement,
  invertForDark: boolean
) {
  targetCanvas.width = crop.width;
  targetCanvas.height = crop.height;
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, crop.width, crop.height);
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

  const imgData = ctx.getImageData(0, 0, crop.width, crop.height);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const alpha = Math.max(0, Math.min(255, Math.round((230 - lum) * 2.35)));
    if (invertForDark) {
      data[i] = 212;
      data[i + 1] = 238;
      data[i + 2] = 255;
      data[i + 3] = alpha;
    } else {
      data[i] = 16;
      data[i + 1] = 18;
      data[i + 2] = 22;
      data[i + 3] = alpha;
    }
  }

  ctx.putImageData(imgData, 0, 0);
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
  const topRightCanvasRef = useRef<HTMLCanvasElement>(null);
  const bottomLeftCanvasRef = useRef<HTMLCanvasElement>(null);
  const bottomRightCanvasRef = useRef<HTMLCanvasElement>(null);
  const bgTreeCanvasRef = useRef<HTMLCanvasElement>(null);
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

  // 1. Load /assets/aistudio/IMG-20261201-WA0009_65e37103.jpg once and build clean alpha buffers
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

  // 2. Render Top-Right IC Chip, Bottom Rising Circuit Traces, and Background Circuit Tree Watermark
  useEffect(() => {
    const img = sourceImgRef.current;
    const treeBuf = treeBufferRef.current;
    if (!sheetReady || !img) return;

    if (topRightCanvasRef.current) {
      renderCleanInkCanvas(img, CIRCUIT_SHEET_CROPS.topRightIC, topRightCanvasRef.current, isDark);
    }
    if (bottomLeftCanvasRef.current) {
      renderCleanInkCanvas(
        img,
        CIRCUIT_SHEET_CROPS.bottomTraces,
        bottomLeftCanvasRef.current,
        isDark
      );
    }
    if (bottomRightCanvasRef.current) {
      renderCleanInkCanvas(
        img,
        CIRCUIT_SHEET_CROPS.bottomTraces,
        bottomRightCanvasRef.current,
        isDark
      );
    }
    if (bgTreeCanvasRef.current && treeBuf) {
      drawGrowingCircuitTreeFrame(treeBuf, bgTreeCanvasRef.current, 1.0, isDark);
    }
  }, [sheetReady, isDark]);

  // 3. Continuous 60fps Sub-Pixel Interpolation Loop for the Preloader Growing Circuit Tree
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
      {/* PERMANENT WEBSITE CIRCUIT BACKGROUND (Top-Right IC, Bottom Traces, Center Tree Watermark) */}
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
      >
        {/* Subtle Architectural Microstrip Grid Texture */}
        <div
          className={`absolute inset-0 ${
            isDark ? 'opacity-[0.06]' : 'opacity-[0.035]'
          } bg-[radial-gradient(#111318_1px,transparent_1px)] [background-size:24px_24px]`}
        />

        {/* 1. TOP-RIGHT IC MICROPROCESSOR CHIP & RADIATING 45° CIRCUIT TRACES */}
        <div className="absolute -top-1 right-0 w-[210px] sm:w-[290px] md:w-[355px] aspect-[385/475] select-none">
          <canvas
            ref={topRightCanvasRef}
            className="w-full h-full object-contain opacity-95"
          />
          {/* Animated SVG Signal Pulses Gliding Out of Top-Right IC Chip */}
          <svg
            viewBox="0 0 385 475"
            fill="none"
            className="absolute inset-0 w-full h-full overflow-visible"
          >
            <g
              stroke={isDark ? '#38bdf8' : '#0284c7'}
              strokeWidth="2.2"
              strokeLinecap="round"
            >
              <path
                d="M 250 96 L 145 96 L 112 72 L 42 72"
                strokeDasharray="18 220"
                className="animate-[dashPulse_4.5s_linear_infinite]"
              />
              <path
                d="M 248 128 L 160 128 L 76 212 L 18 212"
                strokeDasharray="22 260"
                stroke={isDark ? '#fbbf24' : '#d97706'}
                className="animate-[dashPulse_5.2s_linear_infinite]"
              />
              <path
                d="M 282 155 L 282 285 L 185 382 L 115 448"
                strokeDasharray="24 310"
                className="animate-[dashPulse_6s_linear_infinite]"
              />
              <path
                d="M 314 155 L 314 335 L 314 458"
                strokeDasharray="20 280"
                stroke={isDark ? '#fbbf24' : '#d97706'}
                className="animate-[dashPulse_4.8s_linear_infinite]"
              />
            </g>
          </svg>
        </div>

        {/* 2. CENTER CIRCUIT TREE ARCHITECTURAL WATERMARK BEHIND MAGAZINE (Compact on mobile) */}
        <div
          className={`absolute left-1/2 top-[46%] -translate-x-1/2 -translate-y-1/2 w-[180px] sm:w-[320px] md:w-[410px] aspect-[464/640] transition-opacity duration-1000 ${
            isIntroLoading ? 'opacity-0' : isDark ? 'opacity-[0.18]' : 'opacity-[0.13]'
          }`}
        >
          <canvas ref={bgTreeCanvasRef} className="w-full h-full object-contain" />
        </div>

        {/* 3. BOTTOM FULL-WIDTH RISING VERTICAL PCB CIRCUIT TRACE FOREST */}
        <div className="absolute bottom-0 inset-x-0 h-[115px] sm:h-[145px] md:h-[168px] flex items-end justify-center select-none overflow-hidden">
          <div className="w-full max-w-[1920px] h-full grid grid-cols-1 lg:grid-cols-2 items-end">
            <div className="relative w-full h-full flex items-end">
              <canvas
                ref={bottomLeftCanvasRef}
                className="w-full h-full object-cover object-top opacity-92"
              />
            </div>
            <div className="relative hidden lg:flex w-full h-full items-end">
              <canvas
                ref={bottomRightCanvasRef}
                className="w-full h-full object-cover object-top opacity-92 -scale-x-100"
              />
            </div>
          </div>

          {/* Subtle Animated Rising Current Nodes across Bottom Circuit Forest */}
          <svg
            viewBox="0 0 1440 165"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            {[110, 240, 370, 520, 680, 830, 980, 1140, 1290].map((xPos, idx) => (
              <line
                key={xPos}
                x1={xPos}
                y1={165}
                x2={xPos}
                y2={25 + (idx % 3) * 20}
                stroke={
                  idx % 2 === 0
                    ? isDark
                      ? '#38bdf8'
                      : '#0284c7'
                    : isDark
                    ? '#fbbf24'
                    : '#d97706'
                }
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray="14 180"
                style={{
                  animation: `risePulse ${3.6 + (idx % 4) * 0.7}s linear infinite`,
                  animationDelay: `${idx * 0.35}s`,
                }}
              />
            ))}
          </svg>
        </div>
      </div>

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

              {/* "LOADING 100%" Readout & Circuit Trace Progress Bar */}
              <div
                className={`mt-1.5 sm:mt-2 px-4 sm:px-5 py-1 sm:py-1.5 rounded-full flex flex-col items-center gap-1 sm:gap-1.5 ${
                  isDark ? 'bg-[#060A12]/85' : 'bg-white/90'
                } backdrop-blur-sm`}
              >
                <div
                  className={`flex items-baseline gap-2 sm:gap-3 tracking-[0.24em] uppercase font-mono tabular-nums ${
                    isDark ? 'text-stone-100' : 'text-stone-900'
                  }`}
                >
                  <span
                    className="text-sm sm:text-xl md:text-2xl font-serif font-semibold tracking-[0.3em]"
                    style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                  >
                    LOADING
                  </span>
                  <span
                    data-testid="preloader-percentage"
                    className="text-sm sm:text-xl md:text-2xl font-mono font-bold tracking-[0.14em]"
                  >
                    {loadProgress}%
                  </span>
                </div>

                {/* PCB Microstrip Progress Line with Terminal Via Pads */}
                <div className="flex items-center gap-1.5 w-36 sm:w-56">
                  <span
                    className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full border-2 shrink-0 ${
                      isDark ? 'border-cyan-400 bg-slate-950' : 'border-stone-900 bg-white'
                    }`}
                  />
                  <div
                    className={`relative flex-1 h-[1.5px] sm:h-[2px] overflow-hidden ${
                      isDark ? 'bg-white/15' : 'bg-stone-900/15'
                    }`}
                  >
                    <motion.div
                      className={`h-full ${
                        isDark
                          ? 'bg-gradient-to-r from-cyan-400 to-amber-400'
                          : 'bg-stone-900'
                      }`}
                      style={{ width: `${loadProgress}%` }}
                    />
                  </div>
                  <span
                    className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full border-2 shrink-0 transition-colors ${
                      loadProgress >= 100
                        ? isDark
                          ? 'border-amber-400 bg-amber-400'
                          : 'border-stone-900 bg-stone-900'
                        : isDark
                        ? 'border-white/30 bg-transparent'
                        : 'border-stone-900/35 bg-transparent'
                    }`}
                  />
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
