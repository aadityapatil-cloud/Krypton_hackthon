'use client';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';

const LAYERS = [
  {
    num: '01',
    name: 'Upload',
    color: '#D99A2B',
    desc: 'File or pasted text enters.',
    detail: 'Ingests PDF, XML, JSON, DOC/DOCX, TXT, or CSV files and splits the sample document into 36 inspectable blocks (demo data).',
  },
  {
    num: '02',
    name: 'Preprocessing',
    color: '#7C8496',
    desc: 'Text is extracted, cleaned and tokenized.',
    detail: 'Normalizes whitespace, strips formatting artifacts, and aligns tokens into neat structured rows.',
  },
  {
    num: '03',
    name: 'PII Detection',
    color: '#0F9D8A',
    desc: 'Regex and DistilBERT find personal data.',
    detail: 'Sweeps the document with pattern rules and DistilBERT NER to flag personal identifiers.',
  },
  {
    num: '04',
    name: 'Risk & Review',
    color: '#1C86C8',
    desc: 'Risk is scored and the user reviews.',
    detail: 'Pauses for human-in-the-loop control: click any glowing cube to reject a false positive before redaction.',
  },
  {
    num: '05',
    name: 'Redaction',
    color: '#6D3FC4',
    desc: 'PII is replaced, masked or pseudonymised.',
    detail: 'Flips approved PII blocks into dark masked placeholders while preserving rejected and non-PII text.',
  },
  {
    num: '06',
    name: 'Verification & Report',
    color: '#24459A',
    desc: 'Output is re-scanned and reported.',
    detail: 'Runs a second-pass verification scan to surface any remaining exposure before export (demo data).',
  },
];

const INITIAL_PII_INDICES = [7, 14, 16, 22, 28];
const MISSED_PII_INDEX = 25;

