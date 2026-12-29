/**
 * 100% Offline Passport MRZ Camera Scanner Controller.
 * Uses local bundled Tesseract.js + mrz.traineddata.gz (zero network requests).
 */
(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const Parser = window.MRZParser;
  const Preprocess = window.MRZPreprocess;
  const Presets = window.MDACPresets;

  const params = new URLSearchParams(window.location.search);
  const returnTabId = params.get('returnTabId');

  // Guide region matching .mask-top (34%), .mask-mid (26%), .mask-side (4%)
  const GUIDE_REGION = { left: 0.04, top: 0.34, width: 0.92, height: 0.26 };

  // UI elements
  const video = document.getElementById('video');
  const guideBox = document.getElementById('guideBox');
  const scanline = document.getElementById('scanline');
  const statusPill = document.getElementById('statusPill');
  const torchBtn = document.getElementById('torchBtn');
  const closeBtn = document.getElementById('closeBtn');
  const cameraError = document.getElementById('cameraError');
  const cameraErrorText = document.getElementById('cameraErrorText');
  const retryCamBtn = document.getElementById('retryCamBtn');
  const autoScanToggle = document.getElementById('autoScanToggle');
  const captureBtn = document.getElementById('captureBtn');
  const fileInput = document.getElementById('fileInput');
  const manualMrzBtn = document.getElementById('manualMrzBtn');
  const openOptionsBtn = document.getElementById('openOptionsBtn');

  // Result sheet elements
  const resultSheet = document.getElementById('resultSheet');
  const verifyBadge = document.getElementById('verifyBadge');
  const resName = document.getElementById('resName');
  const resPassNo = document.getElementById('resPassNo');
  const resNationality = document.getElementById('resNationality');
  const resDob = document.getElementById('resDob');
  const resExpiry = document.getElementById('resExpiry');
  const resSex = document.getElementById('resSex');
  const presetSelect = document.getElementById('presetSelect');
  const includePresetCheck = document.getElementById('includePresetCheck');
  const rawMrzPre = document.getElementById('rawMrzPre');
  const rescanTopBtn = document.getElementById('rescanTopBtn');
  const rescanBtn = document.getElementById('rescanBtn');
  const applyBtn = document.getElementById('applyBtn');

  // Manual MRZ modal
  const manualModal = document.getElementById('manualModal');
  const manualMrzInput = document.getElementById('manualMrzInput');
  const manualMrzError = document.getElementById('manualMrzError');
  const manualCancelBtn = document.getElementById('manualCancelBtn');
  const manualParseBtn = document.getElementById('manualParseBtn');

  // Offscreen canvases reused across frames
  const workCanvas = document.createElement('canvas');
  const binCanvas = document.createElement('canvas');

  let mediaStream = null;
  let videoTrack = null;
  let torchOn = false;
  let ocrWorker = null;
  let ocrReady = false;
  let isScanningFrame = false;
  let autoScanTimer = null;
  let activeNameOrder = 'surname_first';

  function setStatus(text, tone) {
    statusPill.textContent = text;
    statusPill.className = 'status-pill' + (tone ? ` ${tone}` : '');
  }

  async function loadPresetsDropdown() {
    const { presets, activeId } = await Presets.loadPresetsState();
    presetSelect.innerHTML = '';
    for (const p of presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.presetName || 'Lalai Utama';
      if (p.id === activeId) opt.selected = true;
      presetSelect.appendChild(opt);
    }
    const active = presets.find((p) => p.id === activeId) || presets[0];
    activeNameOrder = (active && active.nameOrder) || 'surname_first';
  }

  async function initOfflineOCR() {
    setStatus('Memuatkan enjin OCR MRZ offline...', '');
    try {
      const workerPath = ext.runtime.getURL('vendor/tesseract/worker.min.js');
      const corePath = ext.runtime.getURL('vendor/tesseract/');
      const langPath = ext.runtime.getURL('vendor/model/');

      ocrWorker = await window.Tesseract.createWorker('mrz', window.Tesseract.OEM.LSTM_ONLY, {
        workerPath,
        corePath,
        langPath,
        workerBlobURL: false,
        cacheMethod: 'none',
        errorHandler: (err) => {
          console.error('[MDAC Scanner] OCR worker error:', err);
        }
      });

      await ocrWorker.setParameters({
        tessedit_pageseg_mode: window.Tesseract.PSM.SINGLE_BLOCK,
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<'
      });

      ocrReady = true;
      captureBtn.disabled = false;
      setStatus('Sedia — halakan kamera ke kod MRZ pasport', 'ready');
      scheduleAutoScan();
    } catch (err) {
      console.error('[MDAC Scanner] Failed to initialize offline OCR:', err);
      setStatus('Gagal memuatkan enjin OCR: ' + (err.message || err), 'warn');
    }
  }

  async function startCamera() {
    cameraError.hidden = true;
    stopCamera();

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });

      video.srcObject = mediaStream;
      await video.play();

      videoTrack = mediaStream.getVideoTracks()[0] || null;
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        const caps = videoTrack.getCapabilities();
        if (caps && caps.torch) {
          torchBtn.hidden = false;
        }
      }

      if (ocrReady) {
        setStatus('Sedia — halakan kamera ke kod MRZ pasport', 'ready');
        scheduleAutoScan();
      }
    } catch (err) {
      console.error('[MDAC Scanner] Camera error:', err);
      cameraErrorText.textContent =
        err && err.name === 'NotAllowedError'
          ? 'Kebenaran kamera ditolak oleh pelayar.'
          : 'Kamera tidak dapat dibuka (' + (err.message || err.name) + ').';
      cameraError.hidden = false;
    }
  }

  function stopCamera() {
    clearAutoScan();
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
      videoTrack = null;
    }
    torchOn = false;
    torchBtn.classList.remove('active');
    torchBtn.hidden = true;
  }

  function clearAutoScan() {
    if (autoScanTimer) {
      clearTimeout(autoScanTimer);
      autoScanTimer = null;
    }
  }

  function scheduleAutoScan() {
    clearAutoScan();
    const shouldRun =
      autoScanToggle.checked &&
      ocrReady &&
      resultSheet.hidden &&
      manualModal.hidden &&
      !document.hidden &&
      mediaStream &&
      video.readyState >= 2;

    scanline.classList.toggle('paused', !shouldRun);
    if (!shouldRun) return;

    autoScanTimer = setTimeout(async () => {
      await scanCurrentVideoFrame(false);
      scheduleAutoScan();
    }, 600);
  }

  async function recognizeCanvas(canvas) {
    if (!ocrWorker) return '';
    const { data } = await ocrWorker.recognize(canvas);
    return (data && data.text) || '';
  }

  /**
   * Run dual-pass OCR on a prepared grayscale canvas:
   * Pass 1: Contrast-stretched grayscale (fastest & cleanest in good light)
   * Pass 2: Bradley adaptive threshold (rescues glare/shadows on glossy passport laminate)
   */
  async function runDualPassOnCanvas(grayCanvas, acceptPartial) {
    // Pass 1
    Preprocess.enhanceGrayscale(grayCanvas);
    const text1 = await recognizeCanvas(grayCanvas);
    let parsed1 = Parser.parseMRZText(text1, { nameOrder: activeNameOrder });
    if (parsed1 && parsed1.allCriticalValid) {
      return parsed1;
    }

    // Pass 2 (adaptive threshold)
    Preprocess.adaptiveThreshold(grayCanvas, binCanvas, 0.14, 0.11);
    const text2 = await recognizeCanvas(binCanvas);
    let parsed2 = Parser.parseMRZText(text2, { nameOrder: activeNameOrder });
    if (parsed2 && parsed2.allCriticalValid) {
      return parsed2;
    }

    if (acceptPartial) {
      if (parsed1 && parsed2) return parsed2.score > parsed1.score ? parsed2 : parsed1;
      return parsed1 || parsed2 || null;
    }
    return null;
  }

  async function scanCurrentVideoFrame(isManualCapture) {
    if (!ocrReady || isScanningFrame || !mediaStream || video.readyState < 2) return;
    isScanningFrame = true;

    try {
      if (isManualCapture) {
        captureBtn.disabled = true;
        setStatus('Sedang membaca kod MRZ...', '');
      }

      const stageRect = video.getBoundingClientRect();
      const crop = Preprocess.computeCoverCrop(
        video.videoWidth,
        video.videoHeight,
        stageRect.width || window.innerWidth,
        stageRect.height || window.innerHeight,
        GUIDE_REGION
      );

      Preprocess.cropToCanvas(video, crop, workCanvas, 1100);
      const parsed = await runDualPassOnCanvas(workCanvas, isManualCapture);

      if (parsed) {
        guideBox.classList.add('locked');
        if (navigator.vibrate) navigator.vibrate([70, 30, 70]);
        showResultSheet(parsed);
      } else if (isManualCapture) {
        setStatus('Kod MRZ tidak jelas — dekatkan & ratakan pasport dalam kotak hijau', 'warn');
      }
    } catch (err) {
      console.error('[MDAC Scanner] Frame scan error:', err);
      if (isManualCapture) {
        setStatus('Ralat imbasan: ' + (err.message || err), 'warn');
      }
    } finally {
      isScanningFrame = false;
      if (ocrReady) captureBtn.disabled = false;
    }
  }

  async function scanUploadedImage(file) {
    if (!file || !ocrReady) return;
    clearAutoScan();
    setStatus('Memproses gambar dari galeri...', '');

    try {
      const imgUrl = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      URL.revokeObjectURL(imgUrl);

      // 1) Try bottom 42% strip first (typical full-page passport photo)
      const stripCrop = {
        sx: 0,
        sy: Math.round(img.naturalHeight * 0.58),
        sw: img.naturalWidth,
        sh: Math.max(1, Math.round(img.naturalHeight * 0.42))
      };
      Preprocess.cropToCanvas(img, stripCrop, workCanvas, 1250);
      let parsed = await runDualPassOnCanvas(workCanvas, false);

      // 2) Fallback: full image (in case user already cropped directly to the MRZ)
      if (!parsed) {
        const fullCrop = { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight };
        Preprocess.cropToCanvas(img, fullCrop, workCanvas, 1250);
        parsed = await runDualPassOnCanvas(workCanvas, true);
      }

      if (parsed) {
        showResultSheet(parsed);
      } else {
        setStatus('Kod MRZ tidak ditemui dalam gambar ini. Cuba gambar lebih jelas.', 'warn');
        scheduleAutoScan();
      }
    } catch (err) {
      console.error('[MDAC Scanner] Gallery image error:', err);
      setStatus('Gagal membaca gambar: ' + (err.message || err), 'warn');
      scheduleAutoScan();
    }
  }

  function showResultSheet(parsed) {
    clearAutoScan();
    scanline.classList.add('paused');

    resName.value = parsed.name || '';
    resPassNo.value = parsed.passportNo || '';
    resNationality.value = parsed.nationality || '';
    resDob.value = parsed.dateOfBirth || '';
    resExpiry.value = parsed.dateOfExpiry || '';
    resSex.value = parsed.sex || '';
    rawMrzPre.textContent = (parsed.rawLines || []).join('\n');

    if (parsed.allCriticalValid) {
      verifyBadge.textContent = parsed.fullyVerified
        ? '✅ Sahih Penuh (ICAO 9303)'
        : '✅ Nombor Pasport & Tarikh Sahih';
      verifyBadge.className = 'verify-badge verify-badge--ok';
    } else {
      const issues = [];
      if (!parsed.checks.passportNumber) issues.push('No. Pasport');
      if (!parsed.checks.dateOfBirth) issues.push('Tarikh Lahir');
      if (!parsed.checks.dateOfExpiry) issues.push('Tarikh Luput');
      verifyBadge.textContent = `⚠️ Sila semak: ${issues.join(', ')}`;
      verifyBadge.className = 'verify-badge verify-badge--warn';
    }

    resultSheet.hidden = false;
  }

  function hideResultSheet() {
    resultSheet.hidden = true;
    guideBox.classList.remove('locked');
    setStatus('Sedia — halakan kamera ke kod MRZ pasport', 'ready');
    scheduleAutoScan();
  }

  // Event listeners
  torchBtn.addEventListener('click', async () => {
    if (!videoTrack) return;
    try {
      torchOn = !torchOn;
      await videoTrack.applyConstraints({ advanced: [{ torch: torchOn }] });
      torchBtn.classList.toggle('active', torchOn);
    } catch (_err) {
      torchOn = false;
      torchBtn.classList.remove('active');
    }
  });

  closeBtn.addEventListener('click', () => {
    stopCamera();
    window.close();
  });

  retryCamBtn.addEventListener('click', () => startCamera());

  autoScanToggle.addEventListener('change', () => {
    scheduleAutoScan();
  });

  captureBtn.addEventListener('click', () => {
    scanCurrentVideoFrame(true);
  });

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) scanUploadedImage(file);
  });

  openOptionsBtn.addEventListener('click', () => {
    ext.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
  });

  rescanTopBtn.addEventListener('click', hideResultSheet);
  rescanBtn.addEventListener('click', hideResultSheet);

  applyBtn.addEventListener('click', async () => {
    applyBtn.disabled = true;
    applyBtn.textContent = 'Menghantar ke MDAC...';

    const passportPayload = {
      name: Presets.sanitizeName(resName.value),
      passportNo: Presets.sanitizePassportNo(resPassNo.value),
      nationality: String(resNationality.value || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3),
      dateOfBirth: String(resDob.value || '').trim(),
      dateOfExpiry: String(resExpiry.value || '').trim(),
      sex: resSex.value,
      sexLabel: resSex.value === '1' ? 'MALE' : resSex.value === '2' ? 'FEMALE' : ''
    };

    const chosenPresetId = presetSelect.value || null;
    if (chosenPresetId) {
      const state = await Presets.loadPresetsState();
      await Presets.savePresetsState(state.presets, chosenPresetId);
    }

    stopCamera();
    if (ocrWorker) {
      ocrWorker.terminate().catch(() => {});
      ocrWorker = null;
    }

    ext.runtime.sendMessage(
      {
        type: 'APPLY_SCAN_TO_MDAC',
        passport: passportPayload,
        presetId: chosenPresetId,
        includePreset: includePresetCheck.checked,
        returnTabId
      },
      () => {
        // Background script switches tab & closes scanner tab
        applyBtn.disabled = false;
        applyBtn.textContent = '✅ Auto-Isi MDAC';
      }
    );
  });

  // Manual MRZ paste modal
  manualMrzBtn.addEventListener('click', () => {
    clearAutoScan();
    manualMrzError.hidden = true;
    manualModal.hidden = false;
    manualMrzInput.focus();
  });

  manualCancelBtn.addEventListener('click', () => {
    manualModal.hidden = true;
    scheduleAutoScan();
  });

  manualParseBtn.addEventListener('click', () => {
    const parsed = Parser.parseMRZText(manualMrzInput.value, { nameOrder: activeNameOrder });
    if (!parsed) {
      manualMrzError.textContent = 'Format kod MRZ tidak sah. Pastikan anda menampal 2 baris kod pasport (44 aksara setiap baris).';
      manualMrzError.hidden = false;
      return;
    }
    manualModal.hidden = true;
    showResultSheet(parsed);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearAutoScan();
    } else {
      scheduleAutoScan();
    }
  });

  window.addEventListener('beforeunload', () => {
    stopCamera();
    if (ocrWorker) ocrWorker.terminate().catch(() => {});
  });

  // Boot scanner
  loadPresetsDropdown();
  startCamera();
  initOfflineOCR();
})();
