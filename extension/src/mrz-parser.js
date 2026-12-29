/**
 * ICAO 9303 TD3 (2-line x 44-char Passport) MRZ Parser & OCR Error Corrector.
 * Works both in browser extensions (window.MRZParser) and Node.js (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MRZParser = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WEIGHTS = [7, 3, 1];

  // Common OCR confusion maps when recovering digits vs letters
  const TO_DIGIT = {
    O: '0', Q: '0', D: '0', U: '0',
    I: '1', L: '1', T: '1',
    Z: '2',
    A: '4',
    S: '5',
    G: '6',
    B: '8'
  };

  const TO_ALPHA = {
    '0': 'O',
    '1': 'I',
    '2': 'Z',
    '4': 'A',
    '5': 'S',
    '6': 'G',
    '8': 'B'
  };

  // ICAO 9303 special 3-letter codes normalized to MDAC ISO-3166-1 alpha-3 codes
  const ICAO_COUNTRY_ALIASES = {
    'D<<': 'DEU',
    'D': 'DEU',
    'DE<': 'DEU',
    'GBD': 'GBR',
    'GBN': 'GBR',
    'GBO': 'GBR',
    'GBP': 'GBR',
    'GBS': 'GBR',
    'RKS': 'XKX',
    'ZIM': 'ZWE'
  };

  function charValue(ch) {
    if (ch === '<') return 0;
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) return code - 48; // 0-9
    if (code >= 65 && code <= 90) return code - 55; // A=10 .. Z=35
    return 0;
  }

  function computeCheckDigit(str) {
    let sum = 0;
    for (let i = 0; i < str.length; i++) {
      sum += charValue(str[i]) * WEIGHTS[i % 3];
    }
    return String(sum % 10);
  }

  function sanitizeLine(rawLine) {
    return String(rawLine || '')
      .toUpperCase()
      .replace(/[«»‹›]/g, '<')
      .replace(/[^A-Z0-9<]/g, '');
  }

  function fixDigits(str) {
    return str.replace(/[A-Z]/g, (c) => TO_DIGIT[c] || c);
  }

  function fixAlpha(str) {
    return str.replace(/[0-9]/g, (c) => TO_ALPHA[c] || c);
  }

  function normalizeCountryCode(rawCode) {
    const cleaned = fixAlpha(rawCode || '').replace(/[^A-Z<]/g, '');
    if (ICAO_COUNTRY_ALIASES[cleaned]) return ICAO_COUNTRY_ALIASES[cleaned];
    const letters = cleaned.replace(/</g, '');
    if (ICAO_COUNTRY_ALIASES[letters]) return ICAO_COUNTRY_ALIASES[letters];
    return letters.slice(0, 3);
  }

  /**
   * Attempt to repair a 6-digit YYMMDD + 1-digit check digit pair using OCR digit fixes.
   */
  function repairDateField(rawSix, rawCheck) {
    const rawDigitSix = fixDigits(rawSix);
    const rawDigitCheck = fixDigits(rawCheck);
    if (/^\d{6}$/.test(rawDigitSix) && /^\d$/.test(rawDigitCheck)) {
      if (computeCheckDigit(rawDigitSix) === rawDigitCheck) {
        return { value: rawDigitSix, checkDigit: rawDigitCheck, valid: true };
      }
    }
    return {
      value: rawDigitSix,
      checkDigit: rawDigitCheck,
      valid: /^\d{6}$/.test(rawDigitSix) && computeCheckDigit(rawDigitSix) === rawDigitCheck
    };
  }

  /**
   * Attempt to repair a 9-char passport number + 1-char check digit.
   * Tries raw first, then single-character OCR swaps (O<->0, I<->1, S<->5, B<->8, Z<->2)
   * ONLY if the resulting check digit becomes strictly valid.
   */
  function repairPassportField(rawNine, rawCheck) {
    const check = fixDigits(rawCheck);
    if (/^\d$/.test(check) && computeCheckDigit(rawNine) === check) {
      return { raw: rawNine, checkDigit: check, valid: true };
    }

    // Try fixing the check digit from rawNine first (only if rawCheck was ambiguous)
    const pairs = [
      ['O', '0'], ['0', 'O'],
      ['I', '1'], ['1', 'I'],
      ['L', '1'], ['S', '5'], ['5', 'S'],
      ['B', '8'], ['8', 'B'],
      ['Z', '2'], ['2', 'Z'],
      ['G', '6'], ['D', '0']
    ];

    if (/^\d$/.test(check)) {
      // Try single character substitution in the 9-char passport field
      for (let i = 0; i < rawNine.length; i++) {
        const ch = rawNine[i];
        for (const [from, to] of pairs) {
          if (ch === from) {
            const candidate = rawNine.slice(0, i) + to + rawNine.slice(i + 1);
            if (computeCheckDigit(candidate) === check) {
              return { raw: candidate, checkDigit: check, valid: true };
            }
          }
        }
      }
    }

    return { raw: rawNine, checkDigit: check, valid: false };
  }

  /**
   * Convert YYMMDD into DD/MM/YYYY for MDAC form.
   * @param {string} yymmdd
   * @param {'dob'|'expiry'} kind
   * @param {number} [referenceYear]
   */
  function formatMrzDate(yymmdd, kind, referenceYear) {
    if (!/^\d{6}$/.test(yymmdd)) return null;
    const yy = parseInt(yymmdd.slice(0, 2), 10);
    const mm = parseInt(yymmdd.slice(2, 4), 10);
    const dd = parseInt(yymmdd.slice(4, 6), 10);

    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;

    const nowYear = referenceYear || new Date().getFullYear();
    let yyyy;
    if (kind === 'dob') {
      // DOB cannot be in the future
      yyyy = (2000 + yy <= nowYear) ? (2000 + yy) : (1900 + yy);
    } else {
      // Passport expiry dates for active travel documents are in 20xx
      // (allow up to 2099; if somehow YY > 85 and > currentYY + 25, treat as 19xx)
      const currentYY = nowYear % 100;
      yyyy = (yy > currentYY + 30 && yy >= 80) ? (1900 + yy) : (2000 + yy);
    }

    // Validate actual calendar date (reject e.g. Feb 30)
    const testDate = new Date(Date.UTC(yyyy, mm - 1, dd));
    if (
      testDate.getUTCFullYear() !== yyyy ||
      testDate.getUTCMonth() !== mm - 1 ||
      testDate.getUTCDate() !== dd
    ) {
      return null;
    }

    const ddStr = String(dd).padStart(2, '0');
    const mmStr = String(mm).padStart(2, '0');
    return `${ddStr}/${mmStr}/${yyyy}`;
  }

  /**
   * Parse Line 1 names: SURNAME<<GIVEN<NAMES<<<<
   * Strips accidental OCR digits in name block and converts to MDAC-safe letters+spaces.
   */
  function parseNames(nameSection, nameOrder) {
    const cleaned = fixAlpha(nameSection || '');
    const parts = cleaned.split('<<');
    const rawSurname = (parts[0] || '').replace(/<+/g, ' ').replace(/[^A-Z ]/g, '').replace(/\s+/g, ' ').trim();
    const rawGiven = parts.slice(1).join(' ').replace(/<+/g, ' ').replace(/[^A-Z ]/g, '').replace(/\s+/g, ' ').trim();

    let fullName;
    if (nameOrder === 'given_first' && rawGiven && rawSurname) {
      fullName = `${rawGiven} ${rawSurname}`;
    } else if (rawSurname && rawGiven) {
      fullName = `${rawSurname} ${rawGiven}`;
    } else {
      fullName = rawSurname || rawGiven;
    }

    return {
      surname: rawSurname,
      givenNames: rawGiven,
      fullName: fullName.slice(0, 60).trim()
    };
  }

  /**
   * Normalize Line 1 length to 44 characters.
   */
  function fitLine1To44(line) {
    if (line.length === 44) return line;
    if (line.length < 44 && line.length >= 36) {
      return line.padEnd(44, '<');
    }
    if (line.length > 44 && line.length <= 52) {
      const pIdx = line.indexOf('P<');
      if (pIdx > 0 && line.length - pIdx >= 44) {
        return line.slice(pIdx, pIdx + 44);
      }
      return line.slice(0, 44);
    }
    return null;
  }

  /**
   * Generate candidate 44-char strings for Line 2.
   * Handles exact 44 chars, short filler lines (38..43), and 1-2 stray inserted OCR chars
   * (45..46 chars, e.g. ghost character adjacent to digits) — downstream ICAO check digits
   * mathematically verify the true candidate.
   */
  function candidateLine2s(line) {
    if (line.length === 44) return [line];
    if (line.length < 44 && line.length >= 38) {
      return [line.padEnd(44, '<')];
    }
    if (line.length === 45) {
      const out = [line.slice(0, 44), line.slice(1, 45)];
      // Try dropping 1 stray character at each position
      for (let i = 0; i < line.length; i++) {
        out.push(line.slice(0, i) + line.slice(i + 1));
      }
      return out;
    }
    if (line.length === 46) {
      const out = [line.slice(0, 44), line.slice(1, 45), line.slice(2, 46)];
      // Prefer dropping extra '<' filler first, or stray chars near positions 8..30
      const fillerFixed = line.replace('<<<', '<');
      if (fillerFixed.length === 44) out.push(fillerFixed);
      for (let i = 0; i < 32; i++) {
        const s1 = line.slice(0, i) + line.slice(i + 1);
        for (let j = i; j < 31; j++) {
          out.push(s1.slice(0, j) + s1.slice(j + 1));
        }
      }
      return out;
    }
    if (line.length > 46 && line.length <= 52) {
      return [line.slice(0, 44)];
    }
    return [];
  }

  /**
   * Evaluate a strict 44-char Line 1 + 44-char Line 2 TD3 pair.
   */
  function evaluateTD3Pair44(l1, l2, options) {
    const opts = options || {};
    const docType = l1[0];
    const startsWithP = docType === 'P';

    // Line 2 layout (44 chars)
    const passField = repairPassportField(l2.slice(0, 9), l2[9]);
    const nationality = normalizeCountryCode(l2.slice(10, 13));
    const dobField = repairDateField(l2.slice(13, 19), l2[19]);
    const rawSex = l2[20];
    const expField = repairDateField(l2.slice(21, 27), l2[27]);
    const optionalData = l2.slice(28, 42);
    const optionalCheck = fixDigits(l2[42]);
    const compositeCheck = fixDigits(l2[43]);

    const compositeInput =
      passField.raw + passField.checkDigit +
      dobField.value + dobField.checkDigit +
      expField.value + expField.checkDigit +
      optionalData + optionalCheck;
    const compositeValid = /^\d$/.test(compositeCheck) && computeCheckDigit(compositeInput) === compositeCheck;

    const dobFormatted = formatMrzDate(dobField.value, 'dob', opts.referenceYear);
    const expFormatted = formatMrzDate(expField.value, 'expiry', opts.referenceYear);

    // Map sex to MDAC values: '1' = MALE, '2' = FEMALE
    let sexCode = '';
    let sexLabel = '';
    if (rawSex === 'M') {
      sexCode = '1';
      sexLabel = 'MALE';
    } else if (rawSex === 'F') {
      sexCode = '2';
      sexLabel = 'FEMALE';
    }

    const issuingState = normalizeCountryCode(l1.slice(2, 5));
    const names = parseNames(l1.slice(5, 44), opts.nameOrder || 'surname_first');
    const passportNo = passField.raw.replace(/</g, '').replace(/[^A-Z0-9]/g, '').slice(0, 12);

    // Score confidence
    let score = 0;
    if (startsWithP) score += 2;
    if (l1.includes('<<')) score += 2;
    if (passField.valid) score += 4;
    if (dobField.valid && dobFormatted) score += 4;
    if (expField.valid && expFormatted) score += 4;
    if (compositeValid) score += 3;
    if (sexCode) score += 1;
    if (/^[A-Z]{3}$/.test(nationality)) score += 1;
    if (names.fullName.length >= 2) score += 1;

    if (!passportNo || !dobFormatted || !expFormatted) {
      return null;
    }

    const checks = {
      passportNumber: passField.valid,
      dateOfBirth: dobField.valid,
      dateOfExpiry: expField.valid,
      composite: compositeValid
    };

    const allCriticalValid = checks.passportNumber && checks.dateOfBirth && checks.dateOfExpiry;

    return {
      format: 'TD3',
      documentCode: l1.slice(0, 2),
      issuingState,
      name: names.fullName,
      surname: names.surname,
      givenNames: names.givenNames,
      passportNo,
      nationality,
      dateOfBirth: dobFormatted,
      dateOfExpiry: expFormatted,
      sex: sexCode, // '1' | '2' | ''
      sexLabel,
      rawLines: [l1, l2],
      checks,
      allCriticalValid,
      fullyVerified: allCriticalValid && compositeValid,
      score
    };
  }

  /**
   * Parse a specific pair of TD3 MRZ lines (tolerating minor length drift via check-digit recovery).
   */
  function parseTD3Pair(rawLine1, rawLine2, options) {
    const l1 = fitLine1To44(sanitizeLine(rawLine1));
    const clean2 = sanitizeLine(rawLine2);
    if (!l1) return null;

    const l2Candidates = candidateLine2s(clean2);
    let best = null;
    for (const l2 of l2Candidates) {
      const parsed = evaluateTD3Pair44(l1, l2, options);
      if (!parsed) continue;
      if (!best || parsed.score > best.score) {
        best = parsed;
        if (best.fullyVerified && best.score >= 22) break;
      }
    }
    return best;
  }

  /**
   * Extract the best TD3 Passport MRZ from raw multi-line OCR text.
   */
  function parseMRZText(rawText, options) {
    if (!rawText || typeof rawText !== 'string') return null;

    const lines = rawText
      .split(/\r?\n/)
      .map((l) => sanitizeLine(l))
      .filter((l) => l.length >= 34);

    if (lines.length < 2) return null;

    let best = null;

    for (let i = 0; i < lines.length - 1; i++) {
      // Check adjacent lines and occasionally 1-line gap if OCR inserted a stray noise line
      for (let gap = 1; gap <= 2 && i + gap < lines.length; gap++) {
        const l1 = lines[i];
        const l2 = lines[i + gap];
        const parsed = parseTD3Pair(l1, l2, options);
        if (!parsed) continue;
        if (!best || parsed.score > best.score) {
          best = parsed;
        }
      }
    }

    return best;
  }

  return {
    computeCheckDigit,
    normalizeCountryCode,
    formatMrzDate,
    parseNames,
    parseTD3Pair,
    parseMRZText
  };
});
