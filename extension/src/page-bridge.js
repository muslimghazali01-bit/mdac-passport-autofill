/**
 * Runs in the MDAC page's MAIN JavaScript world.
 * Syncs readonly jQuery/Bootstrap datepickers (#dob, #passExpDte) and triggers
 * native + jQuery change/blur handlers safely when instructed by content.js.
 */
(function () {
  'use strict';

  if (window.__MDAC_EXT_BRIDGE_INSTALLED__) return;
  window.__MDAC_EXT_BRIDGE_INSTALLED__ = true;

  function parseDDMMYYYY(str) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(str || '').trim());
    if (!m) return null;
    const dd = parseInt(m[1], 10);
    const mm = parseInt(m[2], 10);
    const yyyy = parseInt(m[3], 10);
    return new Date(yyyy, mm - 1, dd);
  }

  function setDateField(id, value) {
    const el = document.getElementById(id);
    if (!el) return false;

    const hadReadonly = el.hasAttribute('readonly');
    if (hadReadonly) el.removeAttribute('readonly');

    el.value = value;

    try {
      if (window.jQuery) {
        const $el = window.jQuery(el);
        const dt = parseDDMMYYYY(value);
        if (typeof $el.datepicker === 'function') {
          try {
            if (dt) $el.datepicker('setDate', dt);
          } catch (_e1) {
            try {
              $el.datepicker('update', value);
            } catch (_e2) {
              // ignore plugin variant mismatch
            }
          }
        }
        // Re-assert exact DD/MM/YYYY format expected by MDAC
        el.value = value;
        $el.trigger('change');
      }
    } catch (_err) {
      el.value = value;
    }

    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));

    if (hadReadonly) el.setAttribute('readonly', 'readonly');
    return true;
  }

  function triggerFieldEvents(id, events) {
    const el = document.getElementById(id);
    if (!el) return false;

    const list = Array.isArray(events) ? events : ['change'];
    for (const evName of list) {
      try {
        el.dispatchEvent(new Event(evName, { bubbles: true }));
      } catch (_e) {
        // ignore
      }
      try {
        if (window.jQuery) {
          window.jQuery(el).trigger(evName);
        }
      } catch (_e) {
        // ignore
      }
    }
    return true;
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== 'mdac-ext-content') return;

    if (data.action === 'SET_DATE') {
      setDateField(data.id, data.value);
    } else if (data.action === 'TRIGGER_EVENTS') {
      triggerFieldEvents(data.id, data.events);
    }
  });
})();
