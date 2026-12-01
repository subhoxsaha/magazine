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

    // 2. Transparent Scene Setup (Layers cleanly over the Circuit Tree & IC Trace Background)
    const scene = new THREE.Scene();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(1.3, 2.2, 8.6);
    camera.lookAt(0, 0.15, 0);

    // 3. Transparent WebGLRenderer Pipeline
    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: isSoftwareGl,
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);

    container.appendChild(renderer.domElement);

    // 4. Studio Environment Map
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    // 5. Delicate 3D Circuit Via Nodes Wave Group behind the Magazine (Centered so it never obscures Top-Right IC)
    const waveGroup = new THREE.Group();
    waveGroup.position.set(-0.6, -0.1, -1.2);
    scene.add(waveGroup);

    const matPrimaryTrace = new THREE.MeshStandardMaterial({
      color: 0x181b20,
      roughness: 0.25,
      metalness: 0.6,
    });

    const matViaNode = new THREE.MeshStandardMaterial({
      color: 0x111318,
      roughness: 0.2,
      metalness: 0.7,
    });

    // Fine 3D Circuit Trace Stems & Via Nodes
    const waveSamples = 48;
    const waveBarGeo = new THREE.CylinderGeometry(0.012, 0.012, 1.0, 8);

    const eFieldInstanced = new THREE.InstancedMesh(
      waveBarGeo,
      matPrimaryTrace,
      waveSamples
    );
    eFieldInstanced.frustumCulled = false;
    waveGroup.add(eFieldInstanced);

    const waveTipGeo = new THREE.SphereGeometry(0.036, 10, 10);
    const waveTipInstanced = new THREE.InstancedMesh(
      waveTipGeo,
      matViaNode,
      waveSamples
    );
    waveTipInstanced.frustumCulled = false;
    waveGroup.add(waveTipInstanced);

    // 6. Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x334155, 1.4);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 2.2);
    keyLight.position.set(4.5, 7.0, 5.0);
    scene.add(keyLight);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // 7. Slow Wave Propagation Loop
    let frameId = 0;
    let currentAzimuth = isIntroRef.current ? -0.48 : 0.15;
    let currentElevation = isIntroRef.current ? 0.36 : 0.24;
    let currentDistance = isIntroRef.current ? 10.0 : 8.6;
    let lastTime = performance.now();

    function applyLightingPreset(mode: 'warm' | 'gallery' | 'nocturne') {
      if (mode === 'nocturne') {
        matPrimaryTrace.color.setHex(0x38bdf8);
        matPrimaryTrace.emissive.setHex(0x0284c7);
        matPrimaryTrace.emissiveIntensity = 1.4;

        matViaNode.color.setHex(0xfbbf24);
        matViaNode.emissive.setHex(0xd97706);
        matViaNode.emissiveIntensity = 1.8;
      } else {
        matPrimaryTrace.color.setHex(0x111318);
        matPrimaryTrace.emissive.setHex(0x000000);
        matPrimaryTrace.emissiveIntensity = 0;

        matViaNode.color.setHex(0x111318);
        matViaNode.emissive.setHex(0x000000);
        matViaNode.emissiveIntensity = 0;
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

    function updateDynamicWave(elapsedSec: number) {
      const waveSpanX = 11.2;
      const startX = -waveSpanX / 2;
      const kWave = 0.95;
      const omega = 0.55;
      const maxAmplitude = 0.95;

      for (let i = 0; i < waveSamples; i++) {
        const t = i / (waveSamples - 1);
        const x = startX + t * waveSpanX;
        const phase = kWave * x - omega * elapsedSec;
        const amp = Math.sin(phase);
        const barLen = Math.max(0.05, Math.abs(amp) * maxAmplitude);

        _dummy.position.set(x, (amp * maxAmplitude) / 2, 0);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, barLen, 1);
        _dummy.updateMatrix();
        eFieldInstanced.setMatrixAt(i, _dummy.matrix);

        _dummy.position.set(x, amp * maxAmplitude, 0);
        _dummy.scale.setScalar(0.85 + 0.25 * Math.abs(amp));
        _dummy.updateMatrix();
        waveTipInstanced.setMatrixAt(i, _dummy.matrix);
      }

      eFieldInstanced.instanceMatrix.needsUpdate = true;
      waveTipInstanced.instanceMatrix.needsUpdate = true;
    }

    function tick() {
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      const elapsedSec = now * 0.001;

      applyLightingPreset(lightingModeRef.current);
      updateDynamicWave(elapsedSec);

      const baseTarget = getCameraTargetForPage(pageIndexRef.current);
      const breathAzimuth = baseTarget.azimuth + Math.sin(elapsedSec * 0.16) * 0.05;
      const breathElevation = baseTarget.elevation * 0.62 + Math.cos(elapsedSec * 0.12) * 0.02;
      const breathDistance = baseTarget.distance + Math.sin(elapsedSec * 0.14) * 0.14;

      const factor = isSoftwareGl ? 1 : 1 - Math.exp(-3.5 * Math.max(dt, 0.016));

      currentAzimuth += (breathAzimuth - currentAzimuth) * factor;
      currentElevation += (breathElevation - currentElevation) * factor;
      currentDistance += (breathDistance - currentDistance) * factor;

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
      className={`fixed inset-0 w-screen h-screen pointer-events-none z-[1] transition-opacity duration-1000 ${
        isIntroLoading
          ? 'opacity-0'
          : lightingMode === 'nocturne'
          ? 'opacity-65'
          : 'opacity-18'
      }`}
    />
  );
}
