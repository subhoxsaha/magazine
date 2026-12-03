'use client';

import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';

export interface VoidConfig {
  /** Normalized horizontal center (0..1), default 0.54 */
  x?: number;
  /** Normalized vertical center (0..1), default 0.435 */
  y?: number;
  /** Event horizon radius as fraction of scene scale, default 0.17 */
  radius?: number;
  /** Inner rim & bottom throat glow multiplier, default 1 */
  glowIntensity?: number;
}

export interface VortexConfig {
  /** Number of orbiting tunnel dots, default 5800 */
  dotCount?: number;
  /** Angular swirl speed multiplier, default 1 */
  speed?: number;
  /** Tunnel perspective eccentricity (0..1.5), default 1 */
  eccentricity?: number;
  /** Trailing micro-dots per inner particle (0..2), default 2 */
  trailDots?: number;
}

export interface TravelerConfig {
  /** Show the lone silhouette and cast shadow, default true */
  enabled?: boolean;
  /** Normalized X override (0..1); defaults relative to void */
  x?: number;
  /** Normalized Y feet override (0..1); defaults relative to void */
  y?: number;
  /** Scale multiplier for figure height, default 1 */
  scale?: number;
  /** Shadow reach multiplier, default 1 */
  shadowLength?: number;
}

export interface CosmosConfig {
  /** Background star dot count, default 1500 */
  starCount?: number;
  /** Illuminated foreground floor dot count, default 2200 */
  floorDotCount?: number;
  /** Enable asynchronous star/floor twinkling, default true */
  twinkle?: boolean;
}

export interface VortexDotSceneProps {
  /** Accessible description of the semantic scene */
  label?: string;
  /** Optional caption rendered inside <figcaption className="sr-only"> */
  caption?: string;
  /** Visual polarity ('dark' or 'light') */
  theme?: 'dark' | 'light';
  /** Scene zoom multiplier (default 1.0, already zoomed for cinematic PC framing) */
  zoom?: number;
  /** Normalized scroll offset (0..1) for subtle depth shift */
  scrollProgress?: number;
  /** Event horizon void configuration */
  voidConfig?: VoidConfig;
  /** Swirling vortex dot tunnel configuration */
  vortexConfig?: VortexConfig;
  /** Foreground traveler & dynamic shadow configuration */
  travelerConfig?: TravelerConfig;
  /** Outer starfield & floor scatter configuration */
  cosmosConfig?: CosmosConfig;
  /** Enable pointer parallax, spring repulsion/swirl wake, dynamic shadow tilt, and click ripples */
  interactive?: boolean;
  /** Pause animation while keeping current frame rendered */
  paused?: boolean;
  /** Optional container className */
  className?: string;
  /** Optional inline style */
  style?: CSSProperties;
}

interface ShadowCone {
  feetX: number;
  feetY: number;
  dirX: number;
  dirY: number;
  perpX: number;
  perpY: number;
  baseHalfW: number;
  spreadSlope: number;
  length: number;
}

interface Ripple {
  x: number;
  y: number;
  startSec: number;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const ALPHA_BUCKETS = 16;
const TAU = Math.PI * 2;
const MAX_RIPPLES = 3;

const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));

