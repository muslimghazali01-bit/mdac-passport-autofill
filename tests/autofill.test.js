'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createMockElement(tagName, attrs = {}) {
  const el = {
    tagName: tagName.toUpperCase(),
    id: attrs.id || '',
    value: attrs.value || '',
    textContent: attrs.textContent || '',
    innerHTML: '',
    options: [],
    _attrs: { ...attrs },
    _listeners: {},
    _eventsFired: [],
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    },
    hasAttribute(k) { return k in this._attrs; },
    setAttribute(k, v) { this._attrs[k] = v; },
    removeAttribute(k) { delete this._attrs[k]; },
    addEventListener(ev, fn) {
      this._listeners[ev] = this._listeners[ev] || [];
      this._listeners[ev].push(fn);
    },
    dispatchEvent(ev) {
      this._eventsFired.push(ev.type);
      const list = this._listeners[ev.type] || [];
      for (const fn of list) fn(ev);
      if (typeof this['on' + ev.type] === 'function') this['on' + ev.type](ev);
    },
    scrollIntoView() { this._scrolled = true; },
    querySelector() { return createMockElement('button'); },
    appendChild(child) {
      if (this.tagName === 'SELECT' && child.tagName === 'OPTION') {
        this.options.push(child);
      }
      return child;
    }
  };
  if (attrs.options) {
    el.options = attrs.options.map((o) => ({ value: o.value, textContent: o.text }));
  }
  return el;
}

