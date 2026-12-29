# MDAC Passport Auto-Fill (Extension 100% Offline)

Extension pelayar untuk **Android** (Mises Browser / Kiwi Browser / Lemur Browser / Firefox Android) dan **Komputer** (Chrome / Edge / Firefox) bagi mempercepatkan pengisian borang **Malaysia Digital Arrival Card (MDAC)**.

## Ciri Utama
- **Imbas Pasport 100% Offline (Kamera Telefon)**: Membaca kod **MRZ 2 baris** (piawai ICAO 9303 TD3) di bahagian bawah halaman maklumat pasport menggunakan enjin OCR-B tempatan (`mrz.traineddata.gz`). Tiada gambar atau data pasport dihantar ke mana-mana pelayan luar.
- **Auto-Isi Butiran Pasport**:
  - Nama Penuh (`Name`)
  - No. Pasport (`Passport No.`)
  - Tarikh Lahir (`Date of Birth` — `DD/MM/YYYY`)
  - Tarikh Luput Pasport (`Date of Passport Expiry` — `DD/MM/YYYY`)
  - Warganegara (`Nationality / Citizenship`)
  - Tempat Lahir (`Place of Birth` — ikut Warganegara secara automatik atau ikut preset)
  - Jantina (`Sex`)
- **Auto-Isi Maklumat Lalai (Preset Boleh Ubah)**:
  - Sokong pelbagai preset destinasi (cth: Hotel KL, Rumah Saudara, dll.).
  - Auto-isi `Email` & `Confirm Email`, `Country / Region Code`, `Mobile No.`, `Mode of Travel`, `Last Port of Embarkation`, `Flight / Vessel / Transportation No.`, `Accommodation of Stay`, `Address 1 & 2` (ditapis automatik huruf & nombor sahaja ikut syarat MDAC), `State`, `City` (tunggu senarai bandar dimuatkan secara automatik), dan `Postcode`.
- **Tarikh Ketibaan & Berlepas Manual**:
  - `Date of Arrival` dan `Date of Departure` **sengaja dibiarkan kosong** dan diserlahkan dengan bingkai biru supaya anda terus pilih sendiri sebelum selesaikan CAPTCHA dan tekan Submit.

---

## Cara Pasang di Telefon Android

### Pilihan 1: Mises Browser / Kiwi Browser / Lemur Browser (Paling Mudah)
1. Muat turun **Mises Browser** atau **Kiwi Browser** dari Google Play Store.
2. Salin fail `dist/mdac-passport-autofill-chromium.zip` ke telefon Android anda.
3. Buka Mises / Kiwi Browser → tekan menu **Extensions** (atau taip `chrome://extensions` di bar alamat).
4. Aktifkan **Developer mode**.
5. Tekan **+(from .zip/.crx/.user.js)** → pilih fail `mdac-passport-autofill-chromium.zip`.
6. Extension **MDAC Passport Auto-Fill** akan aktif serta-merta.

### Pilihan 2: Firefox Android (Nightly / Beta) atau Komputer
- **Chrome / Edge Desktop**: Buka `chrome://extensions` → aktifkan **Developer mode** → tekan **Load unpacked** → pilih folder `extension/`.
- **Firefox Desktop / Android Developer**: Gunakan fail `dist/mdac-passport-autofill-firefox.xpi` (pada Firefox Desktop: `about:debugging` → *Load Temporary Add-on* → pilih fail manifest/xpi; pada Firefox Android Nightly: sokong pemasangan add-on tersuai / `web-ext`).

---

## Cara Guna Harian
1. Buka **⚙️ Tetapan Preset Lalai** (melalui ikon extension atau butang `⚙️` di bar bawah laman MDAC) → masukkan alamat destinasi, negeri, bandar, emel, dan no. telefon lalai → klik **💾 Simpan Tetapan**.
2. Buka laman MDAC: `https://imigresen-online.imi.gov.my/mdac/main?registerMain`.
3. Tekan butang hijau **📷 Scan Pasport** di bar terapung bawah skrin.
4. Halakan kamera belakang ke **2 baris kod `P<...`** di bahagian bawah pasport (boleh hidupkan lampu suluh `🔦` jika gelap, atau pilih gambar dari `🖼️ Pilih Gambar`).
5. Semak sekilas butiran yang dikesan → tekan **✅ Auto-Isi MDAC**.
6. Kembali automatik ke borang MDAC → semua butiran pasport & destinasi sudah terisi → anda cuma pilih **Date of Arrival**, **Date of Departure**, selesaikan **CAPTCHA**, dan tekan **SUBMIT**.

---

## Pembangun / Ujian
```bash
npm test          # Jalankan ujian penghurai MRZ, OCR offline sebenar & auto-isi DOM MDAC
npm run package   # Bina semula dist/mdac-passport-autofill-chromium.zip & firefox.xpi
```