function subscribeReducedMotion(onChange: () => void) {
  const mq = window.matchMedia(REDUCED_MOTION_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

const getReducedMotion = () => window.matchMedia(REDUCED_MOTION_QUERY).matches;
const getServerReducedMotion = () => true;

/** Deterministic PRNG for stable, jitter-free scene layout */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pre-rendered circular dot sprite to avoid expensive per-frame ctx.arc tessellation */
function createDotSprite(rgb: string): HTMLCanvasElement {
  const sprite = document.createElement('canvas');
  sprite.width = 16;
  sprite.height = 16;
  const sctx = sprite.getContext('2d');
  if (sctx) {
    const grad = sctx.createRadialGradient(8, 8, 0, 8, 8, 8);
    grad.addColorStop(0, `rgba(${rgb}, 1)`);
    grad.addColorStop(0.55, `rgba(${rgb}, 0.9)`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 16, 16);
  }
  return sprite;
}

/** Compute shadow attenuation factor (0.02 = deep shadow, 1 = unshadowed) */
function computeShadowFactor(px: number, py: number, cone: ShadowCone | null): number {
  if (!cone) return 1;
  const vx = px - cone.feetX;
  const vy = py - cone.feetY;
  const along = vx * cone.dirX + vy * cone.dirY;
  if (along < -3 || along > cone.length) return 1;

  const lateral = Math.abs(vx * cone.perpX + vy * cone.perpY);
  const halfWidth = cone.baseHalfW + Math.max(0, along) * cone.spreadSlope;
  const softEdge = halfWidth * 0.36 + 2.5;

  if (lateral >= halfWidth + softEdge) return 1;

  const tAlong = clamp(along / Math.max(1, cone.length), 0, 1);
  const shadowCore = 0.02 + 0.16 * Math.pow(tAlong, 1.5);

  if (lateral <= halfWidth) return shadowCore;
  const edgeT = (lateral - halfWidth) / softEdge;
  const smooth = edgeT * edgeT * (3 - 2 * edgeT);
  return shadowCore + (1 - shadowCore) * smooth;
}

/** Draw semantic human silhouette standing on the illuminated path */
function drawTravelerSilhouette(
  ctx: CanvasRenderingContext2D,
  feetX: number,
  feetY: number,
  height: number,
  rimIntensity: number,
  isDarkTheme: boolean,
) {
  const s = height / 100;
  ctx.save();
  ctx.translate(feetX, feetY);

  const footShadow = ctx.createRadialGradient(0, 0, s * 1, 0, 0, s * 15);
  footShadow.addColorStop(0, isDarkTheme ? 'rgba(0, 0, 0, 0.94)' : 'rgba(24, 24, 27, 0.45)');
  footShadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = footShadow;
  ctx.beginPath();
  ctx.ellipse(0, s * 0.6, s * 15, s * 4.5, 0, 0, TAU);
  ctx.fill();

  const drawBodyPath = () => {
    ctx.beginPath();
    ctx.ellipse(0, -90 * s, 5.2 * s, 6.7 * s, 0, 0, TAU);
    ctx.moveTo(-3.1 * s, -84 * s);
    ctx.lineTo(3.2 * s, -84 * s);
    ctx.quadraticCurveTo(10.5 * s, -81 * s, 12.2 * s, -73 * s);
    ctx.quadraticCurveTo(14.5 * s, -60 * s, 16.0 * s, -48 * s);
    ctx.quadraticCurveTo(15.5 * s, -45 * s, 13.1 * s, -45.5 * s);
    ctx.lineTo(9.8 * s, -61 * s);
    ctx.lineTo(8.7 * s, -45 * s);
    ctx.lineTo(7.3 * s, -22 * s);
    ctx.lineTo(7.1 * s, -2 * s);
    ctx.quadraticCurveTo(7.5 * s, 0.8 * s, 4.3 * s, 1.0 * s);
    ctx.lineTo(2.3 * s, 0.4 * s);
    ctx.lineTo(1.7 * s, -23 * s);
    ctx.lineTo(0.1 * s, -42 * s);
    ctx.lineTo(-1.8 * s, -23 * s);
    ctx.lineTo(-2.5 * s, 0.4 * s);
    ctx.lineTo(-5.3 * s, 1.0 * s);
    ctx.quadraticCurveTo(-7.5 * s, 0.8 * s, -7.0 * s, -2 * s);
    ctx.lineTo(-7.5 * s, -22 * s);
    ctx.lineTo(-8.7 * s, -46 * s);
    ctx.lineTo(-9.9 * s, -60 * s);
    ctx.lineTo(-12.2 * s, -46.5 * s);
    ctx.quadraticCurveTo(-14.2 * s, -46.5 * s, -14.0 * s, -50 * s);
    ctx.quadraticCurveTo(-13.0 * s, -63 * s, -11.3 * s, -74 * s);
    ctx.quadraticCurveTo(-9.8 * s, -81 * s, -3.1 * s, -84 * s);
    ctx.closePath();
  };

  if (rimIntensity > 0.01) {
    ctx.save();
    ctx.translate(s * 0.9, -s * 0.4);
    ctx.fillStyle = isDarkTheme
      ? `rgba(255, 255, 255, ${(0.25 * rimIntensity).toFixed(3)})`
      : `rgba(250, 248, 243, ${(0.45 * rimIntensity).toFixed(3)})`;
    drawBodyPath();
    ctx.fill();
    ctx.restore();
  }

  ctx.fillStyle = isDarkTheme ? '#010103' : '#111318';
  drawBodyPath();
  ctx.fill();

  ctx.restore();
}

export function VortexDotScene({
  label = 'Cosmic vortex of luminous dots spiraling around a dark event horizon with a lone silhouette standing on the illuminated path',
  caption,
  theme = 'dark',
  zoom = 1,
  scrollProgress = 0,
  voidConfig,
  vortexConfig,
  travelerConfig,
  cosmosConfig,
  interactive = true,
  paused = false,
  className = '',
  style,
}: VortexDotSceneProps) {
  const containerRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const redrawIfStaticRef = useRef<(() => void) | null>(null);

  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotion,
    getServerReducedMotion,
  );

  const configRef = useRef({
    theme,
    zoom,
    scrollProgress,
    voidConfig,
    vortexConfig,
    travelerConfig,
    cosmosConfig,
    interactive,
    paused,
    reducedMotion,
  });

  useEffect(() => {
    configRef.current = {
      theme,
      zoom,
      scrollProgress,
      voidConfig,
      vortexConfig,
      travelerConfig,
      cosmosConfig,
      interactive,
      paused,
      reducedMotion,
    };
    redrawIfStaticRef.current?.();
  }, [
    theme,
    zoom,
    scrollProgress,
    voidConfig,
    vortexConfig,
    travelerConfig,
    cosmosConfig,
    interactive,
    paused,
    reducedMotion,
  ]);

  const starCount = cosmosConfig?.starCount ?? 1500;
  const floorDotCount = cosmosConfig?.floorDotCount ?? 2200;
  const vortexDotCount = vortexConfig?.dotCount ?? 5800;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let isVisible = true;
    let lastNow = performance.now();

    const darkSprite = createDotSprite('255, 255, 255');
    const lightSprite = createDotSprite('17, 24, 39');

    // Structure-of-Arrays typed buffers for zero-GC 60fps simulation
    let starNx = new Float32Array(0);
    let starNy = new Float32Array(0);
    let starSize = new Float32Array(0);
    let starAlpha = new Float32Array(0);
    let starPhase = new Float32Array(0);
    let starSpeed = new Float32Array(0);
    let starDepth = new Float32Array(0);
    let activeStars = 0;

    let vU = new Float32Array(0);
    let vTheta = new Float32Array(0);
    let vOmega = new Float32Array(0);
    let vJitterR = new Float32Array(0);
    let vSize = new Float32Array(0);
    let vBright = new Float32Array(0);
    let vPhase = new Float32Array(0);
    let vOx = new Float32Array(0);
    let vOy = new Float32Array(0);
    let vVx = new Float32Array(0);
    let vVy = new Float32Array(0);
    let activeVortex = 0;

    let fDist = new Float32Array(0);
    let fFan = new Float32Array(0);
    let fJx = new Float32Array(0);
    let fJy = new Float32Array(0);
    let fSize = new Float32Array(0);
    let fBright = new Float32Array(0);
    let fPhase = new Float32Array(0);
    let fDepth = new Float32Array(0);
    let fSpeck = new Uint8Array(0);
    let fOx = new Float32Array(0);
    let fOy = new Float32Array(0);
    let fVx = new Float32Array(0);
    let fVy = new Float32Array(0);
    let activeFloor = 0;

    // Pre-allocated flat bucket buffers (no per-frame allocations)
    const maxTrail = 3;
    const maxCapacity =
      starCount + vortexDotCount * (1 + maxTrail) + floorDotCount + 32;
    const bucketX = Array.from({ length: ALPHA_BUCKETS }, () => new Float32Array(maxCapacity));
    const bucketY = Array.from({ length: ALPHA_BUCKETS }, () => new Float32Array(maxCapacity));
    const bucketS = Array.from({ length: ALPHA_BUCKETS }, () => new Float32Array(maxCapacity));
    const bucketLen = new Int32Array(ALPHA_BUCKETS);

    const ripples: Ripple[] = [];
    const pointer = {
      tx: 0.5,
      ty: 0.5,
      x: 0.5,
      y: 0.5,
      px: 0.5,
      py: 0.5,
      vx: 0,
      vy: 0,
      active: false,
    };

    const pushDot = (x: number, y: number, r: number, alpha: number) => {
      if (alpha <= 0.025 || r <= 0.08) return;
      if (x < -4 || x > width + 4 || y < -4 || y > height + 4) return;
      const b = clamp(Math.floor(alpha * (ALPHA_BUCKETS - 1) + 0.5), 0, ALPHA_BUCKETS - 1);
      const pos = bucketLen[b];
      if (pos >= maxCapacity) return;
      bucketX[b][pos] = x;
      bucketY[b][pos] = y;
      bucketS[b][pos] = r;
      bucketLen[b] = pos + 1;
    };

    const buildScene = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(240, Math.round(rect.width));
      height = Math.max(240, Math.round(rect.height));
      // Cap DPR on large desktop monitors to keep fill-rate ultra smooth
      dpr = Math.min(window.devicePixelRatio || 1, width >= 1200 ? 1.5 : 2);

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      const rand = mulberry32(20261203);

      // Adaptive scaling keeps narrow phones lightweight & widescreen PCs lush
      const areaScale = clamp((width * height) / (1280 * 800), 0.65, 1.15);
      activeStars = Math.min(starCount, Math.round(starCount * areaScale));
      activeVortex = Math.min(vortexDotCount, Math.round(vortexDotCount * areaScale));
      activeFloor = Math.min(floorDotCount, Math.round(floorDotCount * areaScale));

      starNx = new Float32Array(activeStars);
      starNy = new Float32Array(activeStars);
      starSize = new Float32Array(activeStars);
      starAlpha = new Float32Array(activeStars);
      starPhase = new Float32Array(activeStars);
      starSpeed = new Float32Array(activeStars);
      starDepth = new Float32Array(activeStars);

      for (let i = 0; i < activeStars; i++) {
        starNx[i] = rand();
        starNy[i] = Math.pow(rand(), 1.48);
        starSize[i] = 0.4 + Math.pow(rand(), 2.2) * 1.15;
        starAlpha[i] = 0.18 + Math.pow(rand(), 1.45) * 0.8;
        starPhase[i] = rand() * TAU;
        starSpeed[i] = 0.65 + rand() * 1.85;
        starDepth[i] = 0.16 + rand() * 0.4;
      }

      vU = new Float32Array(activeVortex);
      vTheta = new Float32Array(activeVortex);
      vOmega = new Float32Array(activeVortex);
      vJitterR = new Float32Array(activeVortex);
      vSize = new Float32Array(activeVortex);
      vBright = new Float32Array(activeVortex);
      vPhase = new Float32Array(activeVortex);
      vOx = new Float32Array(activeVortex);
      vOy = new Float32Array(activeVortex);
      vVx = new Float32Array(activeVortex);
      vVy = new Float32Array(activeVortex);

      for (let i = 0; i < activeVortex; i++) {
        const u = Math.pow(rand(), 2.3);
        vU[i] = u;
        vTheta[i] = rand() * TAU;
        vOmega[i] = (0.075 + 0.56 * Math.pow(1 - u, 1.9)) * (0.72 + rand() * 0.55);
        vJitterR[i] = (rand() - 0.5) * 0.04;
        vSize[i] = 0.46 + Math.pow(rand(), 1.75) * 1.15;
        vBright[i] = 0.32 + Math.pow(rand(), 0.88) * 0.68;
        vPhase[i] = rand() * TAU;
      }

      fDist = new Float32Array(activeFloor);
      fFan = new Float32Array(activeFloor);
      fJx = new Float32Array(activeFloor);
      fJy = new Float32Array(activeFloor);
      fSize = new Float32Array(activeFloor);
      fBright = new Float32Array(activeFloor);
      fPhase = new Float32Array(activeFloor);
      fDepth = new Float32Array(activeFloor);
      fSpeck = new Uint8Array(activeFloor);
      fOx = new Float32Array(activeFloor);
      fOy = new Float32Array(activeFloor);
      fVx = new Float32Array(activeFloor);
      fVy = new Float32Array(activeFloor);

      for (let i = 0; i < activeFloor; i++) {
        const isSpeck = i > activeFloor * 0.88 ? 1 : 0;
        const dist = isSpeck ? 0.32 + rand() * 0.68 : Math.pow(rand(), 1.6);
        fDist[i] = dist;
        fFan[i] = ((rand() + rand() + rand()) / 3 - 0.5) * 2;
        fJx[i] = (rand() - 0.5) * 14;
        fJy[i] = (rand() - 0.5) * 10;
        fSize[i] = isSpeck
          ? 0.78 + rand() * 1.2
          : 0.48 + Math.pow(rand(), 1.85) * 1.15;
        fBright[i] = isSpeck ? 0.28 + rand() * 0.55 : 0.34 + rand() * 0.66;
        fPhase[i] = rand() * TAU;
        fDepth[i] = 0.45 + dist * 0.55;
        fSpeck[i] = isSpeck;
      }
    };

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastNow) * 0.001));
      lastNow = now;
      const t = now * 0.001;

      const cfg = configRef.current;
      const isDark = cfg.theme !== 'light';
      const isAnimated = !cfg.paused && !cfg.reducedMotion;

      // Smooth pointer & track cursor velocity in CSS px/frame
      pointer.px = pointer.x;
      pointer.py = pointer.y;
      pointer.x += (pointer.tx - pointer.x) * 0.11;
      pointer.y += (pointer.ty - pointer.y) * 0.11;
      pointer.vx = (pointer.x - pointer.px) * width;
      pointer.vy = (pointer.y - pointer.py) * height;

      const pxShift = cfg.interactive ? pointer.x - 0.5 : 0;
      const pyShift = cfg.interactive ? pointer.y - 0.5 : 0;
      const scrollShift = clamp(cfg.scrollProgress, 0, 1);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Zoomed-in PC widescreen vs portrait composition scaling
      const isWidescreen = width > height * 1.15;
      const baseScale = isWidescreen
        ? Math.max(height * 0.9, width * 0.48)
        : Math.min(width * 1.08, height * 0.7);
      const effectiveZoom = clamp(cfg.zoom ?? 1, 0.5, 2.5);

      const voidR = (cfg.voidConfig?.radius ?? 0.17) * baseScale * effectiveZoom;
      const defaultVoidX = isWidescreen ? 0.5 : 0.54;
      const defaultVoidY = isWidescreen ? 0.5 : 0.435;
      const voidX = (cfg.voidConfig?.x ?? defaultVoidX) * width + pxShift * 26;
      const voidY =
        (cfg.voidConfig?.y ?? defaultVoidY) * height + pyShift * 18 - scrollShift * 18;
      const glowMult = cfg.voidConfig?.glowIntensity ?? 1;

      const speedMult = cfg.vortexConfig?.speed ?? 1;
      const ecc = cfg.vortexConfig?.eccentricity ?? 1;
      const trailCount = clamp(Math.round(cfg.vortexConfig?.trailDots ?? 2), 0, 2);
      const twinkleEnabled = cfg.cosmosConfig?.twinkle ?? true;

      // 6 o'clock throat hotspot shifts dynamically with pointer to pivot traveler shadow
      const lightX = voidX - voidR * 0.1 + pxShift * 34;
      const lightY = voidY + voidR * 1.06 + pyShift * 14;

      const showTraveler = cfg.travelerConfig?.enabled ?? true;
      const travX =
        cfg.travelerConfig?.x !== undefined
          ? cfg.travelerConfig.x * width + pxShift * 42
          : voidX - voidR * 0.96 + pxShift * 42;
      const travY =
        cfg.travelerConfig?.y !== undefined
          ? cfg.travelerConfig.y * height + pyShift * 26
          : voidY + voidR * 1.52 + pyShift * 26;
      const travHeight = voidR * 0.58 * (cfg.travelerConfig?.scale ?? 1);

      let shadowCone: ShadowCone | null = null;
      if (showTraveler) {
        const sdx = travX - lightX;
        const sdy = travY - lightY;
        const slen = Math.hypot(sdx, sdy) || 1;
        const dirX = sdx / slen;
        const dirY = sdy / slen;
        shadowCone = {
          feetX: travX,
          feetY: travY,
          dirX,
          dirY,
          perpX: -dirY,
          perpY: dirX,
          baseHalfW: travHeight * 0.15,
          spreadSlope: 0.34,
          length: Math.max(width, height) * 0.95 * (cfg.travelerConfig?.shadowLength ?? 1),
        };
      }

      // Soft atmospheric throat glow
      const breathe = isAnimated ? 1 + Math.sin(t * 0.72) * 0.035 : 1;
      const coreGlow = ctx.createRadialGradient(
        lightX,
        lightY,
        voidR * 0.04,
        lightX,
        lightY,
        voidR * 1.95 * breathe,
      );
      if (isDark) {
        coreGlow.addColorStop(0, `rgba(255, 255, 255, ${clamp(0.46 * glowMult, 0, 0.85)})`);
        coreGlow.addColorStop(0.28, `rgba(235, 240, 250, ${clamp(0.19 * glowMult, 0, 0.5)})`);
        coreGlow.addColorStop(0.65, `rgba(190, 200, 220, ${clamp(0.05 * glowMult, 0, 0.2)})`);
        coreGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      } else {
        coreGlow.addColorStop(0, `rgba(17, 24, 39, ${clamp(0.14 * glowMult, 0, 0.35)})`);
        coreGlow.addColorStop(0.45, `rgba(17, 24, 39, ${clamp(0.05 * glowMult, 0, 0.16)})`);
        coreGlow.addColorStop(1, 'rgba(17, 24, 39, 0)');
      }
      ctx.fillStyle = coreGlow;
      ctx.beginPath();
      ctx.arc(lightX, lightY, voidR * 1.98 * breathe, 0, TAU);
      ctx.fill();

      // Clear bucket lengths in O(16)
      bucketLen.fill(0);

      // Prune expired ripples
      for (let r = ripples.length - 1; r >= 0; r--) {
        if (t - ripples[r].startSec > 1.45) ripples.splice(r, 1);
      }

      const pointerPx = pointer.x * width;
      const pointerPy = pointer.y * height;
      const interactRadius = Math.max(95, voidR * 1.15);
      const interactRadiusSq = interactRadius * interactRadius;
      const interactEnabled = cfg.interactive && pointer.active;

      // --- Layer 1: Outer Deep-Space Pinpoint Stars ---
      const voidRSq = voidR * voidR;
      for (let i = 0; i < activeStars; i++) {
        const depth = starDepth[i];
        const sx = starNx[i] * width + pxShift * 16 * depth;
        const sy = starNy[i] * height + pyShift * 12 * depth - scrollShift * 12 * depth;

        const dxV = sx - voidX;
        const dyV = sy - voidY;
        if (dxV * dxV + dyV * dyV < voidRSq * 1.02) continue;

        const twinkle =
          twinkleEnabled && isAnimated
            ? 0.58 + 0.42 * Math.sin(t * starSpeed[i] + starPhase[i])
            : 0.88;
        const bottomFade = 1 - clamp((sy / height - 0.62) / 0.38, 0, 0.9);
        const shadowMult = computeShadowFactor(sx, sy, shadowCone);
        const alpha = starAlpha[i] * twinkle * bottomFade * (0.3 + 0.7 * shadowMult);
        pushDot(sx, sy, starSize[i], alpha);
      }

      // --- Layer 2: Asymmetric Zoomed Vortex Tunnel Dots ---
      const outerSpan = isWidescreen
        ? Math.max(voidR * 4.4, width * 0.64) * effectiveZoom
        : Math.max(voidR * 3.5, Math.min(width, height) * 0.62) * effectiveZoom;

      for (let i = 0; i < activeVortex; i++) {
        let theta = vTheta[i];
        if (isAnimated) {
          theta += vOmega[i] * speedMult * dt;
          vTheta[i] = theta;
        }

        const phase = vPhase[i];
        const rawU = vU[i];
        const u = clamp(rawU + (isAnimated ? Math.sin(t * 0.52 + phase) * 0.008 : 0), 0, 1);
        const radialCurve = Math.pow(u, 1.3);

        const cosA = Math.cos(theta);
        const sinA = Math.sin(theta);

        // Asymmetric tunnel geometry: sweeps wide left/top-left & widescreen flanks, tighter right hug
        const leftSweepBoost = cosA < 0 ? Math.abs(cosA) * 0.36 * radialCurve * ecc : 0;
        const rightHugCompress = cosA > 0 ? cosA * 0.16 * radialCurve * ecc : 0;
        const wideFlank = isWidescreen ? Math.abs(cosA) * 0.24 * radialCurve : 0;
        const rBase =
          voidR * 1.015 +
          radialCurve * outerSpan * (1 + leftSweepBoost - rightHugCompress + wideFlank) +
          vJitterR[i] * voidR;

        const cx = voidX - radialCurve * voidR * 0.72 * ecc;
        const cy = voidY - radialCurve * voidR * 0.42 * ecc;
        const rx = rBase * (1 + radialCurve * (isWidescreen ? 0.32 : 0.24) * ecc);
        const ry = rBase * (0.98 + radialCurve * 0.09 * ecc);

        const bottomThroat = Math.pow(Math.max(0, Math.sin(theta + 0.08)), 1.45);
        const topDimmer = sinA < 0 ? 1 - Math.abs(sinA) * 0.36 : 1;
        const rightCrescent = Math.pow(Math.max(0, Math.cos(theta - 0.45)), 2.0) * 0.36;
        const rimGlow = Math.exp(-u * 4.0);
        const outerFade = 1 - Math.pow(u, 2.15) * 0.7;

        const baseX = cx + cosA * rx;
        const baseY = cy + sinA * ry;

        // Interactive cursor spring-swirl + radial parting + click ripples
        let vx = vVx[i];
        let vy = vVy[i];
        let ox = vOx[i];
        let oy = vOy[i];
        let cursorSpark = 0;

        if (interactEnabled) {
          const dxP = baseX + ox - pointerPx;
          const dyP = baseY + oy - pointerPy;
          const dSq = dxP * dxP + dyP * dyP;
          if (dSq < interactRadiusSq && dSq > 1) {
            const d = Math.sqrt(dSq);
            const falloff = 1 - d / interactRadius;
            const nx = dxP / d;
            const ny = dyP / d;
            // Radial push + tangential swirl + cursor velocity wake
            const push = falloff * falloff * 2.6;
            const swirl = falloff * 1.5;
            vx += nx * push - ny * swirl + pointer.vx * falloff * 0.14;
            vy += ny * push + nx * swirl + pointer.vy * falloff * 0.14;
            cursorSpark = falloff * 0.35;
          }
        }

        for (let r = 0; r < ripples.length; r++) {
          const rp = ripples[r];
          const age = t - rp.startSec;
          const ringR = age * Math.max(width, height) * 0.48;
          const dxR = baseX - rp.x;
          const dyR = baseY - rp.y;
          const d = Math.hypot(dxR, dyR) || 1;
          const band = Math.exp(-Math.pow((d - ringR) / 48, 2)) * (1 - age / 1.45);
          if (band > 0.01) {
            vx += (dxR / d) * band * 2.8;
            vy += (dyR / d) * band * 2.8;
            cursorSpark = Math.max(cursorSpark, band * 0.45);
          }
        }

        vx += -ox * 0.055;
        vy += -oy * 0.055;
        vx *= 0.84;
        vy *= 0.84;
        ox += vx;
        oy += vy;
        vVx[i] = vx;
        vVy[i] = vy;
        vOx[i] = ox;
        vOy[i] = oy;

        const x = baseX + ox;
        const y = baseY + oy;

        const vdx = x - voidX;
        const vdy = y - voidY;
        if (vdx * vdx + vdy * vdy <= voidRSq * 0.99) continue;

        const shadowMult = y > travY - 4 ? computeShadowFactor(x, y, shadowCone) : 1;
        const twinkle =
          twinkleEnabled && isAnimated
            ? 0.84 + 0.16 * Math.sin(t * 2.0 + phase)
            : 0.92;

        const baseAlpha = clamp(
          (vBright[i] *
            (0.16 + rimGlow * 0.88 + bottomThroat * 0.62 + rightCrescent) *
            topDimmer *
            outerFade *
            glowMult *
            twinkle +
            cursorSpark) *
            shadowMult,
          0,
          1,
        );

        const dotR = vSize[i] * (1 + cursorSpark * 0.45);
        pushDot(x, y, dotR, baseAlpha);

        // Curved orbital micro-dot stream for inner/mid tunnel walls
        if (trailCount > 0 && u < 0.76 && baseAlpha > 0.22) {
          const arcStep = (0.012 + (1 - u) * 0.022) * (0.6 + speedMult * 0.4);
          for (let k = 1; k <= trailCount; k++) {
            const ta = theta - k * arcStep;
            const tx = cx + Math.cos(ta) * rx + ox * (1 - k * 0.3);
            const ty = cy + Math.sin(ta) * ry + oy * (1 - k * 0.3);
            if ((tx - voidX) ** 2 + (ty - voidY) ** 2 <= voidRSq) continue;
            const tShadow = ty > travY - 4 ? computeShadowFactor(tx, ty, shadowCone) : 1;
            pushDot(
              tx,
              ty,
              dotR * (1 - k * 0.22),
              baseAlpha * (0.68 - k * 0.22) * tShadow,
            );
          }
        }
      }

      // --- Layer 3: Illuminated Floor Path & Diagonal Down-Right Dust Band ---
      const floorMaxDist = Math.max(height - lightY, voidR * 3.8);
      const floorSpreadSlope = isWidescreen ? 1.75 : 1.32;
      for (let i = 0; i < activeFloor; i++) {
        const dist = fDist[i];
        const fan = fFan[i];
        const depth = fDepth[i];
        const forward = dist * floorMaxDist;
        const diagCenterShift = forward * 0.42;
        const spreadHalf = voidR * 0.72 + forward * floorSpreadSlope;

        const baseX =
          lightX +
          diagCenterShift +
          fan * spreadHalf +
          fJx[i] +
          pxShift * 34 * depth;
        const baseY = lightY + forward + fJy[i] + pyShift * 20 * depth;

        let vx = fVx[i];
        let vy = fVy[i];
        let ox = fOx[i];
        let oy = fOy[i];
        let cursorSpark = 0;

        if (interactEnabled) {
          const dxP = baseX + ox - pointerPx;
          const dyP = baseY + oy - pointerPy;
          const dSq = dxP * dxP + dyP * dyP;
          if (dSq < interactRadiusSq && dSq > 1) {
            const d = Math.sqrt(dSq);
            const falloff = 1 - d / interactRadius;
            const push = falloff * falloff * 2.2;
            vx += (dxP / d) * push + pointer.vx * falloff * 0.12;
            vy += (dyP / d) * push + pointer.vy * falloff * 0.12;
            cursorSpark = falloff * 0.32;
          }
        }

        for (let r = 0; r < ripples.length; r++) {
          const rp = ripples[r];
          const age = t - rp.startSec;
          const ringR = age * Math.max(width, height) * 0.48;
          const dxR = baseX - rp.x;
          const dyR = baseY - rp.y;
          const d = Math.hypot(dxR, dyR) || 1;
          const band = Math.exp(-Math.pow((d - ringR) / 48, 2)) * (1 - age / 1.45);
          if (band > 0.01) {
            vx += (dxR / d) * band * 2.4;
            vy += (dyR / d) * band * 2.4;
            cursorSpark = Math.max(cursorSpark, band * 0.4);
          }
        }

        vx += -ox * 0.06;
        vy += -oy * 0.06;
        vx *= 0.84;
        vy *= 0.84;
        ox += vx;
        oy += vy;
        fVx[i] = vx;
        fVy[i] = vy;
        fOx[i] = ox;
        fOy[i] = oy;

        const x = baseX + ox;
        const y = baseY + oy;

        if (y < lightY - voidR * 0.08) continue;
        if ((x - voidX) ** 2 + (y - voidY) ** 2 < voidRSq * 1.02) continue;

        const isSpeck = fSpeck[i] === 1;
        const ripple = isSpeck
          ? 1
          : 0.72 + 0.28 * Math.sin(dist * 18.0 + fan * 5.0);
        const radialFade = isSpeck ? 0.58 : Math.exp(-dist * 1.85);
        const sideFade = Math.exp(-Math.pow(fan * 1.24, 2));
        const shadowMult = computeShadowFactor(x, y, shadowCone);
        const twinkle =
          twinkleEnabled && isAnimated
            ? 0.74 + 0.26 * Math.sin(t * 1.7 + fPhase[i])
            : 0.9;

        const alpha = clamp(
          (fBright[i] *
            (0.12 + 0.92 * radialFade) *
            sideFade *
            ripple *
            glowMult *
            twinkle +
            cursorSpark) *
            shadowMult,
          0,
          1,
        );
        pushDot(x, y, fSize[i] * (1 + cursorSpark * 0.4), alpha);
      }

      // Ultra-fast quantized dot rendering: crisp fillRect for tiny pinpoints, cached radial sprite for larger dots
      const dotRgb = isDark ? '255, 255, 255' : '17, 24, 39';
      const themeAlphaScale = isDark ? 1 : 0.78;
      const dotSprite = isDark ? darkSprite : lightSprite;

      for (let b = 0; b < ALPHA_BUCKETS; b++) {
        const len = bucketLen[b];
        if (len === 0) continue;
        const xs = bucketX[b];
        const ys = bucketY[b];
        const rs = bucketS[b];
        const alpha = ((b + 0.5) / ALPHA_BUCKETS) * themeAlphaScale;
        ctx.fillStyle = `rgba(${dotRgb}, ${alpha.toFixed(3)})`;

        let hasLarge = false;
        for (let i = 0; i < len; i++) {
          const r = rs[i];
          if (r >= 1.28) {
            hasLarge = true;
            continue;
          }
          const d = r * 2;
          ctx.fillRect(xs[i] - r, ys[i] - r, d, d);
        }

        if (hasLarge) {
          ctx.save();
          ctx.globalAlpha = alpha;
          for (let i = 0; i < len; i++) {
            const r = rs[i];
            if (r < 1.28) continue;
            const d = r * 2.7;
            ctx.drawImage(dotSprite, xs[i] - d * 0.5, ys[i] - d * 0.5, d, d);
          }
          ctx.restore();
        }
      }

      // --- Layer 4: Event Horizon Core Occlusion ---
      ctx.fillStyle = isDark ? '#000000' : '#FAF8F3';
      ctx.beginPath();
      ctx.ellipse(voidX, voidY, voidR * 0.985, voidR * 1.015, 0, 0, TAU);
      ctx.fill();

      // --- Layer 5: Dynamic Cast Shadow Wedge + Traveler Silhouette ---
      if (showTraveler && shadowCone) {
        const endX = shadowCone.feetX + shadowCone.dirX * shadowCone.length;
        const endY = shadowCone.feetY + shadowCone.dirY * shadowCone.length;
        const endHalfW = shadowCone.baseHalfW + shadowCone.length * shadowCone.spreadSlope;

        const shadowGrad = ctx.createLinearGradient(
          shadowCone.feetX,
          shadowCone.feetY,
          endX,
          endY,
        );
        if (isDark) {
          shadowGrad.addColorStop(0, 'rgba(0, 0, 0, 0.96)');
          shadowGrad.addColorStop(0.4, 'rgba(0, 0, 0, 0.78)');
          shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        } else {
          shadowGrad.addColorStop(0, 'rgba(17, 24, 39, 0.22)');
          shadowGrad.addColorStop(0.5, 'rgba(17, 24, 39, 0.08)');
          shadowGrad.addColorStop(1, 'rgba(17, 24, 39, 0)');
        }

        ctx.fillStyle = shadowGrad;
        ctx.beginPath();
        ctx.moveTo(
          shadowCone.feetX + shadowCone.perpX * shadowCone.baseHalfW,
          shadowCone.feetY + shadowCone.perpY * shadowCone.baseHalfW,
        );
        ctx.lineTo(
          shadowCone.feetX - shadowCone.perpX * shadowCone.baseHalfW,
          shadowCone.feetY - shadowCone.perpY * shadowCone.baseHalfW,
        );
        ctx.lineTo(
          endX - shadowCone.perpX * endHalfW,
          endY - shadowCone.perpY * endHalfW,
        );
        ctx.lineTo(
          endX + shadowCone.perpX * endHalfW,
          endY + shadowCone.perpY * endHalfW,
        );
        ctx.closePath();
        ctx.fill();

        drawTravelerSilhouette(ctx, travX, travY, travHeight, glowMult, isDark);
      }

      if (isAnimated && isVisible && !document.hidden) {
        rafId = requestAnimationFrame(renderFrame);
      } else {
        rafId = 0;
      }
    };

    const scheduleLoop = () => {
      if (rafId !== 0) return;
      const cfg = configRef.current;
      if (!cfg.paused && !cfg.reducedMotion && isVisible && !document.hidden) {
        lastNow = performance.now();
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!configRef.current.interactive) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      pointer.active = inside;
      if (inside) {
        pointer.tx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        pointer.ty = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      } else {
        pointer.tx = 0.5;
        pointer.ty = 0.5;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!configRef.current.interactive) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea, label, [role="button"]')) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        return;
      }
      if (ripples.length >= MAX_RIPPLES) ripples.shift();
      ripples.push({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        startSec: performance.now() * 0.001,
      });
    };

    const onPointerLeave = () => {
      pointer.tx = 0.5;
      pointer.ty = 0.5;
      pointer.active = false;
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      } else {
        scheduleLoop();
      }
    };

    const resizeObserver = new ResizeObserver(() => {
      buildScene();
      renderFrame(performance.now());
    });
    resizeObserver.observe(container);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
        if (isVisible) {
          scheduleLoop();
        } else {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      { threshold: 0.01 },
    );
    intersectionObserver.observe(container);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibilityChange);

    buildScene();
    lastNow = performance.now();
    redrawIfStaticRef.current = () => {
      if (configRef.current.paused || configRef.current.reducedMotion) {
        renderFrame(performance.now());
      }
    };
    renderFrame(lastNow);

    return () => {
      redrawIfStaticRef.current = null;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [starCount, floorDotCount, vortexDotCount, paused, reducedMotion]);

  return (
    <figure
      ref={containerRef}
      role="img"
      aria-label={label}
      data-scene="cosmic-vortex-dots"
      data-theme={theme}
      className={`relative h-full w-full overflow-hidden ${className}`.trim()}
      style={style}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="block h-full w-full"
      />
      {caption ? (
        <figcaption className="sr-only">{caption}</figcaption>
      ) : null}
    </figure>
  );
}

export default VortexDotScene;
