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

    // 2. Clean Deep Space Scene, Fog & Camera Setup (Pure Dynamic Wave Only)
    const scene = new THREE.Scene();
    const bgColor = new THREE.Color(0x05080f);
    scene.background = bgColor;
    scene.fog = new THREE.FogExp2(0x05080f, 0.022);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(1.3, 2.2, 8.6);
    camera.lookAt(0, 0.15, 0);

    // 3. Renderer & Color Pipeline
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: isSoftwareGl,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);

    container.appendChild(renderer.domElement);

    // 4. Studio Environment Map for Metallic & Emissive Specular Highlights
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    // 5. Pure 3D Dynamic Electromagnetic Wave Group (All circuit sheets, floors, and props removed)
    const waveGroup = new THREE.Group();
    waveGroup.position.set(0, 0.1, -0.6);
    scene.add(waveGroup);

    const matElectricFieldGlow = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.2,
      roughness: 0.15,
      metalness: 0.15,
    });

    const matMagneticFieldGlow = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.1,
      roughness: 0.16,
      metalness: 0.2,
    });

    const matCrestNode = new THREE.MeshStandardMaterial({
      color: 0x99f6e4,
      emissive: 0x14b8a6,
      emissiveIntensity: 2.8,
      roughness: 0.1,
    });

    const matAxisSpine = new THREE.MeshPhysicalMaterial({
      color: 0xf59e42,
      emissive: 0x7c2d12,
      emissiveIntensity: 0.6,
      roughness: 0.2,
      metalness: 0.9,
      clearcoat: 0.5,
    });

    // High-density 3D Transverse Electromagnetic Wave (Orthogonal E-Field Cyan & B-Field Gold Vectors)
    const waveSamples = 88;
    const waveBarGeo = new THREE.CylinderGeometry(0.036, 0.036, 1.0, 12);

    const eFieldInstanced = new THREE.InstancedMesh(
      waveBarGeo,
      matElectricFieldGlow,
      waveSamples
    );
    eFieldInstanced.frustumCulled = false;
    waveGroup.add(eFieldInstanced);

    const bFieldInstanced = new THREE.InstancedMesh(
      waveBarGeo,
      matMagneticFieldGlow,
      waveSamples
    );
    bFieldInstanced.frustumCulled = false;
    waveGroup.add(bFieldInstanced);

    // Smooth Wave Envelope Crest Spheres riding the tips of E-Field and B-Field vectors
    const waveTipGeo = new THREE.SphereGeometry(0.062, 12, 12);
    const waveTipInstanced = new THREE.InstancedMesh(
      waveTipGeo,
      matCrestNode,
      waveSamples * 2
    );
    waveTipInstanced.frustumCulled = false;
    waveGroup.add(waveTipInstanced);

    // Central Propagation Axis Spine (k-vector axis)
    const axisGeo = new THREE.CylinderGeometry(0.02, 0.02, 18.4, 12);
    axisGeo.rotateZ(Math.PI / 2);
    const axisMesh = new THREE.Mesh(axisGeo, matAxisSpine);
    axisMesh.position.set(0, 0, 0);
    waveGroup.add(axisMesh);

    // 6. Clean 3-Point Lighting Rig for the Dynamic Wave
    const hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x09101d, 1.25);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff3e0, 2.4);
    keyLight.position.set(4.5, 7.0, 5.0);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.8);
    rimLight.position.set(-6.0, 4.5, -5.0);
    scene.add(rimLight);

    const pulsePointLight = new THREE.PointLight(0x14b8a6, 2.8, 14.0);
    pulsePointLight.position.set(0, 1.2, 2.2);
    scene.add(pulsePointLight);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // 7. Slow, Meditative Wave Propagation Loop
    let frameId = 0;
    let currentAzimuth = isIntroRef.current ? -0.48 : 0.15;
    let currentElevation = isIntroRef.current ? 0.36 : 0.24;
    let currentDistance = isIntroRef.current ? 10.0 : 8.6;
    let lastTime = performance.now();

    function applyLightingPreset(mode: 'warm' | 'gallery' | 'nocturne') {
      if (mode === 'warm') {
        keyLight.color.setHex(0xfff0dd);
        keyLight.intensity = 2.4;
        hemiLight.intensity = 1.25;
        pulsePointLight.color.setHex(0x14b8a6);
        pulsePointLight.intensity = 2.8;
        bgColor.setHex(0x05080f);
      } else if (mode === 'gallery') {
        keyLight.color.setHex(0xffffff);
        keyLight.intensity = 2.8;
        hemiLight.intensity = 1.5;
        pulsePointLight.color.setHex(0x38bdf8);
        pulsePointLight.intensity = 2.5;
        bgColor.setHex(0x09111e);
      } else {
        keyLight.color.setHex(0x7dd3fc);
        keyLight.intensity = 1.7;
        hemiLight.intensity = 0.9;
        pulsePointLight.color.setHex(0xf59e0b);
        pulsePointLight.intensity = 3.2;
        bgColor.setHex(0x03050a);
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

    function updateDynamicWave(elapsedSec: number) {
      const waveSpanX = 18.0;
      const startX = -waveSpanX / 2;
      const kWave = 0.95; // Spatial wave number
      const omega = 0.65; // Slow, smooth propagation speed
      const maxAmplitude = 1.65;

      for (let i = 0; i < waveSamples; i++) {
        const t = i / (waveSamples - 1);
        const x = startX + t * waveSpanX;
        const phase = kWave * x - omega * elapsedSec;
        const amp = Math.sin(phase);
        const cosAmp = Math.cos(phase * 0.5 + elapsedSec * 0.2);
        const modulatedAmp = amp * (0.88 + 0.12 * cosAmp);
        const barLen = Math.max(0.08, Math.abs(modulatedAmp) * maxAmplitude);

        // E-Field Vector (Vertical Y oscillation)
        _dummy.position.set(x, (modulatedAmp * maxAmplitude) / 2, 0);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, barLen, 1);
        _dummy.updateMatrix();
        eFieldInstanced.setMatrixAt(i, _dummy.matrix);

        // E-Field Crest Tip Sphere
        _dummy.position.set(x, modulatedAmp * maxAmplitude, 0);
        _dummy.scale.setScalar(0.82 + 0.32 * Math.abs(modulatedAmp));
        _dummy.updateMatrix();
        waveTipInstanced.setMatrixAt(i * 2, _dummy.matrix);

        // B-Field Vector (Orthogonal Horizontal Z oscillation)
        _dummy.position.set(x, 0, (modulatedAmp * maxAmplitude) / 2);
        _dummy.rotation.set(Math.PI / 2, 0, 0);
        _dummy.scale.set(1, barLen, 1);
        _dummy.updateMatrix();
        bFieldInstanced.setMatrixAt(i, _dummy.matrix);

        // B-Field Crest Tip Sphere
        _dummy.position.set(x, 0, modulatedAmp * maxAmplitude);
        _dummy.scale.setScalar(0.82 + 0.32 * Math.abs(modulatedAmp));
        _dummy.updateMatrix();
        waveTipInstanced.setMatrixAt(i * 2 + 1, _dummy.matrix);
      }

      eFieldInstanced.instanceMatrix.needsUpdate = true;
      bFieldInstanced.instanceMatrix.needsUpdate = true;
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
      // Gentle, slow orbital camera breathing around the dynamic wave
      const breathAzimuth = baseTarget.azimuth + Math.sin(elapsedSec * 0.16) * 0.05;
      const breathElevation = (baseTarget.elevation * 0.62) + Math.cos(elapsedSec * 0.12) * 0.02;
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
      className="fixed inset-0 w-screen h-screen pointer-events-none z-0"
    />
  );
}
