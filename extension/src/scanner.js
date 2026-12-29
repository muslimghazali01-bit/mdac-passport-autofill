/**
 * 100% Offline Passport MRZ Camera Scanner Controller (Android & iOS Mises compatible).
 * Uses local bundled Tesseract.js + mrz.traineddata.gz (zero network requests).
 * Supports both live WebRTC camera and native iPhone camera photo capture (capture="environment").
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
  const nativeCamInput = document.getElementById('nativeCamInput');
  const quickCamInput = document.getElementById('quickCamInput');
  const fileInput = document.getElementById('fileInput');
  const manualMrzBtn = document.getElementById('manualMrzBtn');
  const openOptionsBtn = document.getElementById('openOptionsBtn');

  // Result sheet elements
  const resultSheet = document.getElementById('resultSheet');
  const savedBanner = document.getElementById('savedBanner');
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
  const rotCanvas = document.createElement('canvas');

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
      if (params.get('pendingPhoto') === '1') {
        processPendingPhotoFromStorage();
        return;
      }
      if (mediaStream) {
        captureBtn.disabled = false;
        setStatus('Sedia — halakan kamera ke kod MRZ pasport', 'ready');
        scheduleAutoScan();
      } else {
        setStatus('Enjin OCR siap — guna butang Kamera iPhone / Galeri', 'ready');
      }
    } catch (err) {
      console.error('[MDAC Scanner] Failed to initialize offline OCR:', err);
      setStatus('Gagal memuatkan enjin OCR: ' + (err.message || err), 'warn');
    }
  }

  async function processPendingPhotoFromStorage() {
    setStatus('Membaca kod MRZ daripada gambar yang ditangkap...', '');
    const data = await Presets.storageGet(['mdac_pending_photo_v1']);
    const pending = data && data.mdac_pending_photo_v1;
    await Presets.storageSet({ mdac_pending_photo_v1: null });
    if (!pending || !Array.isArray(pending.images) || pending.images.length === 0) {
      setStatus('Tiada gambar ditemui — cuba tangkap semula.', 'warn');
      return;
    }
    let best = null;
    for (const imgDataUrl of pending.images) {
      try {
        const { data: ocrRes } = await ocrWorker.recognize(imgDataUrl);
        const parsed = Parser.parseMRZText((ocrRes && ocrRes.text) || '', {
          nameOrder: pending.nameOrder || activeNameOrder
        });
        if (parsed) {
          if (!best || parsed.score > best.score) best = parsed;
          if (parsed.allCriticalValid) break;
        }
      } catch (_e) {
        // try next preprocessed strip
      }
    }
    if (best) {
      showResultSheet(best);
    } else {
      setStatus('Kod MRZ tidak jelas — cuba tangkap gambar lebih dekat pada 2 baris bawah pasport.', 'warn');
    }
  }

  async function startCamera() {
    cameraError.hidden = true;
    stopCamera();

    // iOS WKWebView extension pages may not expose navigator.mediaDevices.getUserMedia;
    // gracefully switch to native iPhone camera capture mode instead of showing an error.
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      cameraErrorText.textContent =
        'Pelayar iPhone menggunakan mod kamera foto natif. Tekan butang hijau di bawah untuk tangkap gambar pasport.';
      cameraError.hidden = false;
      captureBtn.disabled = true;
      return;
    }

    try {
      const attempts = [
        { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
        { video: { facingMode: 'environment' }, audio: false },
        { video: true, audio: false }
      ];
      let lastErr = null;
      for (const constraints of attempts) {
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (e) {
          lastErr = e;
          if (e && e.name === 'NotAllowedError') break;
        }
      }
      if (!mediaStream) throw lastErr || new Error('Camera unavailable');

      video.srcObject = mediaStream;
      video.setAttribute('playsinline', 'true');
      video.setAttribute('webkit-playsinline', 'true');
      await video.play();

      videoTrack = mediaStream.getVideoTracks()[0] || null;
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        const caps = videoTrack.getCapabilities();
        if (caps && caps.torch) {
          torchBtn.hidden = false;
        }
      }

      if (ocrReady) {
        captureBtn.disabled = false;
        setStatus('Sedia — halakan kamera ke kod MRZ pasport', 'ready');
        scheduleAutoScan();
      }
    } catch (err) {
      const detail = err ? `${err.name || 'Error'}: ${err.message || ''}`.trim() : 'Unknown';
      console.warn('[MDAC Scanner] Camera error:', detail);
      cameraErrorText.textContent =
        `Kamera langsung disekat pada tab extension iOS (${detail}). Tekan "Buka Kamera iPhone" atau "Buka Kamera di Laman HTTPS MDAC" di bawah.`;
      cameraError.hidden = false;
      captureBtn.disabled = true;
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
    Preprocess.enhanceGrayscale(grayCanvas);
    const text1 = await recognizeCanvas(grayCanvas);
    const parsed1 = Parser.parseMRZText(text1, { nameOrder: activeNameOrder });
    if (parsed1 && parsed1.allCriticalValid) {
      return parsed1;
    }

    Preprocess.adaptiveThreshold(grayCanvas, binCanvas, 0.14, 0.11);
    const text2 = await recognizeCanvas(binCanvas);
    const parsed2 = Parser.parseMRZText(text2, { nameOrder: activeNameOrder });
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
      if (ocrReady && mediaStream) captureBtn.disabled = false;
    }
  }

  /**
   * Process a photo from iPhone native camera or phone gallery (100% offline).
   * Tries bottom MRZ strip first, then full image, then 90°/270° rotated orientations.
   */
  async function scanUploadedImage(file) {
    if (!file) return;
    clearAutoScan();

    // Wait briefly if OCR worker is still finishing startup (typical on first iPhone launch)
    if (!ocrReady) {
      setStatus('Menunggu enjin OCR offline selesai dimuatkan...', '');
      for (let i = 0; i < 40 && !ocrReady; i++) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (!ocrReady) {
      setStatus('Enjin OCR belum sedia. Sila cuba sebentar lagi.', 'warn');
      return;
    }

    setStatus('Memproses gambar pasport secara offline...', '');

    try {
      const imgUrl = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      URL.revokeObjectURL(imgUrl);

      let bestPartial = null;
      const keepBest = (p) => {
        if (p && (!bestPartial || p.score > bestPartial.score)) bestPartial = p;
      };

      // 1) Bottom 44% strip (most passport photos have MRZ at bottom)
      const stripCrop = {
        sx: 0,
        sy: Math.round(img.naturalHeight * 0.56),
        sw: img.naturalWidth,
        sh: Math.max(1, Math.round(img.naturalHeight * 0.44))
      };
      Preprocess.cropToCanvas(img, stripCrop, workCanvas, 1250);
      let parsed = await runDualPassOnCanvas(workCanvas, true);
      if (parsed && parsed.allCriticalValid) return showResultSheet(parsed);
      keepBest(parsed);

      // 2) Full image (if user already zoomed closely onto the MRZ)
      const fullCrop = { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight };
      Preprocess.cropToCanvas(img, fullCrop, workCanvas, 1250);
      parsed = await runDualPassOnCanvas(workCanvas, true);
      if (parsed && parsed.allCriticalValid) return showResultSheet(parsed);
      keepBest(parsed);

      // 3) Sideways iPhone photo fallback (90° & 270° rotation)
      for (const deg of [90, 270]) {
        Preprocess.cropToCanvas(img, fullCrop, workCanvas, 1250);
        Preprocess.rotateCanvas(workCanvas, deg, rotCanvas);
        // Check bottom 48% of rotated image
        const rStrip = {
          sx: 0,
          sy: Math.round(rotCanvas.height * 0.52),
          sw: rotCanvas.width,
          sh: Math.max(1, Math.round(rotCanvas.height * 0.48))
        };
        Preprocess.cropToCanvas(rotCanvas, rStrip, workCanvas, 1250);
        parsed = await runDualPassOnCanvas(workCanvas, true);
        if (parsed && parsed.allCriticalValid) return showResultSheet(parsed);
        keepBest(parsed);
      }

      if (bestPartial) {
        showResultSheet(bestPartial);
      } else {
        setStatus('Kod MRZ tidak ditemui. Cuba tangkap gambar lebih dekat & melintang pada 2 baris bawah pasport.', 'warn');
        scheduleAutoScan();
      }
    } catch (err) {
      console.error('[MDAC Scanner] Photo scan error:', err);
      setStatus('Gagal membaca gambar: ' + (err.message || err), 'warn');
      scheduleAutoScan();
    }
  }

  function showResultSheet(parsed) {
    clearAutoScan();
    scanline.classList.add('paused');
    savedBanner.hidden = true;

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
    savedBanner.hidden = true;
    guideBox.classList.remove('locked');
    setStatus(
      mediaStream
        ? 'Sedia — halakan kamera ke kod MRZ pasport'
        : 'Enjin OCR siap — guna butang Kamera iPhone / Galeri',
      'ready'
    );
    scheduleAutoScan();
  }

  function handleFileSelected(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) scanUploadedImage(file);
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

  const openHttpsMdacBtn = document.getElementById('openHttpsMdacBtn');
  if (openHttpsMdacBtn) {
    openHttpsMdacBtn.addEventListener('click', async () => {
      await Presets.storageSet({ mdac_open_scanner_on_load: Date.now() });
      window.location.href = 'https://imigresen-online.imi.gov.my/mdac/main?registerMain';
    });
  }

  retryCamBtn.addEventListener('click', () => startCamera());
  autoScanToggle.addEventListener('change', () => scheduleAutoScan());
  captureBtn.addEventListener('click', () => scanCurrentVideoFrame(true));

  nativeCamInput.addEventListener('change', handleFileSelected);
  quickCamInput.addEventListener('change', handleFileSelected);
  fileInput.addEventListener('change', handleFileSelected);

  openOptionsBtn.addEventListener('click', () => {
    try {
      ext.runtime.sendMessage({ type: 'OPEN_OPTIONS' }, () => {
        if (ext.runtime && ext.runtime.lastError) {
          window.open(ext.runtime.getURL('src/options.html'), '_blank');
        }
      });
    } catch (_e) {
      window.open(ext.runtime.getURL('src/options.html'), '_blank');
    }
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

    // Write directly to chrome.storage.local FIRST so Mises iOS always receives
    // the scan immediately when returning to the MDAC tab even if background messaging sleeps.
    const scanPayload = {
      scanId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(),
      passport: passportPayload,
      presetId: chosenPresetId,
      includePreset: includePresetCheck.checked
    };

    await Presets.storageSet({
      [Presets.STORAGE_KEYS.PENDING_SCAN]: scanPayload,
      [Presets.STORAGE_KEYS.LAST_SCAN]: scanPayload
    });

    stopCamera();
    if (ocrWorker) {
      ocrWorker.terminate().catch(() => {});
      ocrWorker = null;
    }

    try {
      ext.runtime.sendMessage(
        {
          type: 'APPLY_SCAN_TO_MDAC',
          scanPayload,
          passport: passportPayload,
          presetId: chosenPresetId,
          includePreset: includePresetCheck.checked,
          returnTabId
        },
        () => {
          void (ext.runtime && ext.runtime.lastError);
        }
      );
    } catch (_err) {
      // fallback handled below
    }

    // If iOS does not auto-close this tab, reveal a clear instruction banner
    setTimeout(() => {
      savedBanner.hidden = false;
      applyBtn.disabled = false;
      applyBtn.textContent = '🌐 Buka Borang MDAC';
      applyBtn.onclick = () => {
        window.location.href = 'https://imigresen-online.imi.gov.my/mdac/main?registerMain';
      };
    }, 900);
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
  if (params.get('pendingPhoto') !== '1') {
    startCamera();
  }
  initOfflineOCR();
})();
