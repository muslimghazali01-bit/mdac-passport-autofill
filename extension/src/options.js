(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const Presets = window.MDACPresets;

  const presetSwitcher = document.getElementById('presetSwitcher');
  const newPresetBtn = document.getElementById('newPresetBtn');
  const deletePresetBtn = document.getElementById('deletePresetBtn');
  const presetNameEl = document.getElementById('presetName');
  const form = document.getElementById('presetForm');

  const nameOrderEl = document.getElementById('nameOrder');
  const pobFollowEl = document.getElementById('pobFollowNationality');
  const customPobWrap = document.getElementById('customPobWrap');
  const pobEl = document.getElementById('pob');

  const emailEl = document.getElementById('email');
  const regionSelect = document.getElementById('regionSelect');
  const mobileEl = document.getElementById('mobile');

  const trvlModeEl = document.getElementById('trvlMode');
  const embarkEl = document.getElementById('embark');
  const vesselNmEl = document.getElementById('vesselNm');
  const stayEl = document.getElementById('accommodationStay');
  const addr1El = document.getElementById('accommodationAddress1');
  const addr2El = document.getElementById('accommodationAddress2');
  const addr1Hint = document.getElementById('addr1Hint');
  const addr2Hint = document.getElementById('addr2Hint');
  const stateEl = document.getElementById('accommodationState');
  const cityEl = document.getElementById('accommodationCity');
  const postcodeEl = document.getElementById('accommodationPostcode');

  const countryList = document.getElementById('countryCodesList');
  const saveStatus = document.getElementById('saveStatus');
  const openScannerBtn = document.getElementById('openScannerBtn');

  let state = { presets: [], activeId: 'default' };

  function populateStaticDropdowns() {
    Presets.COMMON_COUNTRIES.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.code;
      opt.label = c.label;
      countryList.appendChild(opt);
    });

    Presets.COMMON_DIAL_CODES.forEach((d) => {
      const opt = document.createElement('option');
      opt.value = `${d.code}|${d.label}`;
      opt.textContent = d.label;
      regionSelect.appendChild(opt);
    });

    Presets.TRAVEL_MODES.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.value;
      opt.textContent = m.label;
      trvlModeEl.appendChild(opt);
    });

    Presets.ACCOMMODATION_TYPES.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.value;
      opt.textContent = t.label;
      stayEl.appendChild(opt);
    });

    Presets.MALAYSIA_STATES.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s.value;
      opt.textContent = s.label;
      stateEl.appendChild(opt);
    });
  }

  function updateAddressPreview(inputEl, hintEl) {
    const raw = inputEl.value;
    const sanitized = Presets.sanitizeAlphanumeric(raw, 100);
    if (raw.trim() && raw.toUpperCase().trim() !== sanitized) {
      hintEl.textContent = `MDAC hanya benarkan huruf & nombor — akan diisi sebagai: "${sanitized}"`;
      hintEl.hidden = false;
    } else {
      hintEl.hidden = true;
    }
  }

  function renderPresetSwitcher() {
    presetSwitcher.innerHTML = '';
    for (const p of state.presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.presetName || 'Lalai Utama';
      if (p.id === state.activeId) opt.selected = true;
      presetSwitcher.appendChild(opt);
    }
    deletePresetBtn.disabled = state.presets.length <= 1;
  }

  function loadPresetIntoForm(preset) {
    presetNameEl.value = preset.presetName || '';
    nameOrderEl.value = preset.nameOrder || 'surname_first';
    pobFollowEl.checked = preset.pobFollowNationality !== false;
    customPobWrap.hidden = pobFollowEl.checked;
    pobEl.value = preset.pob || '';

    emailEl.value = preset.email || '';
    // Match region option
    const matchOpt = Array.from(regionSelect.options).find((opt) => {
      const [code, label] = opt.value.split('|');
      if (code !== (preset.regionCode || '')) return false;
      if (!preset.regionHint) return true;
      return label.toUpperCase().includes(preset.regionHint.toUpperCase());
    });
    regionSelect.value = matchOpt ? matchOpt.value : regionSelect.options[0].value;
    mobileEl.value = preset.mobile || '';

    trvlModeEl.value = preset.trvlMode || '';
    embarkEl.value = preset.embark || '';
    vesselNmEl.value = preset.vesselNm || '';
    stayEl.value = preset.accommodationStay || '';
    addr1El.value = preset.accommodationAddress1 || '';
    addr2El.value = preset.accommodationAddress2 || '';
    stateEl.value = preset.accommodationState || '';
    cityEl.value = preset.accommodationCity || '';
    postcodeEl.value = preset.accommodationPostcode || '';

    updateAddressPreview(addr1El, addr1Hint);
    updateAddressPreview(addr2El, addr2Hint);
  }

  function collectFormIntoPreset(existingId) {
    const [regionCode, regionLabel] = (regionSelect.value || '|').split('|');
    const hintMatch = /\)\s*(.+)$/.exec(regionLabel || '');
    return Presets.createEmptyPreset({
      id: existingId,
      presetName: presetNameEl.value.trim() || 'Lalai Utama',
      nameOrder: nameOrderEl.value,
      pobFollowNationality: pobFollowEl.checked,
      pob: String(pobEl.value || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3),
      email: emailEl.value.trim(),
      regionCode: regionCode || '',
      regionHint: hintMatch ? hintMatch[1].trim() : '',
      mobile: Presets.sanitizeDigits(mobileEl.value, 12),
      trvlMode: trvlModeEl.value,
      embark: String(embarkEl.value || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3),
      vesselNm: Presets.sanitizeAlphanumeric(vesselNmEl.value, 30),
      accommodationStay: stayEl.value,
      accommodationAddress1: Presets.sanitizeAlphanumeric(addr1El.value, 100),
      accommodationAddress2: Presets.sanitizeAlphanumeric(addr2El.value, 100),
      accommodationState: stateEl.value,
      accommodationCity: cityEl.value.trim().toUpperCase(),
      accommodationPostcode: Presets.sanitizeDigits(postcodeEl.value, 5)
    });
  }

  function showSaveStatus(msg) {
    saveStatus.textContent = msg;
    clearTimeout(saveStatus._t);
    saveStatus._t = setTimeout(() => {
      saveStatus.textContent = '';
    }, 3500);
  }

  pobFollowEl.addEventListener('change', () => {
    customPobWrap.hidden = pobFollowEl.checked;
  });

  addr1El.addEventListener('input', () => updateAddressPreview(addr1El, addr1Hint));
  addr2El.addEventListener('input', () => updateAddressPreview(addr2El, addr2Hint));

  presetSwitcher.addEventListener('change', async () => {
    state.activeId = presetSwitcher.value;
    await Presets.savePresetsState(state.presets, state.activeId);
    const active = state.presets.find((p) => p.id === state.activeId) || state.presets[0];
    loadPresetIntoForm(active);
    showSaveStatus(`Preset aktif ditukar ke "${active.presetName}".`);
  });

  newPresetBtn.addEventListener('click', async () => {
    const newId = `preset_${Date.now()}`;
    const nextNum = state.presets.length + 1;
    const created = Presets.createEmptyPreset({
      id: newId,
      presetName: `Preset ${nextNum}`
    });
    state.presets.push(created);
    state.activeId = newId;
    await Presets.savePresetsState(state.presets, state.activeId);
    renderPresetSwitcher();
    loadPresetIntoForm(created);
    presetNameEl.focus();
    showSaveStatus('Preset baru dicipta. Sila isi dan klik Simpan.');
  });

  deletePresetBtn.addEventListener('click', async () => {
    if (state.presets.length <= 1) return;
    state.presets = state.presets.filter((p) => p.id !== state.activeId);
    state.activeId = state.presets[0].id;
    await Presets.savePresetsState(state.presets, state.activeId);
    renderPresetSwitcher();
    loadPresetIntoForm(state.presets[0]);
    showSaveStatus('Preset dipadam.');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const updated = collectFormIntoPreset(state.activeId);
    state.presets = state.presets.map((p) => (p.id === state.activeId ? updated : p));
    await Presets.savePresetsState(state.presets, state.activeId);
    renderPresetSwitcher();
    loadPresetIntoForm(updated);
    showSaveStatus(`✅ Tetapan "${updated.presetName}" berjaya disimpan!`);
  });

  function isIOSDevice() {
    const ua = (navigator && navigator.userAgent) || '';
    const plat = (navigator && navigator.platform) || '';
    return /iPhone|iPad|iPod/i.test(ua) || (plat === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  }

  openScannerBtn.addEventListener('click', async () => {
    if (!isIOSDevice()) {
      try {
        ext.runtime.sendMessage({ type: 'OPEN_SCANNER', forceTab: true }, (resp) => {
          if ((ext.runtime && ext.runtime.lastError) || !resp || !resp.ok) {
            window.open(ext.runtime.getURL('src/scanner.html'), '_blank');
          }
        });
      } catch (_e) {
        window.open(ext.runtime.getURL('src/scanner.html'), '_blank');
      }
      return;
    }
    await Presets.storageSet({ mdac_open_scanner_on_load: Date.now() });
    try {
      ext.runtime.sendMessage({ type: 'OPEN_SCANNER', preferInPage: true }, (resp) => {
        if ((ext.runtime && ext.runtime.lastError) || !resp || !resp.ok) {
          window.open('https://imigresen-online.imi.gov.my/mdac/main?registerMain', '_blank');
        }
      });
    } catch (_e) {
      window.open('https://imigresen-online.imi.gov.my/mdac/main?registerMain', '_blank');
    }
  });

  async function init() {
    populateStaticDropdowns();
    state = await Presets.loadPresetsState();
    renderPresetSwitcher();
    const active = state.presets.find((p) => p.id === state.activeId) || state.presets[0];
    loadPresetIntoForm(active);
  }

  init();
})();
