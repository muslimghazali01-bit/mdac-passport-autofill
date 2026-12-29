'use strict';

/**
 * Packages ready-to-install extension archives:
 * - dist/mdac-passport-autofill-chromium.zip  (Mises / Kiwi / Lemur / Edge / Chrome)
 * - dist/mdac-passport-autofill-firefox.xpi   (Firefox Android / Firefox Desktop)
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const rootDir = path.join(__dirname, '..');
const extDir = path.join(rootDir, 'extension');
const distDir = path.join(rootDir, 'dist');
const tmpFirefoxDir = path.join(distDir, '_tmp_firefox');

fs.mkdirSync(distDir, { recursive: true });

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

// 1. Chromium bundle (.zip)
const chromiumZip = path.join(distDir, 'mdac-passport-autofill-chromium.zip');
zipDirectory(extDir, chromiumZip);

// 2. Firefox bundle (.xpi) with background.scripts for Firefox Android compatibility
if (fs.existsSync(tmpFirefoxDir)) fs.rmSync(tmpFirefoxDir, { recursive: true, force: true });
copyDir(extDir, tmpFirefoxDir);
const ffManifestPath = path.join(tmpFirefoxDir, 'manifest.json');
const ffManifest = JSON.parse(fs.readFileSync(ffManifestPath, 'utf8'));
ffManifest.background = { scripts: ['src/background.js'] };
fs.writeFileSync(ffManifestPath, JSON.stringify(ffManifest, null, 2) + '\n', 'utf8');

const firefoxXpi = path.join(distDir, 'mdac-passport-autofill-firefox.xpi');
zipDirectory(tmpFirefoxDir, firefoxXpi);
fs.rmSync(tmpFirefoxDir, { recursive: true, force: true });

const cSize = (fs.statSync(chromiumZip).size / (1024 * 1024)).toFixed(2);
const fSize = (fs.statSync(firefoxXpi).size / (1024 * 1024)).toFixed(2);
console.log(`Built Chromium bundle: ${chromiumZip} (${cSize} MB)`);
console.log(`Built Firefox bundle:  ${firefoxXpi} (${fSize} MB)`);
