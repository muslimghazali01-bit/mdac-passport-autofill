/**
 * Extension background worker / script.
 * Coordinates opening the full-screen camera scanner tab and returning scanned
 * passport data cleanly back to the active MDAC registration tab.
 */
(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const MDAC_URL_PATTERN = 'https://imigresen-online.imi.gov.my/mdac/*';
  const MDAC_REGISTER_URL = 'https://imigresen-online.imi.gov.my/mdac/main?registerMain';

  function queryTabs(queryInfo) {
    return new Promise((resolve) => {
      try {
        const res = ext.tabs.query(queryInfo, (tabs) => resolve(tabs || []));
        if (res && typeof res.then === 'function') {
          res.then((tabs) => resolve(tabs || [])).catch(() => resolve([]));
        }
      } catch (_err) {
        resolve([]);
      }
    });
  }

  function createTab(createProperties) {
    return new Promise((resolve) => {
      try {
        const res = ext.tabs.create(createProperties, (tab) => resolve(tab || null));
        if (res && typeof res.then === 'function') {
          res.then((tab) => resolve(tab || null)).catch(() => resolve(null));
        }
      } catch (_err) {
        resolve(null);
      }
    });
  }

  function updateTab(tabId, props) {
    return new Promise((resolve) => {
      try {
        const res = ext.tabs.update(tabId, props, (tab) => resolve(tab || null));
        if (res && typeof res.then === 'function') {
          res.then((tab) => resolve(tab || null)).catch(() => resolve(null));
        }
      } catch (_err) {
        resolve(null);
      }
    });
  }

  function removeTab(tabId) {
    return new Promise((resolve) => {
      try {
        const res = ext.tabs.remove(tabId, () => resolve());
        if (res && typeof res.then === 'function') {
          res.then(() => resolve()).catch(() => resolve());
        }
      } catch (_err) {
        resolve();
      }
    });
  }

  function sendTabMessage(tabId, message) {
    return new Promise((resolve) => {
      try {
        const res = ext.tabs.sendMessage(tabId, message, (resp) => {
          void ext.runtime.lastError;
          resolve(resp || null);
        });
        if (res && typeof res.then === 'function') {
          res.then((resp) => resolve(resp || null)).catch(() => resolve(null));
        }
      } catch (_err) {
        resolve(null);
      }
    });
  }

  function storageSet(obj) {
    return new Promise((resolve) => {
      try {
        const res = ext.storage.local.set(obj, () => resolve());
        if (res && typeof res.then === 'function') {
          res.then(() => resolve()).catch(() => resolve());
        }
      } catch (_err) {
        resolve();
      }
    });
  }

  async function findMdacTab(preferredTabId) {
    const mdacTabs = await queryTabs({ url: MDAC_URL_PATTERN });
    if (preferredTabId) {
      const exact = mdacTabs.find((t) => t.id === preferredTabId);
      if (exact) return exact;
    }
    const registerTab = mdacTabs.find((t) => t.url && t.url.includes('registerMain'));
    return registerTab || mdacTabs[0] || null;
  }

  async function openScannerTab(returnTabId, pendingPhoto) {
    const baseUrl = ext.runtime.getURL('src/scanner.html');
    const qs = new URLSearchParams();
    if (returnTabId) qs.set('returnTabId', String(returnTabId));
    if (pendingPhoto) qs.set('pendingPhoto', '1');
    const targetUrl = qs.toString() ? `${baseUrl}?${qs.toString()}` : baseUrl;

    // Close any old scanner tabs so camera stream is never locked by a background tab
    const existingScanners = await queryTabs({ url: `${baseUrl}*` });
    for (const tab of existingScanners) {
      if (tab.id) await removeTab(tab.id);
    }

    await createTab({ url: targetUrl, active: true });
  }

  async function openOptionsTab() {
    const url = ext.runtime.getURL('src/options.html');
    const existing = await queryTabs({ url: `${url}*` });
    if (existing.length > 0 && existing[0].id) {
      await updateTab(existing[0].id, { active: true });
      return;
    }
    await createTab({ url, active: true });
  }

  ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === 'OPEN_SCANNER') {
      (async () => {
        if (msg.forceTab) {
          const returnTabId = msg.returnTabId || (sender && sender.tab ? sender.tab.id : null);
          await openScannerTab(returnTabId, Boolean(msg.pendingPhoto));
          sendResponse({ ok: true, mode: 'tab' });
          return;
        }
        // Default on all platforms (especially Mises iOS): open/focus HTTPS MDAC page so camera runs on HTTPS origin
        await storageSet({ mdac_open_scanner_on_load: Date.now() });
        const mdacTab = await findMdacTab(msg.returnTabId || null);
        if (mdacTab && mdacTab.id) {
          await updateTab(mdacTab.id, { active: true });
          const resp = await sendTabMessage(mdacTab.id, { type: 'OPEN_INPAGE_SCANNER' });
          if (resp && resp.ok) {
            await storageSet({ mdac_open_scanner_on_load: null });
            sendResponse({ ok: true, mode: 'inpage' });
            return;
          }
        }
        await createTab({ url: MDAC_REGISTER_URL, active: true });
        sendResponse({ ok: true, mode: 'mdac_tab' });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    if (msg.type === 'OPEN_OPTIONS') {
      openOptionsTab()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    if (msg.type === 'APPLY_SCAN_TO_MDAC') {
      (async () => {
        const scanPayload = msg.scanPayload || {
          scanId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          timestamp: Date.now(),
          passport: msg.passport || null,
          presetId: msg.presetId || null,
          includePreset: msg.includePreset !== false
        };

        await storageSet({
          mdac_pending_scan_v1: scanPayload,
          mdac_last_scan_v1: scanPayload
        });

        let mdacTab = await findMdacTab(msg.returnTabId ? Number(msg.returnTabId) : null);
        if (!mdacTab) {
          mdacTab = await createTab({ url: MDAC_REGISTER_URL, active: true });
        } else {
          await updateTab(mdacTab.id, { active: true });
          // Send immediate fill message; content script also watches storage as fallback
          await sendTabMessage(mdacTab.id, { type: 'FILL_MDAC_FORM', payload: scanPayload });
        }

        // Close scanner tab after switching back to MDAC
        if (sender && sender.tab && sender.tab.id && (!mdacTab || sender.tab.id !== mdacTab.id)) {
          await removeTab(sender.tab.id);
        }

        sendResponse({ ok: true, tabId: mdacTab ? mdacTab.id : null });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    if (msg.type === 'FILL_ACTIVE_MDAC_PRESET_ONLY') {
      (async () => {
        const mdacTab = await findMdacTab(msg.tabId || null);
        if (!mdacTab) {
          sendResponse({ ok: false, error: 'Tiada tab MDAC yang dibuka.' });
          return;
        }
        await updateTab(mdacTab.id, { active: true });
        const resp = await sendTabMessage(mdacTab.id, {
          type: 'FILL_MDAC_FORM',
          payload: {
            scanId: `preset_${Date.now()}`,
            passport: null,
            presetId: msg.presetId || null,
            includePreset: true
          }
        });
        sendResponse(resp || { ok: true });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    return false;
  });
})();