test('content.js auto-fills scanned passport + preset fields, waits for City AJAX, and leaves Arrival/Departure empty', async () => {
  const elements = new Map();
  const addEl = (tag, attrs) => {
    const el = createMockElement(tag, attrs);
    elements.set(attrs.id, el);
    return el;
  };

  addEl('input', { id: 'name' });
  addEl('input', { id: 'passNo' });
  addEl('input', { id: 'dob', readonly: 'readonly' });
  addEl('input', { id: 'passExpDte', readonly: 'readonly' });
  addEl('select', {
    id: 'sex',
    options: [
      { value: '', text: 'Please Choose' },
      { value: '1', text: 'MALE' },
      { value: '2', text: 'FEMALE' }
    ]
  });
  addEl('select', {
    id: 'nationality',
    options: [
      { value: '', text: 'Please Choose' },
      { value: 'IDN', text: 'IDN - INDONESIA' },
      { value: 'SGP', text: 'SGP - SINGAPORE' }
    ]
  });
  addEl('select', {
    id: 'pob',
    options: [
      { value: '', text: 'Please Choose' },
      { value: 'IDN', text: 'IDN - INDONESIA' },
      { value: 'SGP', text: 'SGP - SINGAPORE' }
    ]
  });
  addEl('input', { id: 'email' });
  addEl('input', { id: 'confirmEmail' });
  addEl('select', {
    id: 'region',
    options: [
      { value: '', text: 'Please Choose' },
      { value: '1', text: '( 1 ) CANADA' },
      { value: '1', text: '( 1 ) UNITED STATES' },
      { value: '60', text: '( 60 ) MALAYSIA' },
      { value: '62', text: '( 62 ) INDONESIA' }
    ]
  });
  addEl('input', { id: 'mobile' });
  addEl('input', { id: 'arrDt', readonly: 'readonly' });
  addEl('input', { id: 'depDt', readonly: 'readonly' });
  addEl('select', {
    id: 'trvlMode',
    options: [
      { value: '', text: 'Please Choose' },
      { value: '1', text: 'AIR' },
      { value: '2', text: 'LAND' },
      { value: '3', text: 'SEA' }
    ]
  });
  addEl('select', {
    id: 'embark',
    options: [
      { value: '', text: 'Please Choose' },
      { value: 'IDN', text: 'IDN - INDONESIA' },
      { value: 'SGP', text: 'SGP - SINGAPORE' }
    ]
  });
  addEl('input', { id: 'vesselNm' });
  addEl('select', {
    id: 'accommodationStay',
    options: [
      { value: '', text: 'Please Choose' },
      { value: '01', text: 'HOTEL/MOTEL/REST HOUSE' },
      { value: '02', text: 'RESIDENCE OF FRIENDS/RELATIVES' },
      { value: '99', text: 'OTHERS' }
    ]
  });
  addEl('input', { id: 'accommodationAddress1' });
  addEl('input', { id: 'accommodationAddress2' });
  const stateEl = addEl('select', {
    id: 'accommodationState',
    options: [
      { value: '', text: 'Please Choose' },
      { value: '01', text: 'JOHOR' },
      { value: '14', text: 'WP KUALA LUMPUR' }
    ]
  });
  const cityEl = addEl('select', {
    id: 'accommodationCity',
    options: [{ value: '', text: 'Please Choose' }]
  });
  addEl('input', { id: 'accommodationPostcode' });

  // Simulate async retrieveRefCity AJAX when state changes
  let mutationCallback = null;
  stateEl.addEventListener('change', () => {
    setTimeout(() => {
      cityEl.options = [
        { value: '', textContent: 'Please Choose' },
        { value: '1401', textContent: 'KUALA LUMPUR' },
        { value: '1402', textContent: 'CHERAS' }
      ];
      if (mutationCallback) mutationCallback();
    }, 40);
  });

  const store = {
    mdac_presets_v1: [
      {
        id: 'default',
        presetName: 'Hotel KL',
        nameOrder: 'surname_first',
        pobFollowNationality: true,
        pob: '',
        email: 'guide@example.com',
        regionCode: '60',
        regionHint: 'MALAYSIA',
        mobile: '0123456789',
        trvlMode: '1',
        embark: 'IDN',
        vesselNm: 'AK-381',
        accommodationStay: '01',
        accommodationAddress1: 'No. 88, Jalan Bukit Bintang!',
        accommodationAddress2: 'Level 5',
        accommodationState: '14',
        accommodationCity: 'KUALA LUMPUR',
        accommodationPostcode: '55100'
      }
    ],
    mdac_active_preset_id_v1: 'default'
  };

  const bridgeMessages = [];

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    Event: class MockEvent {
      constructor(type, opts) {
        this.type = type;
        this.bubbles = Boolean(opts && opts.bubbles);
      }
    },
    MutationObserver: class MockMutationObserver {
      constructor(cb) { this._cb = cb; }
      observe() { mutationCallback = this._cb; }
      disconnect() { mutationCallback = null; }
    },
    document: {
      hidden: false,
      head: { appendChild() {} },
      documentElement: { appendChild() {} },
      body: { appendChild(el) { if (el.id) elements.set(el.id, el); } },
      getElementById: (id) => elements.get(id) || null,
      createElement: (tag) => createMockElement(tag),
      addEventListener() {}
    },
    addEventListener() {},
    chrome: {
      runtime: {
        getURL: (p) => `chrome-extension://test/${p}`,
        sendMessage() {},
        onMessage: { addListener() {} }
      },
      storage: {
        local: {
          get(keys, cb) {
            const out = {};
            for (const k of keys) out[k] = store[k];
            cb(out);
          },
          set(obj, cb) {
            Object.assign(store, obj);
            if (cb) cb();
          }
        },
        onChanged: { addListener() {} }
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.postMessage = (msg) => bridgeMessages.push(msg);

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/src/presets.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/src/content.js'), 'utf8'), sandbox);

  const res = await sandbox.__MDACAutofill.fillMDACForm({
    passport: {
      name: 'SANTOSO BUDI',
      passportNo: 'C8472910',
      nationality: 'IDN',
      dateOfBirth: '18/07/1992',
      dateOfExpiry: '24/05/2031',
      sex: '1',
      sexLabel: 'MALE'
    },
    includePreset: true
  });

  assert.equal(res.ok, true);
  assert.equal(res.warnings.length, 0);

  // Scanned passport fields
  assert.equal(elements.get('name').value, 'SANTOSO BUDI');
  assert.equal(elements.get('passNo').value, 'C8472910');
  assert.equal(elements.get('dob').value, '18/07/1992');
  assert.equal(elements.get('passExpDte').value, '24/05/2031');
  assert.equal(elements.get('sex').value, '1');
  assert.equal(elements.get('nationality').value, 'IDN');
  assert.equal(elements.get('pob').value, 'IDN');

  // Bridge sync messages for readonly datepickers
  assert.ok(bridgeMessages.some((m) => m.action === 'SET_DATE' && m.id === 'dob' && m.value === '18/07/1992'));
  assert.ok(bridgeMessages.some((m) => m.action === 'SET_DATE' && m.id === 'passExpDte' && m.value === '24/05/2031'));

  // Preset fields
  assert.equal(elements.get('email').value, 'guide@example.com');
  assert.equal(elements.get('confirmEmail').value, 'guide@example.com');
  assert.equal(elements.get('region').value, '60');
  assert.equal(elements.get('mobile').value, '0123456789');
  assert.equal(elements.get('trvlMode').value, '1');
  assert.equal(elements.get('embark').value, 'IDN');
  assert.equal(elements.get('vesselNm').value, 'AK 381');
  assert.equal(elements.get('accommodationStay').value, '01');
  assert.equal(elements.get('accommodationAddress1').value, 'NO 88 JALAN BUKIT BINTANG');
  assert.equal(elements.get('accommodationAddress2').value, 'LEVEL 5');
  assert.equal(elements.get('accommodationState').value, '14');
  assert.equal(elements.get('accommodationCity').value, '1401');
  assert.equal(elements.get('accommodationPostcode').value, '55100');

  // Arrival & Departure MUST remain empty and highlighted for manual entry
  assert.equal(elements.get('arrDt').value, '');
  assert.equal(elements.get('depDt').value, '');
  assert.equal(elements.get('arrDt').classList.contains('mdac-ext-manual-field'), true);
  assert.equal(elements.get('depDt').classList.contains('mdac-ext-manual-field'), true);
});
