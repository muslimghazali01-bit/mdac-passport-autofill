(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const Presets = window.MDACPresets;
  const MDAC_URL = 'https://imigresen-online.imi.gov.my/mdac/main?registerMain';

  const presetSelect = document.getElementById('popupPresetSelect');
  const presetSummary = document.getElementById('presetSummary');
  const scanBtn = document.getElementById('scanBtn');
  const fillPresetBtn = document.getElementById('fillPresetBtn');
  const optionsBtn = document.getElementById('optionsBtn');
  const openMdacBtn = document.getElementById('openMdacBtn');
  const popupStatus = document.getElementById('popupStatus');

  let state = { presets: [], activeId: 'default' };

  function showStatus(msg) {
    popupStatus.textContent = msg;
    popupStatus.hidden = false;
  }

  function renderSummary(preset) {
    const parts = [];
    if (preset.email) parts.push(`Emel: ${preset.email}`);
    if (preset.accommodationAddress1) parts.push(`Alamat: ${preset.accommodationAddress1}`);
    if (preset.accommodationCity) parts.push(`Bandar: ${preset.accommodationCity}`);
    if (parts.length === 0) {
      presetSummary.textContent = 'Belum ditetapkan. Klik "Tetapkan / Edit Preset Lalai" untuk masukkan maklumat destinasi anda.';
    } else {
      presetSummary.textContent = parts.join(' • ');
    }
  }

  async function init() {
    state = await Presets.loadPresetsState();
    presetSelect.innerHTML = '';
    for (const p of state.presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.presetName || 'Lalai Utama';
      if (p.id === state.activeId) opt.selected = true;
      presetSelect.appendChild(opt);
    }
    const active = state.presets.find((p) => p.id === state.activeId) || state.presets[0];
    renderSummary(active);
  }

  presetSelect.addEventListener('change', async () => {
    state.activeId = presetSelect.value;
    await Presets.savePresetsState(state.presets, state.activeId);
    const active = state.presets.find((p) => p.id === state.activeId) || state.presets[0];
    renderSummary(active);
  });

  function isIOSDevice() {
    const ua = (navigator && navigator.userAgent) || '';
    const plat = (navigator && navigator.platform) || '';
    return /iPhone|iPad|iPod/i.test(ua) || (plat === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  }

  scanBtn.addEventListener('click', async () => {
    if (!isIOSDevice()) {
      // Android & Desktop: open dedicated top-level scanner.html tab (fast native camera + offline WASM)
      try {
        ext.runtime.sendMessage({ type: 'OPEN_SCANNER', forceTab: true }, (resp) => {
          if ((ext.runtime && ext.runtime.lastError) || !resp || !resp.ok) {
            ext.tabs.create({ url: ext.runtime.getURL('src/scanner.html'), active: true });
          }
          window.close();
        });
      } catch (_e) {
        ext.tabs.create({ url: ext.runtime.getURL('src/scanner.html'), active: true });
        window.close();
      }
      return;
    }

    // iOS / iPhone: route to HTTPS MDAC page for in-page camera modal
    await Presets.storageSet({ mdac_open_scanner_on_load: Date.now() });
    try {
      ext.runtime.sendMessage({ type: 'OPEN_SCANNER', preferInPage: true }, (resp) => {
        if ((ext.runtime && ext.runtime.lastError) || !resp || !resp.ok) {
          ext.tabs.create({ url: MDAC_URL, active: true });
        }
        window.close();
      });
    } catch (_e) {
      ext.tabs.create({ url: MDAC_URL, active: true });
      window.close();
    }
  });

  fillPresetBtn.addEventListener('click', () => {
    ext.runtime.sendMessage(
      { type: 'FILL_ACTIVE_MDAC_PRESET_ONLY', presetId: state.activeId },
      (resp) => {
        if (resp && resp.ok) {
          window.close();
        } else {
          showStatus((resp && resp.error) || 'Sila buka borang MDAC dahulu.');
        }
      }
    );
  });

  optionsBtn.addEventListener('click', () => {
    try {
      ext.runtime.sendMessage({ type: 'OPEN_OPTIONS' }, (resp) => {
        if ((ext.runtime && ext.runtime.lastError) || !resp || !resp.ok) {
          ext.tabs.create({ url: ext.runtime.getURL('src/options.html'), active: true });
        }
        window.close();
      });
    } catch (_e) {
      ext.tabs.create({ url: ext.runtime.getURL('src/options.html'), active: true });
      window.close();
    }
  });

  openMdacBtn.addEventListener('click', () => {
    ext.tabs.create({ url: MDAC_URL, active: true });
    window.close();
  });

  init();
})();
