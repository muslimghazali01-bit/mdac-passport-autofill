'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const Tesseract = require('tesseract.js');
const MRZParser = require('../extension/src/mrz-parser.js');
const MDACPresets = require('../extension/src/presets.js');

function buildValidTD3({ docCode = 'P<', issuing = 'IDN', surname, given, passNo, nat, dobYYMMDD, sex, expYYMMDD, opt = '' }) {
  const nameBlock = `${surname}<<${given.replace(/\s+/g, '<')}`.padEnd(39, '<').slice(0, 39);
  const line1 = `${docCode}${issuing}${nameBlock}`;

  const pass9 = passNo.padEnd(9, '<').slice(0, 9);
  const passCd = MRZParser.computeCheckDigit(pass9);
  const dobCd = MRZParser.computeCheckDigit(dobYYMMDD);
  const expCd = MRZParser.computeCheckDigit(expYYMMDD);
  const opt14 = opt.padEnd(14, '<').slice(0, 14);
  const optCd = MRZParser.computeCheckDigit(opt14);
  const compositeInput = pass9 + passCd + dobYYMMDD + dobCd + expYYMMDD + expCd + opt14 + optCd;
  const compCd = MRZParser.computeCheckDigit(compositeInput);
  const line2 = `${pass9}${passCd}${nat}${dobYYMMDD}${dobCd}${sex}${expYYMMDD}${expCd}${opt14}${optCd}${compCd}`;

  assert.equal(line1.length, 44);
  assert.equal(line2.length, 44);
  return `${line1}\n${line2}`;
}

test('parses valid Indonesian TD3 passport MRZ cleanly', () => {
  const mrz = buildValidTD3({
    issuing: 'IDN',
    surname: 'SANTOSO',
    given: 'BUDI PRASETYO',
    passNo: 'C8472910',
    nat: 'IDN',
    dobYYMMDD: '920718',
    sex: 'M',
    expYYMMDD: '310524'
  });

  const parsed = MRZParser.parseMRZText(mrz, { referenceYear: 2026 });
  assert.ok(parsed);
  assert.equal(parsed.fullyVerified, true);
  assert.equal(parsed.name, 'SANTOSO BUDI PRASETYO');
  assert.equal(parsed.passportNo, 'C8472910');
  assert.equal(parsed.nationality, 'IDN');
  assert.equal(parsed.dateOfBirth, '18/07/1992');
  assert.equal(parsed.dateOfExpiry, '24/05/2031');
  assert.equal(parsed.sex, '1');
  assert.equal(parsed.sexLabel, 'MALE');
});

test('supports given-first name ordering and female mapping', () => {
  const mrz = buildValidTD3({
    issuing: 'SGP',
    surname: 'TAN',
    given: 'MEI LING',
    passNo: 'K1234567A',
    nat: 'SGP',
    dobYYMMDD: '041102',
    sex: 'F',
    expYYMMDD: '291215'
  });

  const parsed = MRZParser.parseMRZText(mrz, { nameOrder: 'given_first', referenceYear: 2026 });
  assert.ok(parsed);
  assert.equal(parsed.fullyVerified, true);
  assert.equal(parsed.name, 'MEI LING TAN');
  assert.equal(parsed.dateOfBirth, '02/11/2004');
  assert.equal(parsed.dateOfExpiry, '15/12/2029');
  assert.equal(parsed.sex, '2');
  assert.equal(parsed.sexLabel, 'FEMALE');
});

test('normalizes German D<< issuing/nationality code to DEU', () => {
  const mrz = buildValidTD3({
    issuing: 'D<<',
    surname: 'MUSTERMANN',
    given: 'ERIKA',
    passNo: 'C01X00T47',
    nat: 'D<<',
    dobYYMMDD: '840812',
    sex: 'F',
    expYYMMDD: '300401'
  });

  const parsed = MRZParser.parseMRZText(mrz, { referenceYear: 2026 });
  assert.ok(parsed);
  assert.equal(parsed.allCriticalValid, true);
  assert.equal(parsed.nationality, 'DEU');
  assert.equal(parsed.issuingState, 'DEU');
});