export default function Pipeline3D() {
  const rootRef = useRef(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const q = (sel) => root.querySelector(sel);

    const canvasWrap = q('#canvas-wrap');
    const canvas = q('#three-canvas');
    const connectorSvg = q('#connector-svg');
    const labelsLayer = q('#labels-layer');
    const mobileLabelsList = q('#mobile-labels-list');

    const stepCaptionDot = q('#step-caption-dot');
    const stepCaptionText = q('#step-caption-text');
    const reviewBanner = q('#review-banner');
    const reviewStatusText = q('#review-status-text');
    const needsReviewTag = q('#needs-review-tag');
    const slabDetailText = q('#slab-detail-text');

    const reportCard = q('#report-card');
    const repMasked = q('#rep-masked');
    const repRejected = q('#rep-rejected');
    const repMissed = q('#rep-missed');
    const repStatusBadge = q('#rep-status-badge');
    const repNote = q('#rep-note');

    const btnStart = q('#btn-start');
    const btnPause = q('#btn-pause');
    const btnPrev = q('#btn-prev');
    const btnNext = q('#btn-next');
    const btnReset = q('#btn-reset');
    const btnApprove = q('#btn-approve');
    const btnSendReview = q('#btn-send-review');

    // Clear previous dynamic children on React StrictMode remount
    connectorSvg.innerHTML = '';
    labelsLayer.innerHTML = '';
    mobileLabelsList.innerHTML = '';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0B0F1A');

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 120);
    camera.position.set(18, 14.5, 18);

    scene.add(new THREE.AmbientLight(0xdbeafe, 1.05));
    const dirLight1 = new THREE.DirectionalLight(0xffffff, 1.35);
    dirLight1.position.set(12, 24, 14);
    scene.add(dirLight1);
    const dirLight2 = new THREE.DirectionalLight(0x93c5fd, 0.55);
    dirLight2.position.set(-14, 6, -10);
    scene.add(dirLight2);

    const SLAB_W = 6.2;
    const SLAB_D = 5.4;
    const SLAB_H = 0.16;
    const SLAB_GAP = 2.45;
    const TOP_Y = ((LAYERS.length - 1) * SLAB_GAP) / 2;

    const slabs = [];
    const slabMeshes = [];

    LAYERS.forEach((layer, idx) => {
      const baseY = TOP_Y - idx * SLAB_GAP;
      const group = new THREE.Group();
      group.position.set(0, baseY, 0);

      const colorObj = new THREE.Color(layer.color);
      const geo = new THREE.BoxGeometry(SLAB_W, SLAB_H, SLAB_D);
      const mat = new THREE.MeshPhysicalMaterial({
        color: colorObj,
        transparent: true,
        opacity: 0.22,
        roughness: 0.25,
        metalness: 0.05,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData = { type: 'slab', layerIndex: idx };
      group.add(mesh);
      slabMeshes.push(mesh);

      const edgesGeo = new THREE.EdgesGeometry(geo);
      const edgesMat = new THREE.LineBasicMaterial({
        color: colorObj.clone().lerp(new THREE.Color('#ffffff'), 0.42),
        transparent: true,
        opacity: 0.8,
      });
      group.add(new THREE.LineSegments(edgesGeo, edgesMat));

      scene.add(group);
      slabs.push({ idx, baseY, currentY: baseY, targetY: baseY, group, mesh, mat, edgesMat, color: colorObj });
    });

    const CUBE_SIZE = 0.56;
    const CUBE_H = 0.42;
    const GRID_STEP = 0.80;
    const CUBE_BASE_COLOR = new THREE.Color('#475569');
    const CUBE_CLEAN_COLOR = new THREE.Color('#64748B');
    const CUBE_PII_COLOR = new THREE.Color('#14B8A6');
    const CUBE_PII_EMISSIVE = new THREE.Color('#0F9D8A');
    const CUBE_MASKED_COLOR = new THREE.Color('#0F172A');
    const CUBE_MASKED_EMISSIVE = new THREE.Color('#3B1D7A');
    const CUBE_SAFE_COLOR = new THREE.Color('#22C55E');
    const CUBE_AMBER_COLOR = new THREE.Color('#F59E0B');
    const CUBE_AMBER_EMISSIVE = new THREE.Color('#B45309');

    const cubeGeo = new THREE.BoxGeometry(CUBE_SIZE, CUBE_H, CUBE_SIZE);
    const cubeEdgesGeo = new THREE.EdgesGeometry(cubeGeo);

    const cubes = [];
    const cubeMeshes = [];

    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 6; col++) {
        const index = row * 6 + col;
        const gx = (col - 2.5) * GRID_STEP;
        const gz = (row - 2.5) * GRID_STEP;
        const jitterX = ((index * 17) % 7 - 3) * 0.035;
        const jitterZ = ((index * 23) % 7 - 3) * 0.035;

        const mat = new THREE.MeshStandardMaterial({
          color: CUBE_BASE_COLOR.clone(),
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0,
          roughness: 0.42,
          metalness: 0.08,
          transparent: true,
          opacity: 1,
        });

        const mesh = new THREE.Mesh(cubeGeo, mat);
        mesh.userData = { type: 'cube', cubeIndex: index };

        const rimMat = new THREE.LineBasicMaterial({
          color: 0x94a3b8,
          transparent: true,
          opacity: 0.18,
        });
        mesh.add(new THREE.LineSegments(cubeEdgesGeo, rimMat));

        scene.add(mesh);
        cubeMeshes.push(mesh);

        cubes.push({
          index, row, col, gx, gz, jitterX, jitterZ, mesh, mat, rimMat,
          isInitialPII: INITIAL_PII_INDICES.includes(index),
          isMissedPII: index === MISSED_PII_INDEX,
          rejected: false,
          masked: false,
          startPos: new THREE.Vector3(gx + jitterX, slabs[0].baseY + 0.3, gz + jitterZ),
          targetPos: new THREE.Vector3(gx + jitterX, slabs[0].baseY + 0.3, gz + jitterZ),
          startRotX: 0, targetRotX: 0,
          startColor: CUBE_BASE_COLOR.clone(), targetColor: CUBE_BASE_COLOR.clone(),
          startEmissive: new THREE.Color(0x000000), targetEmissive: new THREE.Color(0x000000),
          startEmissiveInt: 0, targetEmissiveInt: 0,
          dropDelay: index * 0.036,
        });
      }
    }

    const scanBarGeo = new THREE.BoxGeometry(0.18, 0.72, SLAB_D - 0.3);
    const scanBarMat = new THREE.MeshBasicMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const scanBar = new THREE.Mesh(scanBarGeo, scanBarMat);
    scanBar.visible = false;
    scene.add(scanBar);

    const desktopLabels = [];
    const connectorLines = [];
    const mobileLabels = [];

    function showSlabDetails(idx) {
      const l = LAYERS[idx];
      slabDetailText.innerHTML =
        `<strong style="color:${l.color};">${l.num} ${l.name}:</strong> ${l.detail}`;
    }

    LAYERS.forEach((layer, idx) => {
      const el = document.createElement('div');
      el.className = 'slab-label';
      el.innerHTML =
        `<div class="slab-label-head"><span class="slab-label-num" style="color:${layer.color};">${layer.num}</span><span>${layer.name}</span></div>` +
        `<div class="slab-label-desc">${layer.desc}</div>`;
      el.addEventListener('click', () => showSlabDetails(idx));
      labelsLayer.appendChild(el);
      desktopLabels.push(el);

      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('stroke', layer.color);
      line.setAttribute('stroke-width', '1.25');
      line.setAttribute('stroke-opacity', '0.55');
      connectorSvg.appendChild(line);
      connectorLines.push(line);

      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'mobile-label-row';
      mBtn.innerHTML =
        `<span class="mobile-label-swatch" style="background:${layer.color};"></span>` +
        `<span><span class="mobile-label-title">${layer.num} ${layer.name}</span><span class="mobile-label-desc">${layer.desc}</span></span>`;
      mBtn.addEventListener('click', () => showSlabDetails(idx));
      mobileLabelsList.appendChild(mBtn);
      mobileLabels.push(mBtn);
    });

    const STEP_DURATION = 2.0;
    let currentStep = 0;
    let stepElapsed = 0;
    let isRunning = false;
    let isPaused = false;
    let waitingForReview = false;
    let reviewLoopMode = false;
    let missedCubeResolved = false;

    const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const slabSurfaceY = (layerIdx) => slabs[layerIdx].baseY + SLAB_H / 2 + CUBE_H / 2 + 0.04;

    function snapshotCubeStarts() {
      cubes.forEach((c) => {
        c.startPos.copy(c.mesh.position);
        c.startRotX = c.mesh.rotation.x;
        c.startColor.copy(c.mat.color);
        c.startEmissive.copy(c.mat.emissive);
        c.startEmissiveInt = c.mat.emissiveIntensity;
      });
    }

    function updateCaptionAndLabels() {
      const layer = LAYERS[currentStep];
      stepCaptionDot.style.background = layer.color;
      stepCaptionText.textContent =
        `Step ${currentStep + 1} of 6: ${layer.name}${reviewLoopMode ? ' (Missed PII Re-Review)' : ''}`;

      desktopLabels.forEach((el, idx) => {
        el.classList.toggle('is-active', idx === currentStep);
        connectorLines[idx].setAttribute('stroke-opacity', idx === currentStep ? '0.95' : '0.32');
        connectorLines[idx].setAttribute('stroke-width', idx === currentStep ? '1.8' : '1.1');
      });

      mobileLabels.forEach((el, idx) => el.classList.toggle('is-active', idx === currentStep));
      slabs.forEach((s, idx) => { s.targetY = s.baseY + (idx === currentStep ? 0.24 : 0); });

      btnPrev.disabled = currentStep === 0 && !reviewLoopMode;
      btnNext.disabled = currentStep === 5 && !reviewLoopMode;
      btnPause.textContent = isPaused ? 'Resume' : 'Pause';
    }

    function updateReviewBanner() {
      if (!waitingForReview) {
        reviewBanner.classList.remove('is-visible');
        return;
      }
      reviewBanner.classList.add('is-visible');
      if (reviewLoopMode) {
        const missed = cubes[MISSED_PII_INDEX];
        reviewStatusText.textContent = missed.rejected
          ? 'Re-review paused: amber PII cube marked Rejected. Click it to approve or press Approve & Continue.'
          : 'Re-review paused: amber PII cube ready to mask. Click cube to toggle or press Approve & Continue.';
      } else {
        const approvedCount = INITIAL_PII_INDICES.filter((i) => !cubes[i].rejected).length;
        const rejectedCount = INITIAL_PII_INDICES.length - approvedCount;
        reviewStatusText.textContent =
          `Paused at 04 Risk & Review: click a glowing PII cube to reject it (${approvedCount} approved, ${rejectedCount} rejected).`;
      }
    }

    function updateReportCard(show) {
      if (!show) {
        reportCard.classList.remove('is-visible');
        needsReviewTag.classList.remove('is-visible');
        return;
      }

      const initialMasked = INITIAL_PII_INDICES.filter((i) => !cubes[i].rejected).length;
      const initialRejected = INITIAL_PII_INDICES.length - initialMasked;
      const missedMasked = missedCubeResolved && !cubes[MISSED_PII_INDEX].rejected ? 1 : 0;
      const missedRejected = missedCubeResolved && cubes[MISSED_PII_INDEX].rejected ? 1 : 0;
      const remainingMissed = missedCubeResolved ? 0 : 1;

      repMasked.textContent = String(initialMasked + missedMasked);
      repRejected.textContent = String(initialRejected + missedRejected);
      repMissed.textContent = String(remainingMissed);

      if (remainingMissed > 0) {
        repMissed.className = 'report-stat-val is-amber';
        repStatusBadge.className = 'status-badge-amber';
        repStatusBadge.textContent = 'Needs Review';
        btnSendReview.style.display = 'inline-flex';
        repNote.textContent = 'Demo data: second-pass scan flagged 1 missed PII cube. Send it back to 04 Risk & Review to redact and re-verify.';
        needsReviewTag.classList.add('is-visible');
      } else {
        repMissed.className = 'report-stat-val is-green';
        repStatusBadge.className = 'status-badge-green';
        repStatusBadge.textContent = 'Re-scan Complete';
        btnSendReview.style.display = 'none';
        repNote.textContent = 'Demo data: second-pass re-scan finished with 0 flagged items remaining in this sample run.';
        needsReviewTag.classList.remove('is-visible');
      }
      reportCard.classList.add('is-visible');
    }

    function enterStep(stepIdx, options = {}) {
      currentStep = Math.max(0, Math.min(5, stepIdx));
      stepElapsed = 0;
      waitingForReview = false;
      scanBar.visible = false;
      updateReportCard(false);
      snapshotCubeStarts();

      const ySurface = slabSurfaceY(currentStep) + 0.24;

      if (currentStep === 0) {
        reviewLoopMode = false;
        missedCubeResolved = false;
        cubes.forEach((c) => {
          c.rejected = false;
          c.masked = false;
          const x = c.gx + c.jitterX;
          const z = c.gz + c.jitterZ;
          c.targetPos.set(x, ySurface, z);
          c.startPos.set(x, prefersReducedMotion ? ySurface : ySurface + 3.4, z);
          c.mesh.position.copy(c.startPos);
          c.mesh.rotation.x = 0;
          c.startRotX = 0;
          c.targetRotX = 0;
          c.targetColor.copy(CUBE_BASE_COLOR);
          c.targetEmissive.setHex(0x000000);
          c.targetEmissiveInt = 0;
          c.mat.opacity = prefersReducedMotion ? 0 : 1;
          c.rimMat.color.setHex(0x94a3b8);
          c.rimMat.opacity = 0.18;
        });
      } else if (currentStep === 1) {
        cubes.forEach((c) => {
          c.targetPos.set(c.gx, ySurface, c.gz);
          c.targetRotX = 0;
          c.targetColor.copy(CUBE_CLEAN_COLOR);
          c.targetEmissive.setHex(0x000000);
          c.targetEmissiveInt = 0;
        });
      } else if (currentStep === 2) {
        cubes.forEach((c) => {
          c.targetPos.set(c.gx, ySurface, c.gz);
          c.targetRotX = 0;
          c.targetColor.copy(CUBE_CLEAN_COLOR);
          c.targetEmissive.setHex(0x000000);
          c.targetEmissiveInt = 0;
        });
        scanBar.visible = !prefersReducedMotion;
        scanBarMat.color.set('#0F9D8A');
        scanBar.position.set(-SLAB_W / 2, ySurface + 0.15, 0);
      } else if (currentStep === 3) {
        if (reviewLoopMode) {
          const m = cubes[MISSED_PII_INDEX];
          m.rejected = false;
          m.targetPos.set(m.gx, ySurface + 0.48, m.gz);
          m.targetColor.copy(CUBE_AMBER_COLOR);
          m.targetEmissive.copy(CUBE_AMBER_EMISSIVE);
          m.targetEmissiveInt = 0.85;
          m.rimMat.color.set('#FCD34D');
          m.rimMat.opacity = 0.9;
        } else {
          cubes.forEach((c) => {
            const lift = c.isInitialPII && !c.rejected ? 0.45 : 0;
            c.targetPos.set(c.gx, ySurface + lift, c.gz);
            c.targetRotX = 0;
            if (c.isInitialPII && !c.rejected) {
              c.targetColor.copy(CUBE_PII_COLOR);
              c.targetEmissive.copy(CUBE_PII_EMISSIVE);
              c.targetEmissiveInt = 0.8;
              c.rimMat.color.set('#5EEAD4');
              c.rimMat.opacity = 0.85;
            } else {
              c.targetColor.copy(CUBE_CLEAN_COLOR);
              c.targetEmissive.setHex(0x000000);
              c.targetEmissiveInt = 0;
              c.rimMat.color.setHex(0x94a3b8);
              c.rimMat.opacity = 0.18;
            }
          });
        }
      } else if (currentStep === 4) {
        if (reviewLoopMode) {
          const m = cubes[MISSED_PII_INDEX];
          m.targetPos.set(m.gx, ySurface, m.gz);
          if (!m.rejected) {
            m.masked = true;
            m.targetRotX = Math.PI;
            m.targetColor.copy(CUBE_MASKED_COLOR);
            m.targetEmissive.copy(CUBE_MASKED_EMISSIVE);
            m.targetEmissiveInt = 0.55;
            m.rimMat.color.set('#A78BFA');
            m.rimMat.opacity = 0.85;
          } else {
            m.masked = false;
            m.targetRotX = 0;
            m.targetColor.copy(CUBE_CLEAN_COLOR);
            m.targetEmissive.setHex(0x000000);
            m.targetEmissiveInt = 0;
            m.rimMat.color.setHex(0x94a3b8);
            m.rimMat.opacity = 0.2;
          }
        } else {
          cubes.forEach((c) => {
            c.targetPos.set(c.gx, ySurface, c.gz);
            if (c.isInitialPII && !c.rejected) {
              c.masked = true;
              c.targetRotX = Math.PI;
              c.targetColor.copy(CUBE_MASKED_COLOR);
              c.targetEmissive.copy(CUBE_MASKED_EMISSIVE);
              c.targetEmissiveInt = 0.55;
              c.rimMat.color.set('#A78BFA');
              c.rimMat.opacity = 0.85;
            } else {
              c.masked = false;
              c.targetRotX = 0;
              c.targetColor.copy(CUBE_CLEAN_COLOR);
              c.targetEmissive.setHex(0x000000);
              c.targetEmissiveInt = 0;
              c.rimMat.color.setHex(0x94a3b8);
              c.rimMat.opacity = 0.18;
            }
          });
        }
      } else if (currentStep === 5) {
        if (reviewLoopMode) {
          cubes[MISSED_PII_INDEX].targetPos.set(cubes[MISSED_PII_INDEX].gx, ySurface, cubes[MISSED_PII_INDEX].gz);
          missedCubeResolved = true;
        } else {
          cubes.forEach((c) => c.targetPos.set(c.gx, ySurface, c.gz));
        }
        scanBar.visible = !prefersReducedMotion;
        scanBarMat.color.set('#38BDF8');
        scanBar.position.set(-SLAB_W / 2, ySurface + 0.15, 0);
      }

      updateCaptionAndLabels();
      updateReviewBanner();
      if (!options.silentDetail) showSlabDetails(currentStep);
    }

    function updateStepAnimation(dt) {
      slabs.forEach((s, idx) => {
        const active = idx === currentStep;
        s.currentY += (s.targetY - s.currentY) * Math.min(1, dt * 8);
        s.group.position.y = s.currentY;
        s.mat.opacity += ((active ? 0.36 : 0.11) - s.mat.opacity) * Math.min(1, dt * 8);
        s.edgesMat.opacity += ((active ? 0.96 : 0.35) - s.edgesMat.opacity) * Math.min(1, dt * 8);
      });

      if (!isRunning || isPaused || waitingForReview) return;

      stepElapsed += dt;
      const tNorm = Math.min(1, stepElapsed / STEP_DURATION);
      const eased = easeInOutCubic(tNorm);

      if (currentStep === 0) {
        cubes.forEach((c) => {
          if (prefersReducedMotion) {
            c.mesh.position.copy(c.targetPos);
            c.mat.opacity = eased;
            return;
          }
          const localT = Math.max(0, Math.min(1, (stepElapsed - c.dropDelay) / 0.52));
          c.mesh.position.lerpVectors(c.startPos, c.targetPos, easeInOutCubic(localT));
          c.mat.opacity = Math.min(1, localT * 3);
        });
      } else if (currentStep === 1) {
        cubes.forEach((c) => {
          c.mesh.position.lerpVectors(c.startPos, c.targetPos, eased);
          c.mat.color.lerpColors(c.startColor, c.targetColor, eased);
        });
      } else if (currentStep === 2) {
        const moveEased = easeInOutCubic(Math.min(1, tNorm / 0.42));
        const scanT = Math.max(0, (tNorm - 0.35) / 0.65);
        const scanX = -SLAB_W / 2 + scanT * SLAB_W;
        if (scanBar.visible) {
          scanBar.position.x = scanX;
          scanBarMat.opacity = scanT > 0 && scanT < 1 ? 0.55 : 0;
        }
        cubes.forEach((c) => {
          c.mesh.position.lerpVectors(c.startPos, c.targetPos, moveEased);
          if (c.isInitialPII && (prefersReducedMotion ? tNorm > 0.4 : c.gx <= scanX + 0.15)) {
            c.mesh.position.y += ((c.targetPos.y + 0.45) - c.mesh.position.y) * Math.min(1, dt * 9);
            c.mat.color.lerp(CUBE_PII_COLOR, Math.min(1, dt * 10));
            c.mat.emissive.lerp(CUBE_PII_EMISSIVE, Math.min(1, dt * 10));
            c.mat.emissiveIntensity += (0.85 - c.mat.emissiveIntensity) * Math.min(1, dt * 10);
            c.rimMat.color.set('#5EEAD4');
            c.rimMat.opacity = 0.85;
          }
        });
      } else if (currentStep === 3) {
        const activeCubes = reviewLoopMode ? [cubes[MISSED_PII_INDEX]] : cubes;
        activeCubes.forEach((c) => {
          c.mesh.position.lerpVectors(c.startPos, c.targetPos, eased);
          c.mat.color.lerpColors(c.startColor, c.targetColor, eased);
          c.mat.emissive.lerpColors(c.startEmissive, c.targetEmissive, eased);
          c.mat.emissiveIntensity = c.startEmissiveInt + (c.targetEmissiveInt - c.startEmissiveInt) * eased;
        });
        if (tNorm >= 0.72) {
          waitingForReview = true;
          updateReviewBanner();
        }
      } else if (currentStep === 4) {
        const activeCubes = reviewLoopMode ? [cubes[MISSED_PII_INDEX]] : cubes;
        const flipEased = easeInOutCubic(Math.max(0, (tNorm - 0.35) / 0.65));
        activeCubes.forEach((c) => {
          c.mesh.position.lerpVectors(c.startPos, c.targetPos, eased);
          if (!prefersReducedMotion) {
            c.mesh.rotation.x = c.startRotX + (c.targetRotX - c.startRotX) * flipEased;
          }
          c.mat.color.lerpColors(c.startColor, c.targetColor, flipEased);
          c.mat.emissive.lerpColors(c.startEmissive, c.targetEmissive, flipEased);
          c.mat.emissiveIntensity = c.startEmissiveInt + (c.targetEmissiveInt - c.startEmissiveInt) * flipEased;
        });
      } else if (currentStep === 5) {
        const moveEased = easeInOutCubic(Math.min(1, tNorm / 0.42));
        const scanT = Math.max(0, (tNorm - 0.35) / 0.65);
        const scanX = -SLAB_W / 2 + scanT * SLAB_W;
        if (scanBar.visible) {
          scanBar.position.x = scanX;
          scanBarMat.opacity = scanT > 0 && scanT < 1 ? 0.55 : 0;
        }
        const movingSet = reviewLoopMode ? [cubes[MISSED_PII_INDEX]] : cubes;
        movingSet.forEach((c) => c.mesh.position.lerpVectors(c.startPos, c.targetPos, moveEased));

        cubes.forEach((c) => {
          if (prefersReducedMotion ? tNorm > 0.4 : c.gx <= scanX + 0.15) {
            if (c.isMissedPII && !missedCubeResolved) {
              c.mesh.position.y += ((slabSurfaceY(5) + 0.24 + 0.42) - c.mesh.position.y) * Math.min(1, dt * 8);
              c.mat.color.lerp(CUBE_AMBER_COLOR, Math.min(1, dt * 10));
              c.mat.emissive.lerp(CUBE_AMBER_EMISSIVE, Math.min(1, dt * 10));
              c.mat.emissiveIntensity += (0.85 - c.mat.emissiveIntensity) * Math.min(1, dt * 10);
              c.rimMat.color.set('#FCD34D');
              c.rimMat.opacity = 0.9;
            } else if (!c.masked) {
              c.mat.color.lerp(CUBE_SAFE_COLOR, Math.min(1, dt * 8));
              c.mat.emissive.lerp(new THREE.Color(0x000000), Math.min(1, dt * 8));
              c.mat.emissiveIntensity *= 0.85;
              c.rimMat.color.set('#86EFAC');
              c.rimMat.opacity = 0.4;
            } else {
              c.rimMat.color.set('#4ADE80');
              c.rimMat.opacity = 0.65;
            }
          }
        });

        if (tNorm >= 1) {
          scanBar.visible = false;
          isRunning = false;
          reviewLoopMode = false;
          updateCaptionAndLabels();
          updateReportCard(true);
        }
      }

      if (tNorm >= 1 && currentStep < 5 && !waitingForReview) {
        enterStep(currentStep + 1);
      }
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const onCanvasClick = (event) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      if (waitingForReview) {
        const cubeHits = raycaster.intersectObjects(cubeMeshes, false);
        if (cubeHits.length > 0) {
          const cIdx = cubeHits[0].object.userData.cubeIndex;
          const cube = cubes[cIdx];
          const isReviewable = reviewLoopMode ? cIdx === MISSED_PII_INDEX : cube.isInitialPII;
          if (isReviewable) {
            cube.rejected = !cube.rejected;
            const yBase = slabSurfaceY(3) + 0.24;
            if (cube.rejected) {
              cube.mesh.position.y = yBase;
              cube.mat.color.copy(CUBE_CLEAN_COLOR);
              cube.mat.emissive.setHex(0x000000);
              cube.mat.emissiveIntensity = 0;
              cube.rimMat.color.setHex(0x94a3b8);
              cube.rimMat.opacity = 0.25;
            } else {
              cube.mesh.position.y = yBase + 0.45;
              cube.mat.color.copy(reviewLoopMode ? CUBE_AMBER_COLOR : CUBE_PII_COLOR);
              cube.mat.emissive.copy(reviewLoopMode ? CUBE_AMBER_EMISSIVE : CUBE_PII_EMISSIVE);
              cube.mat.emissiveIntensity = 0.85;
              cube.rimMat.color.set(reviewLoopMode ? '#FCD34D' : '#5EEAD4');
              cube.rimMat.opacity = 0.9;
            }
            updateReviewBanner();
            return;
          }
        }
      }

      const slabHits = raycaster.intersectObjects(slabMeshes, false);
      if (slabHits.length > 0) {
        showSlabDetails(slabHits[0].object.userData.layerIndex);
      }
    };

    const onCanvasMove = (event) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      if (waitingForReview) {
        const hits = raycaster.intersectObjects(cubeMeshes, false);
        if (hits.length > 0) {
          const cIdx = hits[0].object.userData.cubeIndex;
          if (reviewLoopMode ? cIdx === MISSED_PII_INDEX : cubes[cIdx].isInitialPII) {
            canvas.style.cursor = 'pointer';
            return;
          }
        }
      }
      const slabHits = raycaster.intersectObjects(slabMeshes, false);
      canvas.style.cursor = slabHits.length > 0 ? 'pointer' : 'default';
    };

    canvas.addEventListener('click', onCanvasClick);
    canvas.addEventListener('mousemove', onCanvasMove);

    const onStart = () => {
      if (waitingForReview) {
        waitingForReview = false;
        updateReviewBanner();
        isRunning = true;
        isPaused = false;
        enterStep(4);
        return;
      }
      isPaused = false;
      isRunning = true;
      reviewLoopMode = false;
      enterStep(0);
    };
    const onPause = () => {
      if (!isRunning && !waitingForReview) return;
      isPaused = !isPaused;
      updateCaptionAndLabels();
    };
    const onPrev = () => {
      reviewLoopMode = false;
      isPaused = false;
      isRunning = true;
      enterStep(Math.max(0, currentStep - 1));
    };
    const onNext = () => {
      if (waitingForReview) {
        waitingForReview = false;
        updateReviewBanner();
      }
      isPaused = false;
      isRunning = true;
      enterStep(Math.min(5, currentStep + 1));
    };
    const onReset = () => {
      isRunning = false;
      isPaused = false;
      waitingForReview = false;
      reviewLoopMode = false;
      missedCubeResolved = false;
      enterStep(0);
      cubes.forEach((c) => {
        c.mesh.position.copy(c.targetPos);
        c.mat.opacity = 1;
      });
    };
    const onApprove = () => {
      if (!waitingForReview) return;
      waitingForReview = false;
      updateReviewBanner();
      isRunning = true;
      isPaused = false;
      enterStep(4);
    };
    const onSendReview = () => {
      updateReportCard(false);
      reviewLoopMode = true;
      isRunning = true;
      isPaused = false;
      enterStep(3);
    };

    btnStart.addEventListener('click', onStart);
    btnPause.addEventListener('click', onPause);
    btnPrev.addEventListener('click', onPrev);
    btnNext.addEventListener('click', onNext);
    btnReset.addEventListener('click', onReset);
    btnApprove.addEventListener('click', onApprove);
    btnSendReview.addEventListener('click', onSendReview);

    const tmpVec = new THREE.Vector3();

    const resize = () => {
      const rect = canvasWrap.getBoundingClientRect();
      const w = Math.max(300, rect.width);
      const h = Math.max(400, rect.height);
      renderer.setSize(w, h, false);

      const aspect = w / h;
      const isMobile = window.innerWidth <= 820;
      const frustumHeight = isMobile ? 21.5 : 19.6;

      camera.left = (-frustumHeight * aspect) / 2;
      camera.right = (frustumHeight * aspect) / 2;
      camera.top = frustumHeight / 2;
      camera.bottom = -frustumHeight / 2;
      camera.lookAt(isMobile ? 0 : 2.5, -0.1, 0);
      camera.updateProjectionMatrix();
    };

    function updateProjectedOverlays() {
      const rect = canvasWrap.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;

      if (window.innerWidth > 820) {
        const labelX = Math.min(w - 305, Math.max(w * 0.56, w * 0.5 + 140));
        slabs.forEach((s, idx) => {
          tmpVec.set(SLAB_W / 2, s.currentY, -SLAB_D * 0.25);
          tmpVec.project(camera);
          const sx = (tmpVec.x * 0.5 + 0.5) * w;
          const sy = (-tmpVec.y * 0.5 + 0.5) * h;

          const labelEl = desktopLabels[idx];
          labelEl.style.left = `${labelX}px`;
          labelEl.style.top = `${sy}px`;

          const line = connectorLines[idx];
          line.setAttribute('x1', (sx + 8).toFixed(1));
          line.setAttribute('y1', sy.toFixed(1));
          line.setAttribute('x2', (labelX - 10).toFixed(1));
          line.setAttribute('y2', sy.toFixed(1));
        });
      }

      if (needsReviewTag.classList.contains('is-visible')) {
        const m = cubes[MISSED_PII_INDEX];
        tmpVec.copy(m.mesh.position);
        tmpVec.y += 0.5;
        tmpVec.project(camera);
        needsReviewTag.style.left = `${(tmpVec.x * 0.5 + 0.5) * w}px`;
        needsReviewTag.style.top = `${(-tmpVec.y * 0.5 + 0.5) * h}px`;
      }
    }

    resize();
    window.addEventListener('resize', resize);

    let lastTime = performance.now();
    let rafId = 0;
    enterStep(0, { silentDetail: true });
    isRunning = true;

    const animate = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      updateStepAnimation(dt);
      renderer.render(scene, camera);
      updateProjectedOverlays();
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('click', onCanvasClick);
      canvas.removeEventListener('mousemove', onCanvasMove);
      btnStart.removeEventListener('click', onStart);
      btnPause.removeEventListener('click', onPause);
      btnPrev.removeEventListener('click', onPrev);
      btnNext.removeEventListener('click', onNext);
      btnReset.removeEventListener('click', onReset);
      btnApprove.removeEventListener('click', onApprove);
      btnSendReview.removeEventListener('click', onSendReview);
      renderer.dispose();
    };
  }, []);

  return (
    <div ref={rootRef} className="stage-shell">
      <div className="top-caption-bar">
        <div className="step-caption" id="step-caption" aria-live="polite">
          <span className="step-caption-dot" id="step-caption-dot" aria-hidden="true" />
          <span id="step-caption-text">Step 1 of 6: Upload</span>
        </div>

        <div className="review-banner" id="review-banner" role="region" aria-label="Human review controls">
          <span id="review-status-text">Paused for review: click a glowing PII cube to reject it (5 approved, 0 rejected).</span>
          <button type="button" className="ps-btn ps-btn-approve" id="btn-approve">Approve &amp; Continue</button>
        </div>
      </div>

      <div className="canvas-wrap" id="canvas-wrap">
        <canvas id="three-canvas" aria-label="Interactive 3D 6-layer PrivacyShield AI pipeline" />
        <svg id="connector-svg" aria-hidden="true" />
        <div id="labels-layer" aria-label="Pipeline layers" />
        <div className="needs-review-tag" id="needs-review-tag">Needs Review</div>
      </div>

      <aside className="report-card" id="report-card" aria-label="Verification report summary">
        <div className="report-head">
          <span className="report-title">Verification Report</span>
          <span className="report-demo-tag">Demo data</span>
        </div>
        <div className="report-grid">
          <div className="report-stat">
            <span className="report-stat-label">Document chunks</span>
            <span className="report-stat-val">36</span>
          </div>
          <div className="report-stat">
            <span className="report-stat-label">Masked (Redacted)</span>
            <span className="report-stat-val is-green" id="rep-masked">5</span>
          </div>
          <div className="report-stat">
            <span className="report-stat-label">Rejected by user</span>
            <span className="report-stat-val" id="rep-rejected">0</span>
          </div>
          <div className="report-stat">
            <span className="report-stat-label">Missed PII found</span>
            <span className="report-stat-val is-amber" id="rep-missed">1</span>
          </div>
        </div>
        <div className="report-status-row">
          <span>Verification status</span>
          <span className="status-badge-amber" id="rep-status-badge">Needs Review</span>
        </div>
        <button type="button" className="ps-btn ps-btn-amber" id="btn-send-review">Send to Review</button>
        <p className="report-note" id="rep-note">
          Demo data: second-pass scan flagged 1 missed PII cube. Send it back to 04 Risk &amp; Review to redact and re-verify.
        </p>
      </aside>

      <div className="mobile-labels-list" id="mobile-labels-list" aria-label="Pipeline layers list" />

      <div className="slab-detail-bar" aria-live="polite">
        <div className="slab-detail-text" id="slab-detail-text">
          <strong>Tip:</strong> Click any glass slab or label to inspect its stage details. Press <strong>Start Scan</strong> to run 01 → 06.
        </div>
        <div className="legend-inline">
          <span className="legend-item-3d"><span className="legend-box" style={{ background: '#64748B' }} />Document</span>
          <span className="legend-item-3d"><span className="legend-box" style={{ background: '#14B8A6' }} />Detected PII</span>
          <span className="legend-item-3d"><span className="legend-box" style={{ background: '#1E1B4B', border: '1px solid #8B5CF6' }} />Masked</span>
          <span className="legend-item-3d"><span className="legend-box" style={{ background: '#22C55E' }} />Verified Safe</span>
          <span className="legend-item-3d"><span className="legend-box" style={{ background: '#F59E0B' }} />Missed PII</span>
        </div>
      </div>

      <div className="controls-bar">
        <div className="btn-group">
          <button type="button" className="ps-btn ps-btn-primary ps-btn-sm" id="btn-start">Start Scan</button>
          <button type="button" className="ps-btn ps-btn-secondary ps-btn-sm" id="btn-pause">Pause</button>
          <button type="button" className="ps-btn ps-btn-secondary ps-btn-sm" id="btn-prev">Previous</button>
          <button type="button" className="ps-btn ps-btn-secondary ps-btn-sm" id="btn-next">Next</button>
          <button type="button" className="ps-btn ps-btn-secondary ps-btn-sm" id="btn-reset">Reset</button>
        </div>
        <span style={{ fontSize: '0.75rem', color: '#64748B' }}>Demo simulation · sample data only</span>
      </div>
    </div>
  );
}
