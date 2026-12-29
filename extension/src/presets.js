/**
 * Shared MDAC constants, default presets storage layer, and field sanitizers.
 * Loaded in content scripts, popup, scanner, and options pages.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MDACPresets = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STORAGE_KEYS = {
    PRESETS: 'mdac_presets_v1',
    ACTIVE_PRESET_ID: 'mdac_active_preset_id_v1',
    PENDING_SCAN: 'mdac_pending_scan_v1',
    LAST_SCAN: 'mdac_last_scan_v1'
  };

  // Exact MDAC <select id="trvlMode"> options
  const TRAVEL_MODES = [
    { value: '', label: '-- Biarkan kosong --' },
    { value: '1', label: 'AIR (Udara)' },
    { value: '2', label: 'LAND (Darat)' },
    { value: '3', label: 'SEA (Laut)' }
  ];

  // Exact MDAC <select id="accommodationStay"> options
  const ACCOMMODATION_TYPES = [
    { value: '', label: '-- Biarkan kosong --' },
    { value: '01', label: 'HOTEL / MOTEL / REST HOUSE' },
    { value: '02', label: 'RESIDENCE OF FRIENDS / RELATIVES' },
    { value: '99', label: 'OTHERS' }
  ];

  // Exact MDAC <select id="accommodationState"> options
  const MALAYSIA_STATES = [
    { value: '', label: '-- Biarkan kosong --' },
    { value: '01', label: 'JOHOR' },
    { value: '02', label: 'KEDAH' },
    { value: '03', label: 'KELANTAN' },
    { value: '04', label: 'MELAKA' },
    { value: '05', label: 'NEGERI SEMBILAN' },
    { value: '06', label: 'PAHANG' },
    { value: '07', label: 'PULAU PINANG' },
    { value: '08', label: 'PERAK' },
    { value: '09', label: 'PERLIS' },
    { value: '10', label: 'SELANGOR' },
    { value: '11', label: 'TERENGGANU' },
    { value: '12', label: 'SABAH' },
    { value: '13', label: 'SARAWAK' },
    { value: '14', label: 'WP KUALA LUMPUR' },
    { value: '15', label: 'WP LABUAN' },
    { value: '16', label: 'WP PUTRAJAYA' }
  ];

  // Common 3-letter ISO/ICAO codes for quick selection in options UI
  const COMMON_COUNTRIES = [
    { code: 'IDN', label: 'IDN - INDONESIA' },
    { code: 'SGP', label: 'SGP - SINGAPORE' },
    { code: 'THA', label: 'THA - THAILAND' },
    { code: 'BRN', label: 'BRN - BRUNEI DARUSSALAM' },
    { code: 'PHL', label: 'PHL - PHILIPPINES' },
    { code: 'VNM', label: 'VNM - VIET NAM' },
    { code: 'MMR', label: 'MMR - MYANMAR' },
    { code: 'KHM', label: 'KHM - CAMBODIA' },
    { code: 'LAO', label: 'LAO - LAO PDR' },
    { code: 'CHN', label: 'CHN - CHINA' },
    { code: 'IND', label: 'IND - INDIA' },
    { code: 'BGD', label: 'BGD - BANGLADESH' },
    { code: 'PAK', label: 'PAK - PAKISTAN' },
    { code: 'NPL', label: 'NPL - NEPAL' },
    { code: 'LKA', label: 'LKA - SRI LANKA' },
    { code: 'JPN', label: 'JPN - JAPAN' },
    { code: 'KOR', label: 'KOR - KOREA, REPUBLIC OF' },
    { code: 'TWN', label: 'TWN - TAIWAN' },
    { code: 'HKG', label: 'HKG - HONG KONG' },
    { code: 'AUS', label: 'AUS - AUSTRALIA' },
    { code: 'NZL', label: 'NZL - NEW ZEALAND' },
    { code: 'GBR', label: 'GBR - UNITED KINGDOM' },
    { code: 'USA', label: 'USA - UNITED STATES' },
    { code: 'CAN', label: 'CAN - CANADA' },
    { code: 'DEU', label: 'DEU - GERMANY' },
    { code: 'FRA', label: 'FRA - FRANCE' },
    { code: 'NLD', label: 'NLD - NETHERLANDS' },
    { code: 'SAU', label: 'SAU - SAUDI ARABIA' },
    { code: 'ARE', label: 'ARE - UNITED ARAB EMIRATES' },
    { code: 'QAT', label: 'QAT - QATAR' },
    { code: 'MYS', label: 'MYS - MALAYSIA' }
  ];

  // Common dialing codes matching MDAC #region values
  const COMMON_DIAL_CODES = [
    { code: '', label: '-- Ikut automatik dari laman MDAC --' },
    { code: '60', label: '( 60 ) MALAYSIA' },
    { code: '62', label: '( 62 ) INDONESIA' },
    { code: '65', label: '( 65 ) SINGAPORE' },
    { code: '66', label: '( 66 ) THAILAND' },
    { code: '673', label: '( 673 ) BRUNEI DARUSSALAM' },
    { code: '63', label: '( 63 ) PHILIPPINES' },
    { code: '84', label: '( 84 ) VIET NAM' },
    { code: '95', label: '( 95 ) MYANMAR' },
    { code: '855', label: '( 855 ) CAMBODIA' },
    { code: '86', label: '( 86 ) CHINA' },
    { code: '91', label: '( 91 ) INDIA' },
    { code: '880', label: '( 880 ) BANGLADESH' },
    { code: '92', label: '( 92 ) PAKISTAN' },
    { code: '977', label: '( 977 ) NEPAL' },
    { code: '94', label: '( 94 ) SRI LANKA' },
    { code: '81', label: '( 81 ) JAPAN' },
    { code: '82', label: '( 82 ) KOREA' },
    { code: '61', label: '( 61 ) AUSTRALIA' },
    { code: '44', label: '( 44 ) UNITED KINGDOM' },
    { code: '1', label: '( 1 ) UNITED STATES' },
    { code: '966', label: '( 966 ) SAUDI ARABIA' },
    { code: '971', label: '( 971 ) UNITED ARAB EMIRATES' }
  ];

  function createEmptyPreset(overrides) {
    return Object.assign(
      {
        id: 'default',
        presetName: 'Lalai Utama',
        // Passport mapping preferences
        nameOrder: 'surname_first', // 'surname_first' | 'given_first'
        pobFollowNationality: true,
        pob: '',
        // Contact defaults
        email: '',
        regionCode: '60',
        regionHint: 'MALAYSIA',
        mobile: '',
        // Traveling defaults (Arrival & Departure are NEVER auto-filled)
        trvlMode: '2', // LAND default (user can change to AIR / SEA)
        embark: '',
        vesselNm: '',
        accommodationStay: '01',
        accommodationAddress1: '',
        accommodationAddress2: '',
        accommodationState: '',
        accommodationCity: '',
        accommodationPostcode: ''
      },
      overrides || {}
    );
  }

  /**
   * Sanitize MDAC address & vessel text to match MDAC's "**Please key-in alphanumeric only" rule.
   */
  function sanitizeAlphanumeric(str, maxLen) {
    const cleaned = String(str || '')
      .toUpperCase()
      .replace(/[^A-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return maxLen ? cleaned.slice(0, maxLen) : cleaned;
  }

  /**
   * Sanitize name to letters and spaces only (MDAC isCharacterKey).
   */
  function sanitizeName(str) {
    return String(str || '')
      .toUpperCase()
      .replace(/[^A-Z ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
  }

  /**
   * Sanitize passport number (uppercase alphanumeric, max 12).
   */
  function sanitizePassportNo(str) {
    return String(str || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 12);
  }

  /**
   * Sanitize numeric phone/postcode fields.
   */
  function sanitizeDigits(str, maxLen) {
    const cleaned = String(str || '').replace(/[^0-9]/g, '');
    return maxLen ? cleaned.slice(0, maxLen) : cleaned;
  }

  function getStorageApi() {
    if (typeof browser !== 'undefined' && browser.storage && browser.storage.local) {
      return browser.storage.local;
    }
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      return chrome.storage.local;
    }
    return null;
  }

  async function storageGet(keys) {
    const api = getStorageApi();
    if (!api) return {};
    return new Promise((resolve) => {
      const maybePromise = api.get(keys, (res) => resolve(res || {}));
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then((res) => resolve(res || {})).catch(() => resolve({}));
      }
    });
  }

  async function storageSet(obj) {
    const api = getStorageApi();
    if (!api) return;
    return new Promise((resolve) => {
      const maybePromise = api.set(obj, () => resolve());
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(() => resolve()).catch(() => resolve());
      }
    });
  }

  async function loadPresetsState() {
    const data = await storageGet([STORAGE_KEYS.PRESETS, STORAGE_KEYS.ACTIVE_PRESET_ID]);
    let presets = Array.isArray(data[STORAGE_KEYS.PRESETS]) ? data[STORAGE_KEYS.PRESETS] : [];
    if (presets.length === 0) {
      presets = [createEmptyPreset()];
    }
    let activeId = data[STORAGE_KEYS.ACTIVE_PRESET_ID] || presets[0].id;
    if (!presets.some((p) => p.id === activeId)) {
      activeId = presets[0].id;
    }
    return { presets, activeId };
  }

  async function savePresetsState(presets, activeId) {
    const safeList = Array.isArray(presets) && presets.length > 0 ? presets : [createEmptyPreset()];
    const safeActive = safeList.some((p) => p.id === activeId) ? activeId : safeList[0].id;
    await storageSet({
      [STORAGE_KEYS.PRESETS]: safeList,
      [STORAGE_KEYS.ACTIVE_PRESET_ID]: safeActive
    });
    return { presets: safeList, activeId: safeActive };
  }

  async function getActivePreset() {
    const { presets, activeId } = await loadPresetsState();
    return presets.find((p) => p.id === activeId) || presets[0];
  }

  return {
    STORAGE_KEYS,
    TRAVEL_MODES,
    ACCOMMODATION_TYPES,
    MALAYSIA_STATES,
    COMMON_COUNTRIES,
    COMMON_DIAL_CODES,
    createEmptyPreset,
    sanitizeAlphanumeric,
    sanitizeName,
    sanitizePassportNo,
    sanitizeDigits,
    storageGet,
    storageSet,
    loadPresetsState,
    savePresetsState,
    getActivePreset
  };
});
