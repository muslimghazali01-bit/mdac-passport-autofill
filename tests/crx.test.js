'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

function readVarint(buf, offset) {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result >>> 0, next: pos };
}

function parseProtobufFields(buf) {
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const tagRes = readVarint(buf, pos);
    const fieldNumber = tagRes.value >>> 3;
    const wireType = tagRes.value & 7;
    assert.equal(wireType, 2, `Unexpected wireType ${wireType} for field ${fieldNumber}`);
    const lenRes = readVarint(buf, tagRes.next);
    const end = lenRes.next + lenRes.value;
    fields.push({ fieldNumber, data: buf.subarray(lenRes.next, end) });
    pos = end;
  }
  return fields;
}

test('generated Mises iOS .crx is a valid cryptographically signed CRX3 archive containing clean MV3 manifest', () => {
  const crxPath = path.join(__dirname, '..', 'dist', 'mdac-passport-autofill-mises-ios.crx');
  assert.ok(fs.existsSync(crxPath), 'Expected dist/mdac-passport-autofill-mises-ios.crx to exist');

  const buf = fs.readFileSync(crxPath);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'Cr24');
  assert.equal(buf.readUInt32LE(4), 3);

  const headerLen = buf.readUInt32LE(8);
  const headerBuf = buf.subarray(12, 12 + headerLen);
  const zipBuf = buf.subarray(12 + headerLen);

  // ZIP payload starts with PK\x03\x04
  assert.equal(zipBuf.subarray(0, 4).toString('hex'), '504b0304');

  const headerFields = parseProtobufFields(headerBuf);
  const proofField = headerFields.find((f) => f.fieldNumber === 2);
  const signedDataField = headerFields.find((f) => f.fieldNumber === 10000);
  assert.ok(proofField, 'Missing sha256_with_rsa proof');
  assert.ok(signedDataField, 'Missing signed_header_data');

  const proofSub = parseProtobufFields(proofField.data);
  const publicKeyDer = proofSub.find((f) => f.fieldNumber === 1).data;
  const signature = proofSub.find((f) => f.fieldNumber === 2).data;

  const signedSub = parseProtobufFields(signedDataField.data);
  const crxId = signedSub.find((f) => f.fieldNumber === 1).data;
  const expectedCrxId = crypto.createHash('sha256').update(publicKeyDer).digest().subarray(0, 16);
  assert.deepEqual(crxId, expectedCrxId);

  // Verify RSA-SHA256 signature
  const prefix = Buffer.from('CRX3 SignedData\0', 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(signedDataField.data.length, 0);

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(prefix);
  verifier.update(lenBuf);
  verifier.update(signedDataField.data);
  verifier.update(zipBuf);

  const pubKey = crypto.createPublicKey({ key: publicKeyDer, format: 'der', type: 'spki' });
  assert.equal(verifier.verify(pubKey, signature), true, 'CRX3 RSA-SHA256 signature failed verification');

  // Verify embedded manifest.json inside ZIP has no Firefox-only gecko key
  const manifestJson = execFileSync('python3', ['-c', `
import io, sys, zipfile
buf = open(sys.argv[1], 'rb').read()[int(sys.argv[2]):]
with zipfile.ZipFile(io.BytesIO(buf)) as zf:
    print(zf.read('manifest.json').decode('utf-8'))
`, crxPath, String(12 + headerLen)], { encoding: 'utf8' });
  const manifest = JSON.parse(manifestJson);
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.browser_specific_settings, undefined);
});
