# MDAC Passport Auto-Fill (Extension 100% Offline)

Extension pelayar untuk **iPhone / iOS (Mises Browser)**, **Android (Mises / Kiwi / Lemur / Firefox Android)**, dan **Komputer (Chrome / Edge / Firefox)** bagi mempercepatkan pengisian borang **Malaysia Digital Arrival Card (MDAC)**.

## Ciri Utama
- **Imbas Pasport 100% Offline (Kamera Telefon)**: Membaca kod **MRZ 2 baris** (piawai ICAO 9303 TD3) di bahagian bawah halaman maklumat pasport menggunakan enjin OCR-B tempatan (`mrz.traineddata.gz`). Tiada gambar atau data pasport dihantar ke mana-mana pelayan luar.
- **Sokongan Kamera Natif iPhone (iOS) & Kamera Langsung**:
  - Jika pelayar menyokong kamera langsung (`getUserMedia`), ia auto-imbas secara masa nyata.
  - Pada **Mises Browser iOS (iPhone)**, ia menyokong terus butang **📸 Buka Kamera iPhone (Tangkap Pasport)** yang melancarkan kamera belakang iPhone secara natif (dengan autofokus tajam & putaran automatik 90°/270°).
- **Auto-Isi Butiran Pasport**:
  - Nama Penuh (`Name`), No. Pasport (`Passport No.`), Tarikh Lahir (`Date of Birth` — `DD/MM/YYYY`), Tarikh Luput Pasport (`Date of Passport Expiry` — `DD/MM/YYYY`), Warganegara (`Nationality / Citizenship`), Tempat Lahir (`Place of Birth` — ikut Warganegara automatik atau preset), dan Jantina (`Sex`).
- **Auto-Isi Maklumat Lalai (Preset Boleh Ubah)**:
  - Sokong pelbagai preset destinasi (cth: Hotel KL, Rumah Saudara, dll.): Emel (`Email` & `Confirm Email`), Kod Negara & No. Telefon, Mod Perjalanan (`AIR`/`LAND`/`SEA`), Negara Berlepas Terakhir, No. Penerbangan/Kenderaan, Jenis Penginapan, Alamat 1 & 2 (ditapis automatik huruf & nombor sahaja ikut syarat MDAC), Negeri, Bandar (tunggu senarai bandar MDAC dimuatkan secara automatik), dan Poskod.
- **Tarikh Ketibaan & Berlepas Manual**:
  - `Date of Arrival` dan `Date of Departure` **sengaja dibiarkan kosong** dan diserlahkan dengan bingkai biru supaya anda terus pilih sendiri sebelum selesaikan CAPTCHA dan tekan Submit.

---

## Cara Pasang di iPhone (Mises Browser iOS)

1. Pasang **Mises Browser** dari Apple App Store.
2. Buka pautan ini dalam Mises Browser iPhone untuk muat turun pakej `.crx` bertandatangan:
   - `dist/mdac-passport-autofill-mises-ios.crx`
   - Simpan fail ke app **Files** (*On My iPhone → Mises* atau *Downloads*).
3. Dalam Mises Browser iPhone, tekan ikon **Extensions** (puzzle/kotak di bar bawah) → pilih **Wallet settings / Extension settings**.
4. Tekan **Install from `.crx`** → pilih fail `mdac-passport-autofill-mises-ios.crx` yang baru dimuat turun.
5. Pastikan suis extension **MDAC Passport Auto-Fill** diaktifkan (**ON**).
6. Buka **⚙️ Tetapan Preset Lalai** untuk simpan alamat & maklumat destinasi anda, kemudian buka laman MDAC:
   `https://imigresen-online.imi.gov.my/mdac/main?registerMain`
7. Tekan **📷 Scan Pasport** → guna kamera langsung atau tekan **📸 Buka Kamera iPhone (Tangkap Pasport)** → semak butiran → tekan **✅ Auto-Isi MDAC** (jika tab pengimbas tidak tutup sendiri di iOS, tukar kembali ke tab MDAC dan borang akan terisi secara automatik).

---

## Cara Pasang di Telefon Android

### Pilihan 1: Mises Browser / Kiwi Browser / Lemur Browser
1. Pasang **Mises Browser** atau **Kiwi Browser** dari Google Play Store.
2. Muat turun fail `dist/mdac-passport-autofill-chromium.zip` (atau `dist/mdac-passport-autofill-mises-ios.crx`) ke telefon Android anda.
3. Buka menu **Extensions** (`chrome://extensions`) → aktifkan **Developer mode** → tekan **+(from .zip/.crx/.user.js)** → pilih fail tersebut.

### Pilihan 2: Firefox Android / Komputer
- **Chrome / Edge Desktop**: Buka `chrome://extensions` → aktifkan **Developer mode** → tekan **Load unpacked** → pilih folder `extension/`.
- **Firefox Desktop / Android Developer**: Gunakan fail `dist/mdac-passport-autofill-firefox.xpi`.

---

## Pembangun / Ujian
```bash
npm run package   # Bina dist/mdac-passport-autofill-mises-ios.crx, chromium.zip & firefox.xpi
npm test          # Jalankan ujian penghurai MRZ, OCR offline sebenar, auto-isi DOM & pengesahan CRX3
```
