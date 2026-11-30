'use client';

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getCameraTargetForPage } from '@/lib/magazine-logic';

interface StudioScene3DProps {
  currentPageIndex: number;
  lightingMode: 'warm' | 'gallery' | 'nocturne';
  isIntroLoading?: boolean;
}

// Pre-allocated reusable math helpers at module scope to prevent GC in the animation loop
const _targetPos = new THREE.Vector3();
const _lookAtPos = new THREE.Vector3();
const _currentLookAt = new THREE.Vector3(0, 0.15, 0);
const _dummy = new THREE.Object3D();
const _nodeColor = new THREE.Color();

/**
 * Generates a high-contrast procedural PCB / Smith-Chart Impedance Grid & Copper Trace CanvasTexture
 * with zero external network dependencies.
 */
function createProceduralPCBGridTexture(size = 1024): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#050911';
    ctx.fillRect(0, 0, size, size);

    // Subtle radial electromagnetic field glow at center of substrate
    const radialGrad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.04,
      size / 2,
      size / 2,
      size * 0.48
    );
    radialGrad.addColorStop(0, 'rgba(14, 165, 233, 0.18)');
    radialGrad.addColorStop(0.5, 'rgba(245, 158, 11, 0.08)');
    radialGrad.addColorStop(1, 'rgba(5, 9, 17, 0)');
    ctx.fillStyle = radialGrad;
    ctx.fillRect(0, 0, size, size);

    // Millimetric RF substrate grid
    ctx.strokeStyle = 'rgba(20, 184, 166, 0.30)';
    ctx.lineWidth = 1.5;
    const step = size / 16;
    for (let i = 0; i <= 16; i++) {
      const p = i * step;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // Sub-grid fine division lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.lineWidth = 1;
    const subStep = size / 64;
    for (let i = 0; i <= 64; i++) {
      const p = i * subStep;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
    }

    // Concentric Smith-Chart impedance matching circles & reactance arcs
    const cx = size / 2;
    const cy = size / 2;
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.58)';
    ctx.lineWidth = 2.5;
    [0.14, 0.24, 0.35, 0.46].forEach((rRatio) => {
      ctx.beginPath();
      ctx.arc(cx, cy, size * rRatio, 0, Math.PI * 2);
      ctx.stroke();
    });

    // Off-center Smith chart constant-resistance circles
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.48)';
    ctx.lineWidth = 2;
    [0.12, 0.22, 0.32].forEach((rRatio) => {
      ctx.beginPath();
      ctx.arc(cx + size * (0.46 - rRatio), cy, size * rRatio, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx - size * (0.46 - rRatio), cy, size * rRatio, 0, Math.PI * 2);
      ctx.stroke();
    });

    // Differential pair microstrip copper traces & via pads
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 3;
    for (let k = 1; k < 16; k += 2) {
      const offset = k * step;
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset, size * 0.28);
      ctx.lineTo(offset + step * 0.75, size * 0.38);
      ctx.lineTo(offset + step * 0.75, size * 0.68);
      ctx.lineTo(offset, size * 0.78);
      ctx.lineTo(offset, size);
      ctx.stroke();

      // Gold & cyan via pads along trace knees
      ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
      [size * 0.28, size * 0.38, size * 0.68, size * 0.78].forEach((vy, idx) => {
        const vx = idx === 1 || idx === 2 ? offset + step * 0.75 : offset;
        ctx.beginPath();
        ctx.arc(vx, vy, 5, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  return texture;
}

/**
 * Generates a soft radial contact shadow CanvasTexture to ground 3D ECE waveguide props.
 */
function createRadialShadowTexture(size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.05,
      size / 2,
      size / 2,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(2, 6, 12, 0.78)');
    grad.addColorStop(0.55, 'rgba(2, 6, 12, 0.32)');
    grad.addColorStop(1, 'rgba(2, 6, 12, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export default function StudioScene3D({
  currentPageIndex,
  lightingMode,
  isIntroLoading = false,
}: StudioScene3DProps) {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const pageIndexRef = useRef<number>(isIntroLoading ? -1 : currentPageIndex);
  const lightingModeRef = useRef<'warm' | 'gallery' | 'nocturne'>(lightingMode);
  const isIntroRef = useRef<boolean>(isIntroLoading);

  useEffect(() => {
    isIntroRef.current = isIntroLoading;
    pageIndexRef.current = isIntroLoading ? -1 : currentPageIndex;
  }, [currentPageIndex, isIntroLoading]);

  useEffect(() => {
    lightingModeRef.current = lightingMode;
  }, [lightingMode]);

  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    // 1. Detect software WebGL (SwiftShader, llvmpipe, etc.)
    const isSoftwareGl = (() => {
      const probeCanvas = document.createElement('canvas');
      const gl = probeCanvas.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    // 2. Scene, Fog & Camera Setup (ECE Electromagnetic Wave Propagation & Current Conduction Lab)
    const scene = new THREE.Scene();
    const bgColor = new THREE.Color(0x060a12);
    scene.background = bgColor;
    scene.fog = new THREE.FogExp2(0x060a12, 0.024);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(1.3, 3.6, 8.6);
    camera.lookAt(0, 0.15, 0);

    // 3. Renderer & Color Pipeline
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: isSoftwareGl,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.32;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.appendChild(renderer.domElement);

    // 4. Studio Environment Map (RoomEnvironment + PMREMGenerator)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    // 5. Procedural PCB & Contact Shadow Textures
    const pcbGridTex = createProceduralPCBGridTexture(1024);
    pcbGridTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const contactShadowTex = createRadialShadowTexture(128);

    // 6. Composite 15-Part Procedural ECE Wave Propagation & Current Conduction Lab
    const eceLabGroup = new THREE.Group();
    eceLabGroup.position.set(0, -1.55, 0);
    scene.add(eceLabGroup);

    // Materials with calibrated roughness/metalness contrast & emissive glow
    const matSiliconSubstrate = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pcbGridTex,
      emissive: 0x0e2c3e,
      emissiveMap: pcbGridTex,
      emissiveIntensity: 1.0,
      roughness: 0.34,
      metalness: 0.42,
    });

    const matDarkDielectric = new THREE.MeshStandardMaterial({
      color: 0x111a26,
      roughness: 0.52,
      metalness: 0.32,
    });

    const matWaveguideFin = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x0a2438,
      emissiveIntensity: 0.75,
      roughness: 0.25,
      metalness: 0.78,
    });

    const matCopperTrace = new THREE.MeshPhysicalMaterial({
      color: 0xf59e42,
      emissive: 0x5c2804,
      emissiveIntensity: 0.48,
      roughness: 0.18,
      metalness: 0.92,
      clearcoat: 0.55,
    });

    const matGoldWaveguide = new THREE.MeshPhysicalMaterial({
      color: 0xfbbf24,
      emissive: 0x6b4004,
      emissiveIntensity: 0.52,
      roughness: 0.15,
      metalness: 0.94,
      clearcoat: 0.65,
    });

    const matElectricFieldGlow = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.3,
      roughness: 0.14,
      metalness: 0.1,
    });

    const matMagneticFieldGlow = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.2,
      roughness: 0.16,
      metalness: 0.15,
    });

    const matCurrentPulse = new THREE.MeshStandardMaterial({
      color: 0x5eead4,
      emissive: 0x14b8a6,
      emissiveIntensity: 2.9,
      roughness: 0.1,
    });

    // Part 1: Wide Circular RF Anechoic & Smith-Chart PCB Ground Plane (Slowly rotates)
    const floorGeo = new THREE.CylinderGeometry(12.6, 12.9, 0.22, 64);
    const floorMesh = new THREE.Mesh(floorGeo, matSiliconSubstrate);
    floorMesh.position.set(0, -0.15, 0);
    floorMesh.receiveShadow = true;
    eceLabGroup.add(floorMesh);

    // Part 2: Concentric Glowing Copper & Cyan Impedance Rings on Ground Plane
    const impedanceRingsGroup = new THREE.Group();
    eceLabGroup.add(impedanceRingsGroup);
    [3.8, 5.4, 7.2, 9.0].forEach((radius, idx) => {
      const ringGeo = new THREE.RingGeometry(radius - 0.045, radius + 0.045, 72);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMesh = new THREE.Mesh(
        ringGeo,
        idx % 2 === 0 ? matElectricFieldGlow : matMagneticFieldGlow
      );
      ringMesh.position.set(0, -0.02 + idx * 0.003, 0);
      impedanceRingsGroup.add(ringMesh);
    });

    // Part 3: Soft Radial Contact Shadow Disc beneath Central PCB Testbed
    const shadowGeo = new THREE.CircleGeometry(6.5, 36);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(0, 0.015, 0);
    eceLabGroup.add(shadowMesh);

    // Part 4: Main Wide High-Frequency RF PCB Testbed Slab
    const boardShape = new THREE.Shape();
    const bw = 6.2;
    const bd = 3.2;
    boardShape.moveTo(-bw, -bd);
    boardShape.lineTo(bw, -bd);
    boardShape.lineTo(bw, bd);
    boardShape.lineTo(-bw, bd);
    boardShape.closePath();

    const boardGeo = new THREE.ExtrudeGeometry(boardShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelSegments: 3,
      steps: 1,
      bevelSize: 0.05,
      bevelThickness: 0.05,
    });
    boardGeo.rotateX(Math.PI / 2);
    const boardMesh = new THREE.Mesh(boardGeo, matDarkDielectric);
    boardMesh.position.set(0, 0.36, 0);
    boardMesh.castShadow = true;
    boardMesh.receiveShadow = true;
    eceLabGroup.add(boardMesh);

    // Part 5: Top Etched Silicon & Smith-Chart Copper Substrate Plane
    const topSubstrateGeo = new THREE.BoxGeometry(12.1, 0.025, 6.1);
    const topSubstrateMesh = new THREE.Mesh(topSubstrateGeo, matSiliconSubstrate);
    topSubstrateMesh.position.set(0, 0.42, 0);
    topSubstrateMesh.receiveShadow = true;
    eceLabGroup.add(topSubstrateMesh);

    // Part 6: Glowing Perimeter Microstrip Transmission Busbar Frame
    const busFrameGroup = new THREE.Group();
    busFrameGroup.position.set(0, 0.445, 0);
    eceLabGroup.add(busFrameGroup);

    const busHGeo = new THREE.BoxGeometry(11.6, 0.035, 0.075);
    const busFront = new THREE.Mesh(busHGeo, matCopperTrace);
    busFront.position.set(0, 0, 2.75);
    busFrameGroup.add(busFront);

    const busBack = new THREE.Mesh(busHGeo, matCopperTrace);
    busBack.position.set(0, 0, -2.75);
    busFrameGroup.add(busBack);

    const busVGeo = new THREE.BoxGeometry(0.075, 0.035, 5.5);
    const busLeft = new THREE.Mesh(busVGeo, matCopperTrace);
    busLeft.position.set(-5.8, 0, 0);
    busFrameGroup.add(busLeft);

    const busRight = new THREE.Mesh(busVGeo, matCopperTrace);
    busRight.position.set(5.8, 0, 0);
    busFrameGroup.add(busRight);

    // Part 7 & 8: Twin High-Voltage Ceramic Standoff Insulator Columns (Left & Right Flanks)
    const insulatorPoints: THREE.Vector2[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const rib = Math.sin(t * Math.PI * 6) * 0.09;
      insulatorPoints.push(new THREE.Vector2(0.55 + rib, t * 0.4));
    }
    const insulatorGeo = new THREE.LatheGeometry(insulatorPoints, 24);
    const leftInsulator = new THREE.Mesh(insulatorGeo, matDarkDielectric);
    leftInsulator.position.set(-4.2, -0.02, 0);
    leftInsulator.castShadow = true;
    eceLabGroup.add(leftInsulator);

    const rightInsulator = new THREE.Mesh(insulatorGeo, matDarkDielectric);
    rightInsulator.position.set(4.2, -0.02, 0);
    rightInsulator.castShadow = true;
    eceLabGroup.add(rightInsulator);

    // Part 9: Left Flank Toroidal Copper Inductor Coil & Field Rings
    const toroidGroup = new THREE.Group();
    toroidGroup.position.set(-4.55, 1.05, 0.35);
    eceLabGroup.add(toroidGroup);

    const coreToroidGeo = new THREE.TorusGeometry(0.58, 0.16, 20, 48);
    coreToroidGeo.rotateX(Math.PI / 3);
    const coreToroid = new THREE.Mesh(coreToroidGeo, matCopperTrace);
    coreToroid.castShadow = true;
    toroidGroup.add(coreToroid);

    const innerFluxRingGeo = new THREE.TorusGeometry(0.58, 0.042, 14, 48);
    innerFluxRingGeo.rotateY(Math.PI / 3);
    const innerFluxRing = new THREE.Mesh(innerFluxRingGeo, matElectricFieldGlow);
    toroidGroup.add(innerFluxRing);

    const pedestalRingGeo = new THREE.CylinderGeometry(0.65, 0.72, 0.16, 28);
    const pedestalRing = new THREE.Mesh(pedestalRingGeo, matGoldWaveguide);
    pedestalRing.position.set(0, -0.52, 0);
    toroidGroup.add(pedestalRing);

    // Part 10: Right Flank Phased-Array Helical Dipole Antenna & RF Emitter Tower
    const antennaGroup = new THREE.Group();
    antennaGroup.position.set(4.55, 0.46, 0.35);
    eceLabGroup.add(antennaGroup);

    const antBaseGeo = new THREE.CylinderGeometry(0.56, 0.64, 0.18, 28);
    const antBase = new THREE.Mesh(antBaseGeo, matCopperTrace);
    antennaGroup.add(antBase);

    const antMastGeo = new THREE.CylinderGeometry(0.065, 0.065, 2.4, 16);
    const antMast = new THREE.Mesh(antMastGeo, matGoldWaveguide);
    antMast.position.set(0, 1.2, 0);
    antennaGroup.add(antMast);

    for (let dIdx = 0; dIdx < 4; dIdx++) {
      const span = 1.25 - dIdx * 0.22;
      const dipoleGeo = new THREE.CylinderGeometry(0.032, 0.032, span, 12);
      dipoleGeo.rotateZ(Math.PI / 2);
      const dipole = new THREE.Mesh(
        dipoleGeo,
        dIdx % 2 === 0 ? matCopperTrace : matElectricFieldGlow
      );
      dipole.position.set(0, 0.95 + dIdx * 0.42, 0);
      antennaGroup.add(dipole);
    }

    const emitterTipGeo = new THREE.OctahedronGeometry(0.22, 0);
    const emitterTip = new THREE.Mesh(emitterTipGeo, matCurrentPulse);
    emitterTip.position.set(0, 2.52, 0);
    antennaGroup.add(emitterTip);

    // Part 11: 3D Electromagnetic Transverse Wave Propagation (E-Field Cyan, B-Field Gold & Wave Crest Tips)
    const waveSamples = 56;
    const waveBarGeo = new THREE.CylinderGeometry(0.048, 0.048, 1.0, 12);

    const eFieldInstanced = new THREE.InstancedMesh(
      waveBarGeo,
      matElectricFieldGlow,
      waveSamples
    );
    eFieldInstanced.frustumCulled = false;
    eceLabGroup.add(eFieldInstanced);

    const bFieldInstanced = new THREE.InstancedMesh(
      waveBarGeo,
      matMagneticFieldGlow,
      waveSamples
    );
    bFieldInstanced.frustumCulled = false;
    eceLabGroup.add(bFieldInstanced);

    // Wave Envelope Crest Spheres riding the E-field and B-field tips for smooth continuous wave ribbon feel
    const waveTipGeo = new THREE.SphereGeometry(0.072, 10, 10);
    const waveTipInstanced = new THREE.InstancedMesh(
      waveTipGeo,
      matCurrentPulse,
      waveSamples * 2
    );
    waveTipInstanced.frustumCulled = false;
    eceLabGroup.add(waveTipInstanced);

    // Glowing Propagation Axis Spine (k-vector axis)
    const axisGeo = new THREE.CylinderGeometry(0.025, 0.025, 15.6, 12);
    axisGeo.rotateZ(Math.PI / 2);
    const axisMesh = new THREE.Mesh(axisGeo, matCopperTrace);
    axisMesh.position.set(0, 2.15, -1.65);
    eceLabGroup.add(axisMesh);

    // Part 12: Conduction Current Charge-Carrier Pulse Packets Flowing Slowly Along PCB Microstrip Loops
    const currentPacketCount = 48;
    const packetGeo = new THREE.SphereGeometry(0.11, 14, 14);
    const currentInstanced = new THREE.InstancedMesh(
      packetGeo,
      matCurrentPulse,
      currentPacketCount
    );
    currentInstanced.frustumCulled = false;
    eceLabGroup.add(currentInstanced);

    // Part 13: Background Semicircular Array of 32 RF Resonator Waveguide Fins (Slow Harmonic Standing Wave)
    const finCount = 32;
    const finGeo = new THREE.BoxGeometry(0.24, 4.6, 0.36);
    const finInstanced = new THREE.InstancedMesh(finGeo, matWaveguideFin, finCount);
    finInstanced.castShadow = !isSoftwareGl;
    finInstanced.receiveShadow = true;
    finInstanced.frustumCulled = false;
    eceLabGroup.add(finInstanced);

    // Part 14: 64 Slow-Drifting Ambient Electromagnetic Field Nodes in 3D Volume for Deep Atmospheric Parallax
    const ambientNodeCount = 64;
    const ambientNodeGeo = new THREE.SphereGeometry(0.055, 10, 10);
    const ambientFieldInstanced = new THREE.InstancedMesh(
      ambientNodeGeo,
      matElectricFieldGlow,
      ambientNodeCount
    );
    ambientFieldInstanced.frustumCulled = false;
    eceLabGroup.add(ambientFieldInstanced);

    // Part 15: Sculptural 3D Smith-Chart Electromagnetic Gyroscope (Animates during Intro Preloader)
    const loaderSculpture = new THREE.Group();
    loaderSculpture.position.set(0, 1.75, 0);
    eceLabGroup.add(loaderSculpture);

    const outerRingGeo = new THREE.TorusGeometry(0.92, 0.032, 16, 64);
    const outerRing = new THREE.Mesh(outerRingGeo, matGoldWaveguide);
    loaderSculpture.add(outerRing);

    const innerRingGeo = new THREE.TorusGeometry(0.64, 0.026, 16, 48);
    const innerRing = new THREE.Mesh(innerRingGeo, matElectricFieldGlow);
    innerRing.rotation.y = Math.PI / 3;
    loaderSculpture.add(innerRing);

    const coreOctaGeo = new THREE.OctahedronGeometry(0.28, 0);
    const coreOcta = new THREE.Mesh(coreOctaGeo, matCurrentPulse);
    loaderSculpture.add(coreOcta);

    // 7. Studio 3-Point Lighting Rig (Warm Copper Key + Cool Cyan Hemisphere Fill + Rim Light)
    const hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x162234, 1.38);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff3e0, 2.85);
    keyLight.position.set(4.5, 8.0, 5.0);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 1.0;
    keyLight.shadow.camera.far = 22.0;
    const d = 7.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.9);
    rimLight.position.set(-6.0, 5.0, -5.5);
    scene.add(rimLight);

    const pulsePointLight = new THREE.PointLight(0x14b8a6, 3.2, 14.0);
    pulsePointLight.position.set(0, 1.8, 2.0);
    scene.add(pulsePointLight);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // 8. Slow, Cinematic Wave Propagation & Current Conduction Loop
    let frameId = 0;
    let currentAzimuth = isIntroRef.current ? -0.58 : 0.15;
    let currentElevation = isIntroRef.current ? 0.56 : 0.42;
    let currentDistance = isIntroRef.current ? 10.4 : 8.8;
    let sculptureScale = isIntroRef.current ? 1.0 : 0.001;
    let lastTime = performance.now();

    function applyLightingPreset(mode: 'warm' | 'gallery' | 'nocturne') {
      if (mode === 'warm') {
        keyLight.color.setHex(0xfff0dd);
        keyLight.intensity = 2.85;
        hemiLight.intensity = 1.38;
        pulsePointLight.color.setHex(0x14b8a6);
        pulsePointLight.intensity = 3.2;
        bgColor.setHex(0x060b14);
      } else if (mode === 'gallery') {
        keyLight.color.setHex(0xffffff);
        keyLight.intensity = 3.2;
        hemiLight.intensity = 1.65;
        pulsePointLight.color.setHex(0x38bdf8);
        pulsePointLight.intensity = 2.8;
        bgColor.setHex(0x0b1524);
      } else {
        keyLight.color.setHex(0x7dd3fc);
        keyLight.intensity = 1.85;
        hemiLight.intensity = 0.95;
        pulsePointLight.color.setHex(0xf59e0b);
        pulsePointLight.intensity = 3.6;
        bgColor.setHex(0x04070d);
      }
      scene.background = bgColor;
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.copy(bgColor);
      }
    }

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function updateECEWavesAndCurrents(elapsedSec: number) {
      // A. Slow-Motion Transverse EM Wave (E-field vertical cyan + B-field horizontal gold + crest nodes)
      const waveSpanX = 15.0;
      const startX = -waveSpanX / 2;
      const kWave = 1.12; // Spatial wave number
      const omega = 0.68; // Slow, meditative angular frequency
      const waveAxisY = 2.15;
      const waveAxisZ = -1.65;

      for (let i = 0; i < waveSamples; i++) {
        const t = i / (waveSamples - 1);
        const x = startX + t * waveSpanX;
        const phase = kWave * x - omega * elapsedSec;
        const amp = Math.sin(phase);
        const barLen = Math.max(0.12, Math.abs(amp) * 1.38);

        // E-Field Vector (Vertical Y oscillation)
        _dummy.position.set(x, waveAxisY + (amp * 1.38) / 2, waveAxisZ);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, barLen, 1);
        _dummy.updateMatrix();
        eFieldInstanced.setMatrixAt(i, _dummy.matrix);

        // E-Field Crest Tip Sphere
        _dummy.position.set(x, waveAxisY + amp * 1.38, waveAxisZ);
        _dummy.scale.setScalar(0.85 + 0.3 * Math.abs(amp));
        _dummy.updateMatrix();
        waveTipInstanced.setMatrixAt(i * 2, _dummy.matrix);

        // B-Field Vector (Orthogonal Horizontal Z oscillation)
        _dummy.position.set(x, waveAxisY, waveAxisZ + (amp * 1.38) / 2);
        _dummy.rotation.set(Math.PI / 2, 0, 0);
        _dummy.scale.set(1, barLen, 1);
        _dummy.updateMatrix();
        bFieldInstanced.setMatrixAt(i, _dummy.matrix);

        // B-Field Crest Tip Sphere
        _dummy.position.set(x, waveAxisY, waveAxisZ + amp * 1.38);
        _dummy.scale.setScalar(0.85 + 0.3 * Math.abs(amp));
        _dummy.updateMatrix();
        waveTipInstanced.setMatrixAt(i * 2 + 1, _dummy.matrix);
      }
      eFieldInstanced.instanceMatrix.needsUpdate = true;
      bFieldInstanced.instanceMatrix.needsUpdate = true;
      waveTipInstanced.instanceMatrix.needsUpdate = true;

      // B. Slow Conduction Current Charge Packets Flowing Around Outer Busbar & Circular Ground Loops
      const rx = 5.8;
      const rz = 2.75;
      for (let i = 0; i < currentPacketCount; i++) {
        if (i < 28) {
          // Outer rectangular PCB microstrip busbar current loop (slow drift)
          const prog = ((i / 28) + elapsedSec * 0.032) % 1;
          let px = 0;
          let pz = 0;
          if (prog < 0.25) {
            const u = prog / 0.25;
            px = -rx + u * (2 * rx);
            pz = rz;
          } else if (prog < 0.5) {
            const u = (prog - 0.25) / 0.25;
            px = rx;
            pz = rz - u * (2 * rz);
          } else if (prog < 0.75) {
            const u = (prog - 0.5) / 0.25;
            px = rx - u * (2 * rx);
            pz = -rz;
          } else {
            const u = (prog - 0.75) / 0.25;
            px = -rx;
            pz = -rz + u * (2 * rz);
          }

          const pulseScale = 0.88 + 0.28 * Math.sin(elapsedSec * 1.6 + i);
          _dummy.position.set(px, 0.5, pz);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.setScalar(pulseScale);
          _dummy.updateMatrix();
          currentInstanced.setMatrixAt(i, _dummy.matrix);
        } else {
          // Circular Smith-Chart ground plane current loop (radius 5.4, slow angular drift)
          const ringIdx = i - 28;
          const angle = (ringIdx / 20) * Math.PI * 2 - elapsedSec * 0.18;
          const rad = 5.4;
          _dummy.position.set(Math.cos(angle) * rad, 0.08, Math.sin(angle) * rad);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.setScalar(0.95 + 0.22 * Math.cos(elapsedSec * 1.4 + ringIdx));
          _dummy.updateMatrix();
          currentInstanced.setMatrixAt(i, _dummy.matrix);
        }
      }
      currentInstanced.instanceMatrix.needsUpdate = true;

      // C. Slow Background Semicircular Waveguide Resonator Array (Harmonic Standing-Wave Spectrum)
      for (let i = 0; i < finCount; i++) {
        const angle = Math.PI + (i / (finCount - 1)) * Math.PI;
        const radius = 8.4;
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius * 0.75 - 1.1;
        const harmonic =
          0.76 +
          0.28 * Math.sin(i * 0.42 - elapsedSec * 0.55) +
          0.12 * Math.cos(i * 0.85 + elapsedSec * 0.38);

        _dummy.position.set(x, 2.0 * harmonic, z);
        _dummy.rotation.set(0, -angle + Math.PI / 2, 0);
        _dummy.scale.set(1, harmonic, 1);
        _dummy.updateMatrix();
        finInstanced.setMatrixAt(i, _dummy.matrix);

        _nodeColor.setHSL(0.54 - harmonic * 0.12, 0.88, 0.38 + harmonic * 0.2);
        finInstanced.setColorAt(i, _nodeColor);
      }
      finInstanced.instanceMatrix.needsUpdate = true;
      if (finInstanced.instanceColor) finInstanced.instanceColor.needsUpdate = true;

      // D. Slow Ambient Electromagnetic Field Micro-Nodes Drifting in 3D Volume
      for (let i = 0; i < ambientNodeCount; i++) {
        const orbitAngle = (i * 2.39996) + elapsedSec * (0.04 + (i % 5) * 0.008);
        const orbitRadius = 3.2 + (i % 9) * 0.72;
        const verticalWave =
          0.45 +
          ((i * 0.37) % 3.2) +
          Math.sin(elapsedSec * 0.45 + i * 0.7) * 0.35;

        _dummy.position.set(
          Math.cos(orbitAngle) * orbitRadius,
          verticalWave,
          Math.sin(orbitAngle) * (orbitRadius * 0.65) - 0.5
        );
        _dummy.rotation.set(0, 0, 0);
        const s = 0.65 + 0.45 * Math.sin(elapsedSec * 0.9 + i);
        _dummy.scale.setScalar(s);
        _dummy.updateMatrix();
        ambientFieldInstanced.setMatrixAt(i, _dummy.matrix);
      }
      ambientFieldInstanced.instanceMatrix.needsUpdate = true;

      // E. Slow Precision Rotation of Ground Plane, Toroid Inductor, Flux Ring & Antenna Emitter Tip
      floorMesh.rotation.y = elapsedSec * 0.025;
      impedanceRingsGroup.rotation.y = -elapsedSec * 0.035;
      coreToroid.rotation.z = elapsedSec * 0.18;
      innerFluxRing.rotation.x = -elapsedSec * 0.28;
      emitterTip.rotation.y = elapsedSec * 0.35;
      emitterTip.position.y = 2.52 + Math.sin(elapsedSec * 1.1) * 0.06;
    }

    function tick() {
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      const elapsedSec = now * 0.001;

      applyLightingPreset(lightingModeRef.current);
      updateECEWavesAndCurrents(elapsedSec);

      const baseTarget = getCameraTargetForPage(pageIndexRef.current);
      // Add ultra-slow ambient orbital breathing so the whole 3D background moves gently
      const breathAzimuth = baseTarget.azimuth + Math.sin(elapsedSec * 0.16) * 0.055;
      const breathElevation = baseTarget.elevation + Math.cos(elapsedSec * 0.12) * 0.022;
      const breathDistance = baseTarget.distance + Math.sin(elapsedSec * 0.14) * 0.14;

      const factor = isSoftwareGl ? 1 : 1 - Math.exp(-3.5 * Math.max(dt, 0.016));

      currentAzimuth += (breathAzimuth - currentAzimuth) * factor;
      currentElevation += (breathElevation - currentElevation) * factor;
      currentDistance += (breathDistance - currentDistance) * factor;

      // Animate 3D Smith-Chart Astrolabe Sculpture during Intro Preloader
      const targetSculptureScale = isIntroRef.current ? 1.0 : 0.001;
      sculptureScale += (targetSculptureScale - sculptureScale) * factor;
      loaderSculpture.scale.setScalar(Math.max(0.001, sculptureScale));
      loaderSculpture.visible = sculptureScale > 0.01;
      if (loaderSculpture.visible) {
        outerRing.rotation.y = elapsedSec * 0.45;
        outerRing.rotation.x = Math.sin(elapsedSec * 0.35) * 0.4;
        innerRing.rotation.x = elapsedSec * 0.65;
        innerRing.rotation.z = elapsedSec * 0.4;
        coreOcta.rotation.y = -elapsedSec * 0.75;
        coreOcta.position.y = Math.sin(elapsedSec * 1.1) * 0.06;
      }

      const horizDist = currentDistance * Math.cos(currentElevation);
      _targetPos.set(
        Math.sin(currentAzimuth) * horizDist,
        Math.sin(currentElevation) * currentDistance,
        Math.cos(currentAzimuth) * horizDist
      );

      camera.position.copy(_targetPos);
      _lookAtPos.set(0, baseTarget.focusY, 0);
      _currentLookAt.lerp(_lookAtPos, factor);
      camera.lookAt(_currentLookAt);

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.render(scene, camera);
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      pcbGridTex.dispose();
      contactShadowTex.dispose();
      envTexture.dispose();
      renderer.dispose();
      if (renderer.domElement && renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={canvasMountRef}
      data-testid="three-studio-canvas"
      aria-hidden="true"
      className="fixed inset-0 w-screen h-screen pointer-events-none z-0"
    />
  );
}
