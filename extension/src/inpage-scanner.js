/**
 * In-Page HTTPS Camera Scanner Modal for MDAC (iOS Mises Browser & Android).
 * Runs directly on https://imigresen-online.imi.gov.my so iOS WKWebView allows
 * BOTH live rear camera (getUserMedia) AND native iPhone Camera photo capture
 * (<input type="file" accept="image/*" capture="environment"> without display:none).
 * Delegates 100% offline Tesseract OCR to a hidden extension iframe (ocr-bridge.html).
 */
(function (root) {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const GUIDE_REGION = { left: 0.04, top: 0.34, width: 0.92, height: 0.26 };

  function createInPageScanner(deps) {
    const Presets = deps.Presets;
    const Parser = deps.Parser;
    const Preprocess = deps.Preprocess;
    const onApply = deps.onApply;
    const onOpenOptions = deps.onOpenOptions;

    let modalEl = null;
    let bridgeIframe = null;
    let bridgeOrigin = '';
    let bridgeReady = false;
    let bridgeFailed = false;
    let reqCounter = 0;
    const pendingReqs = new Map();

    let mediaStream = null;
    let videoTrack = null;
    let torchOn = false;
    let isScanningFrame = false;
    let autoScanTimer = null;
    let activeNameOrder = 'surname_first';

    const workCanvas = document.createElement('canvas');
    const binCanvas = document.createElement('canvas');
    const rotCanvas = document.createElement('canvas');

    // DOM refs populated on mount
    let ui = {};

    function setStatus(text, tone) {
      if (!ui.statusPill) return;
      ui.statusPill.textContent = text;
      ui.statusPill.className = 'mdac-sc-status' + (tone ? ` mdac-sc-status--${tone}` : '');
    }

    function ensureBridge() {
      if (bridgeIframe) return;
      const bridgeUrl = ext.runtime.getURL('src/ocr-bridge.html');
      try {
        bridgeOrigin = new URL(bridgeUrl).origin;
      } catch (_e) {
        bridgeOrigin = '*';
      }

      bridgeIframe = document.createElement('iframe');
      bridgeIframe.id = 'mdac-ext-ocr-bridge';
      bridgeIframe.src = bridgeUrl;
      bridgeIframe.setAttribute('aria-hidden', 'true');
      bridgeIframe.style.cssText =
        'position:fixed;width:1px;height:1px;left:-9999px;top:-9999px;opacity:0;pointer-events:none;border:0;';
      document.body.appendChild(bridgeIframe);

      // Guard against unexpected iframe block
      setTimeout(() => {
        if (!bridgeReady && !bridgeFailed) {
          setStatus('Enjin OCR masih dimuatkan (kali pertama ~2-5 saat)...', '');
        }
      }, 4000);
    }

    function onBridgeMessage(event) {
      if (!bridgeIframe || event.source !== bridgeIframe.contentWindow) return;
      const msg = event.data;
      if (!msg || msg.source !== 'mdac-ocr-bridge') return;

      if (msg.type === 'OCR_PROGRESS') {
        if (!bridgeReady) {
          setStatus(`Memuatkan OCR offline... ${msg.progress || 0}%`, '');
        }
      } else if (msg.type === 'OCR_READY') {
        bridgeReady = true;
        bridgeFailed = false;
        if (ui.captureBtn && mediaStream) ui.captureBtn.disabled = false;
        setStatus(
          mediaStream
            ? 'Sedia — halakan kamera ke kod MRZ pasport'
            : 'Enjin OCR siap — tekan butang Kamera iPhone / Galeri',
          'ready'
        );
        scheduleAutoScan();
      } else if (msg.type === 'OCR_ERROR') {
        bridgeFailed = true;
        setStatus('Ralat enjin OCR: ' + (msg.error || 'tidak diketahui'), 'warn');
        for (const [, pending] of pendingReqs) {
          pending.reject(new Error(msg.error || 'OCR error'));
        }
        pendingReqs.clear();
      } else if (msg.type === 'OCR_RESULT') {
        const pending = pendingReqs.get(msg.reqId);
        if (pending) {
          pendingReqs.delete(msg.reqId);
          if (msg.ok) pending.resolve(msg);
          else pending.reject(new Error(msg.error || 'OCR failed'));
        }
      }
    }

    window.addEventListener('message', onBridgeMessage);

    function waitForBridgeReady(timeoutMs) {
      if (bridgeReady) return Promise.resolve(true);
      ensureBridge();
      return new Promise((resolve) => {
        const start = Date.now();
        const check = () => {
          if (bridgeReady) return resolve(true);
          if (bridgeFailed || Date.now() - start > (timeoutMs || 8000)) return resolve(false);
          setTimeout(check, 200);
        };
        check();
      });
    }

    async function fallbackToScannerTabWithImages(images) {
      await Presets.storageSet({
        mdac_pending_photo_v1: {
          timestamp: Date.now(),
          images,
          nameOrder: activeNameOrder
        }
      });
      close();
      try {
        ext.runtime.sendMessage({ type: 'OPEN_SCANNER', forceTab: true, pendingPhoto: true }, (resp) => {
          if ((ext.runtime && ext.runtime.lastError) || !resp || !resp.ok) {
            window.open(ext.runtime.getURL('src/scanner.html?pendingPhoto=1'), '_blank');
          }
        });
      } catch (_e) {
        window.open(ext.runtime.getURL('src/scanner.html?pendingPhoto=1'), '_blank');
      }
    }

    function recognizeImages(dataUrls, acceptPartial) {
      return new Promise((resolve, reject) => {
        if (!bridgeIframe || !bridgeIframe.contentWindow) {
          reject(new Error('Enjin OCR belum bersedia.'));
          return;
        }
        const reqId = ++reqCounter;
        const timer = setTimeout(() => {
          pendingReqs.delete(reqId);
          reject(new Error('Masa imbasan tamat. Cuba lagi.'));
        }, 25000);

        pendingReqs.set(reqId, {
          resolve: (res) => {
            clearTimeout(timer);
            resolve(res);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          }
        });

        bridgeIframe.contentWindow.postMessage(
          {
            source: 'mdac-inpage-scanner',
            type: 'RECOGNIZE',
            reqId,
            images: dataUrls,
            nameOrder: activeNameOrder,
            acceptPartial: Boolean(acceptPartial)
          },
          '*'
        );
      });
    }

    function makeDualPassDataUrls(grayCanvas) {
      Preprocess.enhanceGrayscale(grayCanvas);
      const url1 = grayCanvas.toDataURL('image/jpeg', 0.9);
      Preprocess.adaptiveThreshold(grayCanvas, binCanvas, 0.14, 0.11);
      const url2 = binCanvas.toDataURL('image/png');
      return [url1, url2];
    }

    function clearAutoScan() {
      if (autoScanTimer) {
        clearTimeout(autoScanTimer);
        autoScanTimer = null;
      }
    }

    function scheduleAutoScan() {
      clearAutoScan();
      if (!modalEl || modalEl.hidden) return;
      const baseReady =
        ui.autoScanToggle &&
        ui.autoScanToggle.checked &&
        bridgeReady &&
        ui.resultSheet.hidden &&
        ui.manualModal.hidden &&
        !document.hidden &&
        Boolean(mediaStream);

      if (!baseReady) {
        if (ui.scanline) ui.scanline.classList.add('paused');
        return;
      }

      if (ui.video.readyState < 2 || ui.video.videoWidth === 0) {
        if (ui.scanline) ui.scanline.classList.remove('paused');
        autoScanTimer = setTimeout(scheduleAutoScan, 250);
        return;
      }

      if (ui.scanline) ui.scanline.classList.remove('paused');
      autoScanTimer = setTimeout(async () => {
        await scanCurrentVideoFrame(false);
        scheduleAutoScan();
      }, 450);
    }

    async function scanCurrentVideoFrame(isManualCapture) {
      if (!bridgeReady || isScanningFrame || !mediaStream || ui.video.readyState < 2) return;
      isScanningFrame = true;

      try {
        if (isManualCapture) {
          ui.captureBtn.disabled = true;
          setStatus('Sedang membaca kod MRZ...', '');
        }

        const stageRect = ui.video.getBoundingClientRect();
        const crop = Preprocess.computeCoverCrop(
          ui.video.videoWidth,
          ui.video.videoHeight,
          stageRect.width || window.innerWidth,
          stageRect.height || window.innerHeight,
          GUIDE_REGION
        );

        Preprocess.cropToCanvas(ui.video, crop, workCanvas, 1100);
        const urls = makeDualPassDataUrls(workCanvas);
        const res = await recognizeImages(urls, isManualCapture);

        if (res && res.parsed) {
          ui.guideBox.classList.add('locked');
          if (navigator.vibrate) navigator.vibrate([70, 30, 70]);
          showResultSheet(res.parsed);
        } else if (isManualCapture) {
          setStatus('Kod MRZ tidak jelas — dekatkan & ratakan pasport dalam kotak hijau', 'warn');
        }
      } catch (err) {
        if (isManualCapture) {
          setStatus('Ralat imbasan: ' + (err.message || err), 'warn');
        }
      } finally {
        isScanningFrame = false;
        if (bridgeReady && mediaStream && ui.captureBtn) ui.captureBtn.disabled = false;
      }
    }

    async function scanPhotoFile(file) {
      if (!file) return;
      clearAutoScan();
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

        // Prepare candidate strips up front
        const stripCrop = {
          sx: 0,
          sy: Math.round(img.naturalHeight * 0.55),
          sw: img.naturalWidth,
          sh: Math.max(1, Math.round(img.naturalHeight * 0.45))
        };
        const fullCrop = { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight };

        const okReady = await waitForBridgeReady(8000);
        if (!okReady) {
          // Iframe bridge blocked on this browser — pass lightweight preprocessed strips to scanner.html
          Preprocess.cropToCanvas(img, stripCrop, workCanvas, 1200);
          const stripUrls = makeDualPassDataUrls(workCanvas);
          Preprocess.cropToCanvas(img, fullCrop, workCanvas, 1200);
          const fullUrls = makeDualPassDataUrls(workCanvas);
          setStatus('Membuka enjin OCR offline untuk baca gambar...', '');
          await fallbackToScannerTabWithImages([...stripUrls, ...fullUrls]);
          return;
        }

        let bestPartial = null;
        const keepBest = (p) => {
          if (p && (!bestPartial || p.score > bestPartial.score)) bestPartial = p;
        };

        // 1) Bottom 45% strip (standard full passport page photo)
        Preprocess.cropToCanvas(img, stripCrop, workCanvas, 1250);
        let res = await recognizeImages(makeDualPassDataUrls(workCanvas), true);
        if (res.parsed && res.parsed.allCriticalValid) return showResultSheet(res.parsed);
        keepBest(res.parsed);

        // 2) Full image (if user zoomed directly onto the MRZ)
        Preprocess.cropToCanvas(img, fullCrop, workCanvas, 1250);
        res = await recognizeImages(makeDualPassDataUrls(workCanvas), true);
        if (res.parsed && res.parsed.allCriticalValid) return showResultSheet(res.parsed);
        keepBest(res.parsed);

        // 3) Sideways iPhone photo fallback (90° & 270°)
        for (const deg of [90, 270]) {
          Preprocess.cropToCanvas(img, fullCrop, workCanvas, 1250);
          Preprocess.rotateCanvas(workCanvas, deg, rotCanvas);
          const rStrip = {
            sx: 0,
            sy: Math.round(rotCanvas.height * 0.50),
            sw: rotCanvas.width,
            sh: Math.max(1, Math.round(rotCanvas.height * 0.50))
          };
          Preprocess.cropToCanvas(rotCanvas, rStrip, workCanvas, 1250);
          res = await recognizeImages(makeDualPassDataUrls(workCanvas), true);
          if (res.parsed && res.parsed.allCriticalValid) return showResultSheet(res.parsed);
          keepBest(res.parsed);
        }

        if (bestPartial) {
          showResultSheet(bestPartial);
        } else {
          setStatus('Kod MRZ tidak ditemui. Cuba ambil gambar lebih dekat & melintang pada 2 baris bawah pasport.', 'warn');
          scheduleAutoScan();
        }
      } catch (err) {
        setStatus('Gagal membaca gambar: ' + (err.message || err), 'warn');
        scheduleAutoScan();
      }
    }

    async function requestCameraStream() {
      const attempts = [
        {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        },
        { video: { facingMode: 'environment' }, audio: false },
        { video: true, audio: false }
      ];
      let lastErr = null;
      for (const constraints of attempts) {
        try {
          return await navigator.mediaDevices.getUserMedia(constraints);
        } catch (err) {
          lastErr = err;
          if (err && err.name === 'NotAllowedError') break;
        }
      }
      throw lastErr || new Error('Camera unavailable');
    }

    async function startCamera() {
      ui.fallbackBox.hidden = true;
      stopCamera();

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        ui.fallbackText.textContent =
          'Gunakan butang kamera iPhone di bawah untuk tangkap gambar pasport — diproses 100% offline.';
        ui.fallbackBox.hidden = false;
        ui.captureBtn.disabled = true;
        return;
      }

      try {
        mediaStream = await requestCameraStream();

        ui.video.srcObject = mediaStream;
        ui.video.setAttribute('playsinline', 'true');
        ui.video.setAttribute('webkit-playsinline', 'true');
        await ui.video.play();

        videoTrack = mediaStream.getVideoTracks()[0] || null;
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities();
          if (caps && caps.torch) ui.torchBtn.hidden = false;
        }

        if (bridgeReady) {
          ui.captureBtn.disabled = false;
          setStatus('Sedia — halakan kamera ke kod MRZ pasport', 'ready');
          scheduleAutoScan();
        }
      } catch (err) {
        const errDetail = err ? `${err.name || 'Error'}: ${err.message || ''}`.trim() : 'Tidak dibenarkan';
        console.warn('[MDAC InPage Scanner] Camera fallback:', errDetail);
        ui.fallbackText.textContent =
          `Kamera langsung tidak aktif (${errDetail}). Tekan butang hijau di bawah untuk guna Kamera iPhone terus.`;
        ui.fallbackBox.hidden = false;
        ui.captureBtn.disabled = true;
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
      if (ui.torchBtn) {
        ui.torchBtn.classList.remove('active');
        ui.torchBtn.hidden = true;
      }
    }

    async function loadPresetsDropdown() {
      const { presets, activeId } = await Presets.loadPresetsState();
      ui.presetSelect.innerHTML = '';
      for (const p of presets) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.presetName || 'Lalai Utama';
        if (p.id === activeId) opt.selected = true;
        ui.presetSelect.appendChild(opt);
      }
      const active = presets.find((p) => p.id === activeId) || presets[0];
      activeNameOrder = (active && active.nameOrder) || 'surname_first';
    }

    function showResultSheet(parsed) {
      clearAutoScan();
      if (ui.scanline) ui.scanline.classList.add('paused');

      ui.resName.value = parsed.name || '';
      ui.resPassNo.value = parsed.passportNo || '';
      ui.resNationality.value = parsed.nationality || '';
      ui.resDob.value = parsed.dateOfBirth || '';
      ui.resExpiry.value = parsed.dateOfExpiry || '';
      ui.resSex.value = parsed.sex || '';
      ui.rawMrzPre.textContent = (parsed.rawLines || []).join('\n');

      if (parsed.allCriticalValid) {
        ui.verifyBadge.textContent = parsed.fullyVerified
          ? '✅ Sahih Penuh (ICAO 9303)'
          : '✅ Nombor Pasport & Tarikh Sahih';
        ui.verifyBadge.className = 'mdac-sc-badge mdac-sc-badge--ok';
      } else {
        const issues = [];
        if (!parsed.checks.passportNumber) issues.push('No. Pasport');
        if (!parsed.checks.dateOfBirth) issues.push('Tarikh Lahir');
        if (!parsed.checks.dateOfExpiry) issues.push('Tarikh Luput');
        ui.verifyBadge.textContent = `⚠️ Sila semak: ${issues.join(', ')}`;
        ui.verifyBadge.className = 'mdac-sc-badge mdac-sc-badge--warn';
      }

      ui.resultSheet.hidden = false;
    }

    function hideResultSheet() {
      ui.resultSheet.hidden = true;
      ui.guideBox.classList.remove('locked');
      setStatus(
        mediaStream
          ? 'Sedia — halakan kamera ke kod MRZ pasport'
          : 'Enjin OCR siap — tekan butang Kamera iPhone / Galeri',
        'ready'
      );
      scheduleAutoScan();
    }

    function mountModal() {
      if (modalEl) return;

      modalEl = document.createElement('div');
      modalEl.id = 'mdac-inpage-scanner';
      modalEl.hidden = true;
      modalEl.innerHTML = `
        <div class="mdac-sc-app">
          <div class="mdac-sc-topbar">
            <div class="mdac-sc-title-wrap">
              <span class="mdac-sc-pill">OFFLINE</span>
              <span class="mdac-sc-title">Imbas MRZ Pasport</span>
            </div>
            <div class="mdac-sc-top-actions">
              <button type="button" class="mdac-sc-icon-btn" id="mdacScTorch" title="Lampu Suluh" hidden>🔦</button>
              <button type="button" class="mdac-sc-icon-btn" id="mdacScClose" title="Tutup">✕</button>
            </div>
          </div>

          <div class="mdac-sc-stage">
            <video id="mdacScVideo" autoplay muted playsinline webkit-playsinline="true"></video>
            <div class="mdac-sc-overlay" aria-hidden="true">
              <div class="mdac-sc-mask-top">
                <div class="mdac-sc-hint">Selarikan 2 baris kod <code>P&lt;...</code> di bawah pasport dalam kotak hijau</div>
              </div>
              <div class="mdac-sc-mask-mid">
                <div class="mdac-sc-mask-side"></div>
                <div class="mdac-sc-guide" id="mdacScGuide">
                  <span class="mdac-sc-c tl"></span>
                  <span class="mdac-sc-c tr"></span>
                  <span class="mdac-sc-c bl"></span>
                  <span class="mdac-sc-c br"></span>
                  <div class="mdac-sc-scanline" id="mdacScScanline"></div>
                </div>
                <div class="mdac-sc-mask-side"></div>
              </div>
              <div class="mdac-sc-mask-bottom">
                <div class="mdac-sc-status" id="mdacScStatus">Memuatkan enjin OCR offline...</div>
              </div>
            </div>

            <div class="mdac-sc-fallback" id="mdacScFallback" hidden>
              <div class="mdac-sc-fb-icon">📷</div>
              <div class="mdac-sc-fb-title">Kamera Pasport iPhone / Foto</div>
              <p class="mdac-sc-fb-text" id="mdacScFallbackText"></p>
              <p class="mdac-sc-fb-sub">Pastikan 2 baris kod <code>P&lt;...</code> di bawah pasport jelas dan tidak silau.</p>
              <div class="mdac-sc-file-wrap mdac-sc-btn mdac-sc-btn--green mdac-sc-fb-big">
                <span>📸 Buka Kamera iPhone (Tangkap Pasport)</span>
                <input type="file" id="mdacScNativeCam" class="mdac-sc-real-file-input" accept="image/*" capture="environment" />
              </div>
              <div class="mdac-sc-file-wrap mdac-sc-btn mdac-sc-btn--ghost mdac-sc-fb-sec">
                <span>🖼️ Pilih Gambar Dari Galeri</span>
                <input type="file" id="mdacScFallbackGallery" class="mdac-sc-real-file-input" accept="image/*" />
              </div>
              <button type="button" id="mdacScRetryCam" class="mdac-sc-btn mdac-sc-btn--ghost mdac-sc-fb-sec">🔄 Cuba Kamera Langsung Semula</button>
            </div>
          </div>

          <div class="mdac-sc-controls">
            <div class="mdac-sc-row">
              <label class="mdac-sc-toggle">
                <input type="checkbox" id="mdacScAuto" checked />
                <span>Auto</span>
              </label>
              <button type="button" id="mdacScCapture" class="mdac-sc-btn mdac-sc-btn--green mdac-sc-flex1" disabled>
                📸 Imbas Sekarang
              </button>
            </div>
            <div class="mdac-sc-row mdac-sc-row--sub">
              <div class="mdac-sc-file-wrap mdac-sc-btn mdac-sc-btn--ghost mdac-sc-flex1">
                <span>📷 Foto</span>
                <input type="file" id="mdacScQuickCam" class="mdac-sc-real-file-input" accept="image/*" capture="environment" />
              </div>
              <div class="mdac-sc-file-wrap mdac-sc-btn mdac-sc-btn--ghost mdac-sc-flex1">
                <span>🖼️ Galeri</span>
                <input type="file" id="mdacScGallery" class="mdac-sc-real-file-input" accept="image/*" />
              </div>
              <button type="button" id="mdacScManualBtn" class="mdac-sc-btn mdac-sc-btn--ghost mdac-sc-flex1">⌨️ MRZ</button>
              <button type="button" id="mdacScOptBtn" class="mdac-sc-btn mdac-sc-btn--ghost mdac-sc-flex1">⚙️ Preset</button>
            </div>
          </div>

          <!-- Review Sheet -->
          <div class="mdac-sc-sheet" id="mdacScSheet" hidden>
            <div class="mdac-sc-sheet-head">
              <div>
                <div class="mdac-sc-sheet-title">Butiran Pasport Dikesan</div>
                <div id="mdacScVerify" class="mdac-sc-badge mdac-sc-badge--ok">✅ Sahih ICAO 9303</div>
              </div>
              <button type="button" id="mdacScRescanTop" class="mdac-sc-icon-btn mdac-sc-icon-btn--light">🔄</button>
            </div>

            <div class="mdac-sc-sheet-body">
              <div class="mdac-sc-field">
                <label>Nama Penuh (Name)</label>
                <input type="text" id="mdacScResName" maxlength="60" autocomplete="off" />
              </div>
              <div class="mdac-sc-grid2">
                <div class="mdac-sc-field">
                  <label>No. Pasport</label>
                  <input type="text" id="mdacScResPass" maxlength="12" autocomplete="off" />
                </div>
                <div class="mdac-sc-field">
                  <label>Warganegara (ISO-3)</label>
                  <input type="text" id="mdacScResNat" maxlength="3" autocomplete="off" />
                </div>
              </div>
              <div class="mdac-sc-grid2">
                <div class="mdac-sc-field">
                  <label>Tarikh Lahir (DD/MM/YYYY)</label>
                  <input type="text" id="mdacScResDob" placeholder="DD/MM/YYYY" autocomplete="off" />
                </div>
                <div class="mdac-sc-field">
                  <label>Tarikh Luput (DD/MM/YYYY)</label>
                  <input type="text" id="mdacScResExp" placeholder="DD/MM/YYYY" autocomplete="off" />
                </div>
              </div>
              <div class="mdac-sc-grid2">
                <div class="mdac-sc-field">
                  <label>Jantina</label>
                  <select id="mdacScResSex">
                    <option value="">-- Pilih --</option>
                    <option value="1">MALE</option>
                    <option value="2">FEMALE</option>
                  </select>
                </div>
                <div class="mdac-sc-field">
                  <label>Preset Lalai</label>
                  <select id="mdacScPresetSel"></select>
                </div>
              </div>
              <label class="mdac-sc-check">
                <input type="checkbox" id="mdacScIncPreset" checked />
                <span>Auto-isi sekali maklumat lalai (Emel, Telefon, Penginapan &amp; Alamat)</span>
              </label>
              <div class="mdac-sc-note">
                ℹ️ <strong>Tarikh Ketibaan</strong> &amp; <strong>Tarikh Berlepas</strong> dibiarkan kosong untuk anda isi sendiri di borang MDAC.
              </div>
              <details class="mdac-sc-raw">
                <summary>Lihat teks MRZ mentah</summary>
                <pre id="mdacScRawPre"></pre>
              </details>
            </div>

            <div class="mdac-sc-sheet-foot">
              <button type="button" id="mdacScRescanBtn" class="mdac-sc-btn mdac-sc-btn--gray">🔄 Semula</button>
              <button type="button" id="mdacScApplyBtn" class="mdac-sc-btn mdac-sc-btn--green mdac-sc-flex1">✅ Auto-Isi MDAC</button>
            </div>
          </div>

          <!-- Manual MRZ Modal -->
          <div class="mdac-sc-modal-bg" id="mdacScManualModal" hidden>
            <div class="mdac-sc-modal">
              <div class="mdac-sc-modal-title">Tampal 2 Baris Kod MRZ</div>
              <textarea id="mdacScManualInput" rows="3" spellcheck="false" placeholder="P<IDNRAHMAN<<BUDI<<<<<<<<<<<<<<<<<<<<<<<<<<<&#10;C123456784IDN9005152M3008207<<<<<<<<<<<<<<02"></textarea>
              <div id="mdacScManualErr" class="mdac-sc-modal-err" hidden></div>
              <div class="mdac-sc-row">
                <button type="button" id="mdacScManualCancel" class="mdac-sc-btn mdac-sc-btn--gray mdac-sc-flex1">Batal</button>
                <button type="button" id="mdacScManualOk" class="mdac-sc-btn mdac-sc-btn--green mdac-sc-flex1">Hurai MRZ</button>
              </div>
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(modalEl);

      const q = (sel) => modalEl.querySelector(sel);
      ui = {
        video: q('#mdacScVideo'),
        guideBox: q('#mdacScGuide'),
        scanline: q('#mdacScScanline'),
        statusPill: q('#mdacScStatus'),
        torchBtn: q('#mdacScTorch'),
        closeBtn: q('#mdacScClose'),
        fallbackBox: q('#mdacScFallback'),
        fallbackText: q('#mdacScFallbackText'),
        retryCamBtn: q('#mdacScRetryCam'),
        autoScanToggle: q('#mdacScAuto'),
        captureBtn: q('#mdacScCapture'),
        nativeCamInput: q('#mdacScNativeCam'),
        fallbackGalleryInput: q('#mdacScFallbackGallery'),
        quickCamInput: q('#mdacScQuickCam'),
        galleryInput: q('#mdacScGallery'),
        manualBtn: q('#mdacScManualBtn'),
        optBtn: q('#mdacScOptBtn'),
        resultSheet: q('#mdacScSheet'),
        verifyBadge: q('#mdacScVerify'),
        resName: q('#mdacScResName'),
        resPassNo: q('#mdacScResPass'),
        resNationality: q('#mdacScResNat'),
        resDob: q('#mdacScResDob'),
        resExpiry: q('#mdacScResExp'),
        resSex: q('#mdacScResSex'),
        presetSelect: q('#mdacScPresetSel'),
        includePresetCheck: q('#mdacScIncPreset'),
        rawMrzPre: q('#mdacScRawPre'),
        rescanTopBtn: q('#mdacScRescanTop'),
        rescanBtn: q('#mdacScRescanBtn'),
        applyBtn: q('#mdacScApplyBtn'),
        manualModal: q('#mdacScManualModal'),
        manualInput: q('#mdacScManualInput'),
        manualErr: q('#mdacScManualErr'),
        manualCancel: q('#mdacScManualCancel'),
        manualOk: q('#mdacScManualOk')
      };

      const onFileChange = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (file) scanPhotoFile(file);
      };

      ui.nativeCamInput.addEventListener('change', onFileChange);
      ui.fallbackGalleryInput.addEventListener('change', onFileChange);
      ui.quickCamInput.addEventListener('change', onFileChange);
      ui.galleryInput.addEventListener('change', onFileChange);

      ui.torchBtn.addEventListener('click', async () => {
        if (!videoTrack) return;
        try {
          torchOn = !torchOn;
          await videoTrack.applyConstraints({ advanced: [{ torch: torchOn }] });
          ui.torchBtn.classList.toggle('active', torchOn);
        } catch (_e) {
          torchOn = false;
          ui.torchBtn.classList.remove('active');
        }
      });

      ui.closeBtn.addEventListener('click', close);
      ui.retryCamBtn.addEventListener('click', startCamera);
      ui.autoScanToggle.addEventListener('change', scheduleAutoScan);
      ui.captureBtn.addEventListener('click', () => scanCurrentVideoFrame(true));
      ui.optBtn.addEventListener('click', () => {
        close();
        if (onOpenOptions) onOpenOptions();
      });

      ui.rescanTopBtn.addEventListener('click', hideResultSheet);
      ui.rescanBtn.addEventListener('click', hideResultSheet);

      ui.applyBtn.addEventListener('click', async () => {
        const passportPayload = {
          name: Presets.sanitizeName(ui.resName.value),
          passportNo: Presets.sanitizePassportNo(ui.resPassNo.value),
          nationality: String(ui.resNationality.value || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3),
          dateOfBirth: String(ui.resDob.value || '').trim(),
          dateOfExpiry: String(ui.resExpiry.value || '').trim(),
          sex: ui.resSex.value,
          sexLabel: ui.resSex.value === '1' ? 'MALE' : ui.resSex.value === '2' ? 'FEMALE' : ''
        };

        const chosenPresetId = ui.presetSelect.value || null;
        if (chosenPresetId) {
          const st = await Presets.loadPresetsState();
          await Presets.savePresetsState(st.presets, chosenPresetId);
        }

        const includePreset = ui.includePresetCheck.checked;
        close();
        if (onApply) {
          await onApply({ passport: passportPayload, presetId: chosenPresetId, includePreset });
        }
      });

      ui.manualBtn.addEventListener('click', () => {
        clearAutoScan();
        ui.manualErr.hidden = true;
        ui.manualModal.hidden = false;
        ui.manualInput.focus();
      });

      ui.manualCancel.addEventListener('click', () => {
        ui.manualModal.hidden = true;
        scheduleAutoScan();
      });

      ui.manualOk.addEventListener('click', () => {
        const parsed = Parser.parseMRZText(ui.manualInput.value, { nameOrder: activeNameOrder });
        if (!parsed) {
          ui.manualErr.textContent = 'Format kod MRZ tidak sah (perlu 2 baris pasport 44 aksara).';
          ui.manualErr.hidden = false;
          return;
        }
        ui.manualModal.hidden = true;
        showResultSheet(parsed);
      });
    }

    function open() {
      mountModal();
      ensureBridge();
      ui.resultSheet.hidden = true;
      ui.manualModal.hidden = true;
      ui.guideBox.classList.remove('locked');
      modalEl.hidden = false;
      document.documentElement.style.overflow = 'hidden';
      setStatus(
        bridgeReady ? 'Membuka kamera...' : 'Memuatkan enjin OCR offline...',
        bridgeReady ? 'ready' : ''
      );
      // Invoke startCamera() synchronously inside the click gesture for iOS WKWebView
      startCamera();
      loadPresetsDropdown();
    }

    function close() {
      stopCamera();
      if (modalEl) modalEl.hidden = true;
      document.documentElement.style.overflow = '';
    }

    return { open, close };
  }

  const api = { create: createInPageScanner };
  root.MDACInPageScanner = api;
  if (typeof window !== 'undefined') window.MDACInPageScanner = api;
})(typeof self !== 'undefined' ? self : this);