test('recovers single-character OCR confusion (O->0, I->1) in passport number & dates via check digits', () => {
  const clean = buildValidTD3({
    issuing: 'THA',
    surname: 'SOMCHAI',
    given: 'ARUN',
    passNo: 'AA0123456',
    nat: 'THA',
    dobYYMMDD: '890105',
    sex: 'M',
    expYYMMDD: '320910'
  });
  const [l1, l2] = clean.split('\n');
  // Corrupt '0' -> 'O' in passport no, '0' -> 'O' in DOB, '1' -> 'I' in expiry
  const noisyL2 =
    'AAO' + l2.slice(3, 13) +
    l2.slice(13, 19).replace('0', 'O') + l2[19] +
    l2[20] +
    l2.slice(21, 27).replace('1', 'I') + l2.slice(27);

  const parsed = MRZParser.parseMRZText(`NOISE HEADER LINE\n${l1}\n${noisyL2}`, { referenceYear: 2026 });
  assert.ok(parsed);
  assert.equal(parsed.allCriticalValid, true);
  assert.equal(parsed.passportNo, 'AA0123456');
  assert.equal(parsed.dateOfBirth, '05/01/1989');
  assert.equal(parsed.dateOfExpiry, '10/09/2032');
});

test('sanitizes MDAC addresses to uppercase alphanumeric only', () => {
  assert.equal(
    MDACPresets.sanitizeAlphanumeric('No. 12-A, Jalan Bukit Bintang / KL!', 100),
    'NO 12 A JALAN BUKIT BINTANG KL'
  );
  assert.equal(MDACPresets.sanitizeName('Ahmad123 Bin Ali-Hassan'), 'AHMAD BIN ALI HASSAN');
  assert.equal(MDACPresets.sanitizeDigits('+60 12-345 6789', 12), '60123456789');
});

test('end-to-end offline OCR reads synthetic passport MRZ image using bundled mrz.traineddata.gz', async () => {
  const sampleMrz = buildValidTD3({
    issuing: 'IDN',
    surname: 'RAHMAN',
    given: 'AHMAD FAUZI',
    passNo: 'E5192837',
    nat: 'IDN',
    dobYYMMDD: '950314',
    sex: 'M',
    expYYMMDD: '301122'
  });

  const tmpImg = path.join(__dirname, '_sample_mrz_test.png');
  const [line1, line2] = sampleMrz.split('\n');

  // Render crisp monospace MRZ image using Python PIL or fallback pure-python bitmap
  execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw, ImageFont

l1, l2, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
img = Image.new('RGB', (1200, 190), color=(248, 248, 248))
draw = ImageDraw.Draw(img)
font = None
for fp in [
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
    '/usr/share/fonts/truetype/freefont/FreeMono.ttf'
]:
    try:
        font = ImageFont.truetype(fp, 38)
        break
    except Exception:
        pass
if font is None:
    font = ImageFont.load_default()
draw.text((40, 38), l1, fill=(15, 15, 15), font=font)
draw.text((40, 108), l2, fill=(15, 15, 15), font=font)
img.save(out_path)
`, line1, line2, tmpImg]);

  const langPath = path.join(__dirname, '..', 'extension', 'vendor', 'model');
  const worker = await Tesseract.createWorker('mrz', Tesseract.OEM.LSTM_ONLY, {
    langPath,
    cacheMethod: 'none'
  });

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK,
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<'
    });
    const { data } = await worker.recognize(tmpImg);
    const parsed = MRZParser.parseMRZText(data.text, { referenceYear: 2026 });
    assert.ok(parsed, `Expected MRZ parse from OCR output:\n${data.text}`);
    assert.equal(parsed.allCriticalValid, true, `Check digits failed on OCR output:\n${data.text}`);
    assert.equal(parsed.name, 'RAHMAN AHMAD FAUZI');
    assert.equal(parsed.passportNo, 'E5192837');
    assert.equal(parsed.nationality, 'IDN');
    assert.equal(parsed.dateOfBirth, '14/03/1995');
    assert.equal(parsed.dateOfExpiry, '22/11/2030');
    assert.equal(parsed.sex, '1');
  } finally {
    await worker.terminate();
    if (fs.existsSync(tmpImg)) fs.unlinkSync(tmpImg);
  }
});
