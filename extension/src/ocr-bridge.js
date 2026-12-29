/**
 * Offline OCR Bridge running inside a hidden extension iframe.
 * Receives preprocessed grayscale/binarized MRZ image data URLs via postMessage
 * from content.js (on HTTPS MDAC page) and returns parsed ICAO 9303 TD3 MRZ data.
 */
(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const Parser = window.MRZParser;
  const ALLOWED_ORIGIN = 'https://imigresen-online.imi.gov.my';

  let worker = null;
  let initPromise = null;

  function reply(payload) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        Object.assign({ source: 'mdac-ocr-bridge' }, payload),
        ALLOWED_ORIGIN
      );
    }
  }

  async function ensureWorker() {
    if (worker) return worker;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      const workerPath = ext.runtime.getURL('vendor/tesseract/worker.min.js');
      const corePath = ext.runtime.getURL('vendor/tesseract/');
      const langPath = ext.runtime.getURL('vendor/model/');

      const w = await window.Tesseract.createWorker('mrz', window.Tesseract.OEM.LSTM_ONLY, {
        workerPath,
        corePath,
        langPath,
        workerBlobURL: false,
        cacheMethod: 'none',
        logger: (m) => {
          if (!worker && m && typeof m.progress === 'number') {
            reply({ type: 'OCR_PROGRESS', progress: Math.round(m.progress * 100) });
          }
        },
        errorHandler: (err) => {
          reply({ type: 'OCR_ERROR', error: String(err && err.message ? err.message : err) });
        }
      });

      await w.setParameters({
        tessedit_pageseg_mode: window.Tesseract.PSM.SINGLE_BLOCK,
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<'
      });

      worker = w;
      reply({ type: 'OCR_READY' });
      return worker;
    })().catch((err) => {
      initPromise = null;
      reply({ type: 'OCR_ERROR', error: String(err && err.message ? err.message : err) });
      throw err;
    });

    return initPromise;
  }

  window.addEventListener('message', async (event) => {
    if (event.origin !== ALLOWED_ORIGIN) return;
    const msg = event.data;
    if (!msg || msg.source !== 'mdac-inpage-scanner') return;

    if (msg.type === 'INIT') {
      ensureWorker().catch(() => {});
      return;
    }

    if (msg.type === 'RECOGNIZE') {
      const { reqId, images, nameOrder, acceptPartial } = msg;
      try {
        const w = await ensureWorker();
        let best = null;
        let lastRawText = '';

        for (const dataUrl of (images || [])) {
          const { data } = await w.recognize(dataUrl);
          const rawText = (data && data.text) || '';
          lastRawText = rawText;
          const parsed = Parser.parseMRZText(rawText, { nameOrder: nameOrder || 'surname_first' });
          if (parsed) {
            if (!best || parsed.score > best.score) best = parsed;
            if (parsed.allCriticalValid) break;
          }
        }

        const chosen = best && (best.allCriticalValid || acceptPartial) ? best : null;
        reply({
          type: 'OCR_RESULT',
          reqId,
          ok: true,
          parsed: chosen,
          rawText: lastRawText
        });
      } catch (err) {
        reply({
          type: 'OCR_RESULT',
          reqId,
          ok: false,
          error: String(err && err.message ? err.message : err)
        });
      }
      return;
    }

    if (msg.type === 'TERMINATE') {
      if (worker) {
        const w = worker;
        worker = null;
        initPromise = null;
        w.terminate().catch(() => {});
      }
    }
  });

  // Notify parent iframe loaded and begin initializing offline OCR worker
  reply({ type: 'BRIDGE_LOADED' });
  ensureWorker().catch(() => {});
})();
