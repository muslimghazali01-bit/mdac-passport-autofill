/**
 * MDAC Registration Form Auto-Fill Content Script.
 * - Injects a compact mobile-friendly floating bar on the MDAC registration page.
 * - Auto-fills scanned passport fields (Name, Passport No, DOB, Nationality, POB, Sex, Expiry)
 *   plus user-configured default preset fields (Email, Phone, Travel Mode, Embarkation,
 *   Flight/Vessel, Accommodation, Address, State, dynamically-loaded City, Postcode).
 * - NEVER fills Date of Arrival (#arrDt) or Date of Departure (#depDt) — leaves them
 *   for the user to select manually.
 */
(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const Presets = window.MDACPresets;

  // Only activate on pages containing the MDAC registration form
  function isRegistrationFormPage() {
    return Boolean(document.getElementById('passNo') && document.getElementById('dob'));
  }

  let appliedScanIds = new Set();
  let isFilling = false;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function injectPageBridge() {
    if (document.getElementById('mdac-ext-page-bridge')) return;
    const script = document.createElement('script');
    script.id = 'mdac-ext-page-bridge';
    script.src = ext.runtime.getURL('src/page-bridge.js');
    (document.head || document.documentElement).appendChild(script);
  }

  function postToBridge(payload) {
    window.postMessage(Object.assign({ source: 'mdac-ext-content' }, payload), '*');
  }

  function setTextValue(id, value, triggerBlur) {
    const el = document.getElementById(id);
    if (!el || value === undefined || value === null || value === '') return false;
    el.value = String(value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (triggerBlur) {
      postToBridge({ action: 'TRIGGER_EVENTS', id, events: ['blur'] });
    }
    return true;
  }

  function setDateValue(id, ddmmyyyy) {
    const el = document.getElementById(id);
    if (!el || !ddmmyyyy) return false;
    // Direct write + bridge call so both DOM value and jQuery datepicker state stay in sync
    const hadReadonly = el.hasAttribute('readonly');
    if (hadReadonly) el.removeAttribute('readonly');
    el.value = ddmmyyyy;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (hadReadonly) el.setAttribute('readonly', 'readonly');
    postToBridge({ action: 'SET_DATE', id, value: ddmmyyyy });
    return true;
  }

  function normalizeText(s) {
    return String(s || '')
      .toUpperCase()
      .replace(/[^A-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Select an option in a <select> element by exact value, optional label hint
   * (needed for #region where dial code "1" is shared by Canada & USA), or fuzzy text match.
   */
  function setSelectValue(id, desiredValue, textHint) {
    const el = document.getElementById(id);
    if (!el || el.tagName !== 'SELECT') return { ok: false, reason: 'missing' };

    const targetVal = String(desiredValue || '').trim();
    const targetHint = normalizeText(textHint || '');
    if (!targetVal && !targetHint) return { ok: false, reason: 'empty' };

    const options = Array.from(el.options);
    let matched = null;

    // 1. Exact value + hint match (e.g. value="1" + hint="UNITED STATES")
    if (targetVal && targetHint) {
      matched = options.find(
        (opt) => opt.value.toUpperCase() === targetVal.toUpperCase() &&
                 normalizeText(opt.textContent).includes(targetHint)
      );
    }

    // 2. Exact value match
    if (!matched && targetVal) {
      matched = options.find((opt) => opt.value.toUpperCase() === targetVal.toUpperCase());
    }

    // 3. Exact normalized text match
    if (!matched) {
      const search = targetHint || normalizeText(targetVal);
      if (search) {
        matched = options.find((opt) => normalizeText(opt.textContent) === search);
      }
    }

    // 4. StartsWith / Includes text match (e.g. "KUALA LUMPUR" or "IDN - INDONESIA")
    if (!matched) {
      const search = targetHint || normalizeText(targetVal);
      if (search) {
        matched =
          options.find((opt) => normalizeText(opt.textContent).startsWith(search)) ||
          options.find((opt) => normalizeText(opt.textContent).includes(search));
      }
    }

    if (!matched || matched.value === '') {
      return { ok: false, reason: 'not_found' };
    }

    el.value = matched.value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    postToBridge({ action: 'TRIGGER_EVENTS', id, events: ['change'] });
    return { ok: true, value: matched.value, label: matched.textContent.trim() };
  }

  /**
   * Wait for dynamically populated <select id="accommodationCity"> options
   * after #accommodationState triggers retrieveRefCity(stateCode).
   */
  function waitForCityOptions(timeoutMs) {
    const cityEl = document.getElementById('accommodationCity');
    if (!cityEl) return Promise.resolve(false);

    const hasRealOptions = () =>
      Array.from(cityEl.options).some((opt) => opt.value && opt.value.trim() !== '');

    if (hasRealOptions()) return Promise.resolve(true);

    return new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        observer.disconnect();
        clearTimeout(timer);
        resolve(result);
      };

      const observer = new MutationObserver(() => {
        if (hasRealOptions()) done(true);
      });
      observer.observe(cityEl, { childList: true, subtree: true });

      const timer = setTimeout(() => done(hasRealOptions()), timeoutMs || 6000);
    });
  }

  function highlightManualDates() {
    ['arrDt', 'depDt'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.add('mdac-ext-manual-field');
      const clearHighlight = () => el.classList.remove('mdac-ext-manual-field');
      el.addEventListener('change', clearHighlight, { once: true });
      el.addEventListener('click', clearHighlight, { once: true });
    });
  }

  function showToast(message, variant) {
    let toast = document.getElementById('mdac-ext-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'mdac-ext-toast';
      document.body.appendChild(toast);
    }
    toast.className = `mdac-ext-toast mdac-ext-toast--${variant || 'info'}`;
    toast.textContent = message;
    toast.classList.add('mdac-ext-toast--visible');

    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
      toast.classList.remove('mdac-ext-toast--visible');
    }, 6500);
  }

  /**
   * Core sequential autofill routine.
   */
  async function fillMDACForm(options) {
    if (isFilling) return { ok: false, reason: 'busy' };
    isFilling = true;

    const filled = [];
    const warnings = [];

    try {
      const passport = options && options.passport ? options.passport : null;
      const includePreset = !options || options.includePreset !== false;

      let preset = null;
      if (includePreset) {
        const state = await Presets.loadPresetsState();
        if (options && options.presetId) {
          preset = state.presets.find((p) => p.id === options.presetId) || null;
        }
        if (!preset) {
          preset = state.presets.find((p) => p.id === state.activeId) || state.presets[0];
        }
      }

      // 1. Passport details (from camera MRZ scan)
      let countryChanged = false;
      if (passport) {
        const cleanName = Presets.sanitizeName(passport.name);
        if (cleanName && setTextValue('name', cleanName)) filled.push('Nama');

        const cleanPassNo = Presets.sanitizePassportNo(passport.passportNo);
        if (cleanPassNo && setTextValue('passNo', cleanPassNo)) filled.push('No. Pasport');

        if (passport.dateOfBirth && setDateValue('dob', passport.dateOfBirth)) {
          filled.push('Tarikh Lahir');
        }

        if (passport.dateOfExpiry && setDateValue('passExpDte', passport.dateOfExpiry)) {
          filled.push('Tarikh Luput');
        }

        if (passport.sex) {
          const r = setSelectValue('sex', passport.sex, passport.sexLabel);
          if (r.ok) filled.push('Jantina');
        }

        if (passport.nationality) {
          const r = setSelectValue('nationality', passport.nationality);
          if (r.ok) {
            filled.push('Warganegara');
            countryChanged = true;
          } else {
            warnings.push(`Warganegara "${passport.nationality}" tidak ditemui`);
          }
        }

        const pobCode = preset && !preset.pobFollowNationality && preset.pob
          ? preset.pob
          : passport.nationality;
        if (pobCode) {
          const r = setSelectValue('pob', pobCode);
          if (r.ok) {
            filled.push('Tempat Lahir');
            countryChanged = true;
          }
        }
      } else if (preset && !preset.pobFollowNationality && preset.pob) {
        const r = setSelectValue('pob', preset.pob);
        if (r.ok) {
          filled.push('Tempat Lahir');
          countryChanged = true;
        }
      }

      // Wait briefly for MDAC's onchange="showAccommodation(); retrieveCountryPhone();"
      if (countryChanged) {
        await sleep(500);
      }

      // 2. Preset default fields (Email, Phone, Travel, Accommodation, Address, State -> City -> Postcode)
      if (preset) {
        if (preset.email) {
          const emailClean = preset.email.trim();
          if (setTextValue('email', emailClean, true)) filled.push('Emel');
          if (setTextValue('confirmEmail', emailClean, true)) filled.push('Sahkan Emel');
        }

        if (preset.regionCode) {
          const r = setSelectValue('region', preset.regionCode, preset.regionHint);
          if (r.ok) filled.push('Kod Negara');
        }

        if (preset.mobile) {
          const mobileClean = Presets.sanitizeDigits(preset.mobile, 12);
          if (mobileClean && setTextValue('mobile', mobileClean)) filled.push('No. Telefon');
        }

        // INTENTIONALLY DO NOT FILL #arrDt (Date of Arrival) or #depDt (Date of Departure)

        if (preset.trvlMode) {
          const r = setSelectValue('trvlMode', preset.trvlMode);
          if (r.ok) filled.push('Mod Perjalanan');
        }

        if (preset.embark) {
          const r = setSelectValue('embark', preset.embark);
          if (r.ok) filled.push('Pelabuhan/Negara Berlepas');
        }

        if (preset.vesselNm) {
          const vesselClean = Presets.sanitizeAlphanumeric(preset.vesselNm, 30);
          if (vesselClean && setTextValue('vesselNm', vesselClean)) filled.push('No. Penerbangan/Kenderaan');
        }

        if (preset.accommodationStay) {
          const r = setSelectValue('accommodationStay', preset.accommodationStay);
          if (r.ok) filled.push('Jenis Penginapan');
        }

        if (preset.accommodationAddress1) {
          const addr1 = Presets.sanitizeAlphanumeric(preset.accommodationAddress1, 100);
          if (addr1 && setTextValue('accommodationAddress1', addr1, true)) filled.push('Alamat 1');
        }

        if (preset.accommodationAddress2) {
          const addr2 = Presets.sanitizeAlphanumeric(preset.accommodationAddress2, 100);
          if (addr2 && setTextValue('accommodationAddress2', addr2, true)) filled.push('Alamat 2');
        }

        if (preset.accommodationState) {
          const stateRes = setSelectValue('accommodationState', preset.accommodationState);
          if (stateRes.ok) {
            filled.push('Negeri');
            if (preset.accommodationCity) {
              const loaded = await waitForCityOptions(6000);
              if (loaded) {
                const cityRes = setSelectValue('accommodationCity', preset.accommodationCity, preset.accommodationCity);
                if (cityRes.ok) {
                  filled.push('Bandar');
                  // Wait briefly so retrievePostcode() finishes before applying custom postcode
                  await sleep(400);
                } else {
                  warnings.push(`Bandar "${preset.accommodationCity}" tidak sepadan`);
                }
              } else {
                warnings.push('Senarai Bandar belum selesai dimuatkan');
              }
            }
          }
        }

        if (preset.accommodationPostcode) {
          const pc = Presets.sanitizeDigits(preset.accommodationPostcode, 5);
          if (pc && setTextValue('accommodationPostcode', pc)) filled.push('Poskod');
        }
      }

      // Highlight manual arrival/departure date fields and scroll user there
      highlightManualDates();
      const arrEl = document.getElementById('arrDt');
      if (arrEl && filled.length > 0) {
        arrEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }

      if (filled.length === 0) {
        showToast('Tiada medan diisi. Sila tetapkan preset lalai di ⚙️ Tetapan dahulu.', 'warn');
      } else if (warnings.length > 0) {
        showToast(
          `Diisi (${filled.length} medan). Sila isi Tarikh Ketibaan & Berlepas. Perhatian: ${warnings.join('; ')}`,
          'warn'
        );
      } else {
        showToast(
          `✅ Berjaya auto-isi ${filled.length} medan! Sila pilih Tarikh Ketibaan, Tarikh Berlepas & selesaikan CAPTCHA.`,
          'success'
        );
      }

      return { ok: true, filledCount: filled.length, filled, warnings };
    } finally {
      isFilling = false;
    }
  }

  async function consumePendingScan() {
    const data = await Presets.storageGet([Presets.STORAGE_KEYS.PENDING_SCAN]);
    const pending = data[Presets.STORAGE_KEYS.PENDING_SCAN];
    if (!pending || !pending.scanId) return;
    if (appliedScanIds.has(pending.scanId)) return;

    // Ignore stale pending scans older than 5 minutes
    if (pending.timestamp && Date.now() - pending.timestamp > 5 * 60 * 1000) {
      await Presets.storageSet({ [Presets.STORAGE_KEYS.PENDING_SCAN]: null });
      return;
    }

    appliedScanIds.add(pending.scanId);
    await Presets.storageSet({ [Presets.STORAGE_KEYS.PENDING_SCAN]: null });
    await fillMDACForm(pending);
  }

  function injectFloatingToolbar() {
    if (document.getElementById('mdac-autofill-bar')) return;

    const bar = document.createElement('div');
    bar.id = 'mdac-autofill-bar';
    bar.innerHTML = `
      <div class="mdac-ext-bar-inner">
        <button type="button" class="mdac-ext-btn mdac-ext-btn--primary" id="mdac-ext-scan-btn">
          <span class="mdac-ext-icon">📷</span>
          <span>Scan Pasport</span>
        </button>
        <button type="button" class="mdac-ext-btn mdac-ext-btn--secondary" id="mdac-ext-preset-btn">
          <span class="mdac-ext-icon">⚡</span>
          <span>Isi Lalai</span>
        </button>
        <button type="button" class="mdac-ext-btn mdac-ext-btn--ghost" id="mdac-ext-options-btn" title="Tetapan Preset Lalai">
          ⚙️
        </button>
        <button type="button" class="mdac-ext-btn mdac-ext-btn--ghost mdac-ext-collapse-btn" id="mdac-ext-toggle-btn" title="Kecilkan bar">
          ✕
        </button>
      </div>
      <button type="button" class="mdac-ext-fab" id="mdac-ext-fab" title="Buka MDAC Passport Auto-Fill" hidden>
        📷 MDAC
      </button>
    `;

    document.body.appendChild(bar);

    const inner = bar.querySelector('.mdac-ext-bar-inner');
    const fab = bar.querySelector('#mdac-ext-fab');

    function openOptionsPage() {
      try {
        ext.runtime.sendMessage({ type: 'OPEN_OPTIONS' }, (resp) => {
          if ((ext.runtime && ext.runtime.lastError) || !resp || !resp.ok) {
            window.open(ext.runtime.getURL('src/options.html'), '_blank');
          }
        });
      } catch (_err) {
        window.open(ext.runtime.getURL('src/options.html'), '_blank');
      }
    }

    const inPageScanner = window.MDACInPageScanner
      ? window.MDACInPageScanner.create({
          Presets,
          Parser: window.MRZParser,
          Preprocess: window.MRZPreprocess,
          onApply: async (payload) => {
            await fillMDACForm(payload);
          },
          onOpenOptions: openOptionsPage
        })
      : null;

    function isIOSDevice() {
      const ua = (navigator && navigator.userAgent) || '';
      const plat = (navigator && navigator.platform) || '';
      return /iPhone|iPad|iPod/i.test(ua) || (plat === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
    }

    function openScannerTabDirect() {
      try {
        ext.runtime.sendMessage({ type: 'OPEN_SCANNER', forceTab: true }, (resp) => {
          if ((ext.runtime && ext.runtime.lastError) || !resp || !resp.ok) {
            window.open(ext.runtime.getURL('src/scanner.html'), '_blank');
          }
        });
      } catch (_err) {
        window.open(ext.runtime.getURL('src/scanner.html'), '_blank');
      }
    }

    window.__MDACOpenInPageScanner = () => {
      if (inPageScanner) {
        inPageScanner.open();
      } else {
        openScannerTabDirect();
      }
    };

    bar.querySelector('#mdac-ext-scan-btn').addEventListener('click', () => {
      if (isIOSDevice()) {
        // iOS blocks getUserMedia on chrome-extension:// — use HTTPS in-page scanner modal
        window.__MDACOpenInPageScanner();
      } else {
        // Android & Desktop: top-level scanner.html runs Tesseract + camera natively with zero iframe overhead
        openScannerTabDirect();
      }
    });

    bar.querySelector('#mdac-ext-preset-btn').addEventListener('click', async () => {
      await fillMDACForm({ passport: null, includePreset: true });
    });

    bar.querySelector('#mdac-ext-options-btn').addEventListener('click', openOptionsPage);

    bar.querySelector('#mdac-ext-toggle-btn').addEventListener('click', () => {
      inner.hidden = true;
      fab.hidden = false;
    });

    fab.addEventListener('click', () => {
      fab.hidden = true;
      inner.hidden = false;
    });
  }

  // Expose fill helper for automated testing if needed
  window.__MDACAutofill = { fillMDACForm };

  if (!isRegistrationFormPage()) return;

  async function checkAutoOpenScanner() {
    const data = await Presets.storageGet(['mdac_open_scanner_on_load']);
    const ts = data && data.mdac_open_scanner_on_load;
    if (ts && Date.now() - ts < 60 * 1000) {
      await Presets.storageSet({ mdac_open_scanner_on_load: null });
      if (typeof window.__MDACOpenInPageScanner === 'function') {
        window.__MDACOpenInPageScanner();
      }
    }
  }

  injectPageBridge();
  injectFloatingToolbar();
  consumePendingScan();
  checkAutoOpenScanner();

  // Mises iOS / WKWebView fallback: re-check pending scan whenever user returns to this tab
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      consumePendingScan();
      checkAutoOpenScanner();
    }
  });
  window.addEventListener('focus', () => {
    consumePendingScan();
    checkAutoOpenScanner();
  });
  window.addEventListener('pageshow', () => {
    consumePendingScan();
    checkAutoOpenScanner();
  });

  // React immediately when scanner saves a new scan or background sends direct message
  if (ext.storage && ext.storage.onChanged) {
    ext.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[Presets.STORAGE_KEYS.PENDING_SCAN] && changes[Presets.STORAGE_KEYS.PENDING_SCAN].newValue) {
        consumePendingScan();
      }
    });
  }

  if (ext.runtime && ext.runtime.onMessage) {
    ext.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg) return false;
      if (msg.type === 'OPEN_INPAGE_SCANNER') {
        if (typeof window.__MDACOpenInPageScanner === 'function') {
          window.__MDACOpenInPageScanner();
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false });
        }
        return false;
      }
      if (msg.type !== 'FILL_MDAC_FORM') return false;
      const payload = msg.payload || {};
      if (payload.scanId && appliedScanIds.has(payload.scanId)) {
        sendResponse({ ok: true, skipped: true });
        return false;
      }
      if (payload.scanId) {
        appliedScanIds.add(payload.scanId);
        Presets.storageSet({ [Presets.STORAGE_KEYS.PENDING_SCAN]: null });
      }
      fillMDACForm(payload)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    });
  }
})();
