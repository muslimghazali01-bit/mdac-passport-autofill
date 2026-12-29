'use strict';

/**
 * Packages ready-to-install extension archives:
 * - dist/mdac-passport-autofill-mises-ios.crx  (Signed CRX3 for Mises Browser iOS iPhone & Android)
 * - dist/mdac-passport-autofill-chromium.zip   (Mises / Kiwi / Lemur Android & Desktop Chrome/Edge)
 * - dist/mdac-passport-autofill-firefox.xpi    (Firefox Android / Firefox Desktop)
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const rootDir = path.join(__dirname, '..');
const extDir = path.join(rootDir, 'extension');
const distDir = path.join(rootDir, 'dist');
const keysDir = path.join(rootDir, '.keys');
const keyFile = path.join(keysDir, 'crx-signing-key.pem');

fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(keysDir, { recursive: true });

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function zipDirectory(sourceDir, outFile) {
  if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
  execFileSync('python3', ['-c', `
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for root, _, files in os.walk(src):
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, src)
            zf.write(full, rel)
`, sourceDir, outFile]);
}

// --- Minimal Protobuf encoder for CRX3 header ---
function encodeVarint(value) {
  const bytes = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

function encodeLenDelimited(fieldNumber, payloadBuf) {
  const tag = (fieldNumber << 3) | 2;
  return Buffer.concat([encodeVarint(tag), encodeVarint(payloadBuf.length), payloadBuf]);
}

function getOrCreateSigningKey() {
  if (fs.existsSync(keyFile)) {
    return crypto.createPrivateKey(fs.readFileSync(keyFile, 'utf8'));
  }
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return privateKey;
}

/**
 * Wrap a ZIP buffer in a spec-compliant CRX3 signed container.
 * See Chromium components/crx_file/crx3.proto.
 */
function buildCrx3(zipBuffer, privateKey) {
  const publicKeyDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const crxId = crypto.createHash('sha256').update(publicKeyDer).digest().subarray(0, 16);

  // message SignedData { optional bytes crx_id = 1; }
  const signedHeaderData = encodeLenDelimited(1, crxId);

  // Signature over: "CRX3 SignedData\x00" + uint32LE(signedHeaderData.length) + signedHeaderData + zipBuffer
  const prefix = Buffer.from('CRX3 SignedData\0', 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(signedHeaderData.length, 0);

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(prefix);
  signer.update(lenBuf);
  signer.update(signedHeaderData);
  signer.update(zipBuffer);
  const signature = signer.sign(privateKey);

  // message AsymmetricKeyProof { optional bytes public_key = 1; optional bytes signature = 2; }
  const keyProof = Buffer.concat([
    encodeLenDelimited(1, publicKeyDer),
    encodeLenDelimited(2, signature)
  ]);

  // message CrxFileHeader {
  //   repeated AsymmetricKeyProof sha256_with_rsa = 2;
  //   optional bytes signed_header_data = 10000;
  // }
  const headerBuf = Buffer.concat([
    encodeLenDelimited(2, keyProof),
    encodeLenDelimited(10000, signedHeaderData)
  ]);

  const magic = Buffer.from('Cr24', 'ascii');
  const version = Buffer.alloc(4);
  version.writeUInt32LE(3, 0);
  const headerLen = Buffer.alloc(4);
  headerLen.writeUInt32LE(headerBuf.length, 0);

  return Buffer.concat([magic, version, headerLen, headerBuf, zipBuffer]);
}

// 1. Clean Chromium / Mises iOS staging directory (no Firefox-only browser_specific_settings)
const tmpChromiumDir = path.join(distDir, '_tmp_chromium');
if (fs.existsSync(tmpChromiumDir)) fs.rmSync(tmpChromiumDir, { recursive: true, force: true });
copyDir(extDir, tmpChromiumDir);
const crManifestPath = path.join(tmpChromiumDir, 'manifest.json');
const crManifest = JSON.parse(fs.readFileSync(crManifestPath, 'utf8'));
delete crManifest.browser_specific_settings;
fs.writeFileSync(crManifestPath, JSON.stringify(crManifest, null, 2) + '\n', 'utf8');

const chromiumZip = path.join(distDir, 'mdac-passport-autofill-chromium.zip');
zipDirectory(tmpChromiumDir, chromiumZip);
fs.rmSync(tmpChromiumDir, { recursive: true, force: true });

// 2. Signed CRX3 bundle for Mises Browser iOS (iPhone) & Android
const privateKey = getOrCreateSigningKey();
const zipBuf = fs.readFileSync(chromiumZip);
const crxBuf = buildCrx3(zipBuf, privateKey);
const misesCrx = path.join(distDir, 'mdac-passport-autofill-mises-ios.crx');
fs.writeFileSync(misesCrx, crxBuf);

// 3. Firefox bundle (.xpi) with background.scripts
const tmpFirefoxDir = path.join(distDir, '_tmp_firefox');
if (fs.existsSync(tmpFirefoxDir)) fs.rmSync(tmpFirefoxDir, { recursive: true, force: true });
copyDir(extDir, tmpFirefoxDir);
const ffManifestPath = path.join(tmpFirefoxDir, 'manifest.json');
const ffManifest = JSON.parse(fs.readFileSync(ffManifestPath, 'utf8'));
ffManifest.background = { scripts: ['src/background.js'] };
fs.writeFileSync(ffManifestPath, JSON.stringify(ffManifest, null, 2) + '\n', 'utf8');

const firefoxXpi = path.join(distDir, 'mdac-passport-autofill-firefox.xpi');
zipDirectory(tmpFirefoxDir, firefoxXpi);
fs.rmSync(tmpFirefoxDir, { recursive: true, force: true });

const mb = (p) => (fs.statSync(p).size / (1024 * 1024)).toFixed(2);
console.log(`Built Mises iOS CRX3:  ${misesCrx} (${mb(misesCrx)} MB)`);
console.log(`Built Chromium bundle: ${chromiumZip} (${mb(chromiumZip)} MB)`);
console.log(`Built Firefox bundle:  ${firefoxXpi} (${mb(firefoxXpi)} MB)`);
