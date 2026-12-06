# Panduan Penggunaan TestPilot Test Manager (User Manual)

Dokumen ini memandu pengguna baru menjalankan siklus kerja Quality Assurance (QA) di TestPilot Test Manager dari persiapan awal project hingga evaluasi hasil pengujian. Seluruh urutan disusun mengikuti standar praktik QA (ketertelusuran kebutuhan, pemisahan rencana dan eksekusi, pembuktian hasil uji, serta evaluasi ambang batas performa) dan disesuaikan dengan cara kerja fitur di dalam aplikasi.

---

## Gambaran Umum Alur Kerja

Daripada membuat ulang project untuk setiap jenis pengujian, satu project di TestPilot dirancang menampung pengujian manual, otomasi Playwright, dan uji beban Grafana k6 sekaligus. Anda cukup menyiapkan **Pondasi Project** satu kali di awal, kemudian memilih satu atau beberapa alur kerja sesuai kebutuhan rilis.

```mermaid
flowchart TD
    W["1. Buat Workspace & Undang Tim (/onboarding)"] --> F1["2. Buat Project Baru (/projects)"]
    F1 --> F2["3. Atur Test Environments & Modul Opsional (/projects/:id/settings)"]

    F2 --> T1["Alur 1: Manage Test Scenario (Manual QA)"]
    F2 --> T2["Alur 2: Manage Automation Test (Playwright)"]
    F2 --> T3["Alur 3: Manage Performance Test (Grafana k6)"]

    T1 --> M1["Requirements (Opsional) -> Test Suite -> Test Case -> Test Plan -> Test Run (+ Pilih Case) -> Eksekusi Manual & Evidence/Bug"]
    T2 --> A1["Test Suite & Case -> Tab Script -> Pasang Chrome Extension -> Record / AI Generate -> Run Script -> Cek Evidence"]
    T3 --> P1["Aktifkan Modul Performance -> Pilih Template Preset k6 & SLA Threshold -> Run -> Evaluasi Grafik p95, RPS & Error Rate"]
```

Secara otomatis (atau manual bila diatur oleh Manager/Owner), status tahapan project (*Workflow Stage*) akan bergerak mengikuti progres artefak di dalam project:
1. **Requirements**: Project baru dibuat dan sedang mengumpulkan kebutuhan fitur.
2. **Test Design**: Tim mulai menyusun Test Suite dan Test Case.
3. **Testing**: Terdapat minimal satu siklus Test Run berstatus *In Progress*.
4. **Waiting UAT / UAT / Tabletop / Komite Deployment**: Tahapan verifikasi bisnis dan kesiapan operasional sebelum rilis.
5. **Release Readiness / Released**: Dokumen kesiapan rilis (*Go / Conditional Go*) telah dilengkapi dan ditandatangani.

---

## Tahap 0: Pondasi Project (Dilakukan 1 Kali di Awal)

Sebelum masuk ke penulisan skenario maupun pembuatan script, selesaikan dua pengaturan dasar berikut agar alur eksekusi di tahap selanjutnya tidak terhambat.

### Langkah 0.1: Buat Project Baru & Pilih Modul Opsional
1. Buka menu **Projects** (`/projects`), lalu klik tombol **Create project** (atau **Create your first project**).
2. Isi **Name** (wajib), **Key** (kode singkat project, opsional karena akan diturunkan otomatis dari nama bila dikosongkan), dan **Description**.
3. Pada bagian **Optional Modules**, perhatikan dua opsi berikut:
   - **Performance**: Centang opsi ini jika project akan menjalankan pengujian beban menggunakan Grafana k6. Secara bawaan saat membuat project baru dari modal ini, opsi Performance belum tercentang. Jika terlewat, Anda tetap dapat mengaktifkannya kapan saja melalui **Project settings**.
   - **AI Eval**: Centang jika project memerlukan evaluasi kualitas prompt atau model AI.
4. Klik **Create project**. Anda akan diarahkan ke halaman **Project home** (`/projects/:id/dashboard`).

> **Catatan Peran (RBAC)**: Hanya pengguna dengan peran **Owner**, **Admin**, atau **Manager** yang dapat membuat project dan mengubah pengaturan project. Pengguna dengan peran **QA Engineer** dapat langsung menyusun skenario, merekam otomasi, dan menjalankan pengujian pada project yang sudah ditugaskan.

### Langkah 0.2: Siapkan Test Environments (Wajib Sebelum Eksekusi Test Plan)
1. Dari menu navigasi kiri di dalam project, klik **Project settings** di bagian bawah, lalu pilih tab **Test Environments** (`/projects/:id/settings?tab=testRuns`).
2. Masukkan nama environment pada kolom **Environment name** (contoh: `Staging`, `SIT`, atau `UAT`) dan alamat aplikasi pada kolom **Environment URL** (contoh: `https://staging.aplikasi-anda.com` lengkap dengan `http://` atau `https://`).
3. Klik tombol tambah lalu simpan perubahan.

**Mengapa langkah ini krusial?**
- Saat membuat **Test Run** dari dalam halaman **Test Plan**, pilihan **Environment** bersifat wajib. Tanpa minimal satu environment aktif (nama dan URL terisi), tombol pembuatan Test Run pada Test Plan akan terkunci.
- URL environment ini menjadi acuan konsisten bagi anggota tim saat mengisi *Target URL* di pengujian otomasi Playwright maupun endpoint uji performa k6.

---

## Alur 1: Manage Test Scenario (Pengujian Manual & Governance QA)

Alur ini digunakan untuk mengelola siklus pengujian fungsional terstruktur mulai dari pemetaan kebutuhan bisnis hingga pelaporan eksekusi manual dan pencatatan temuan (*defect*).

### Langkah 1.1: Tambahkan Requirements untuk Ketertelusuran (Disarankan)
Sesuai standar QA, setiap kasus uji sebaiknya ditautkan ke kebutuhan fitur agar cakupan pengujian (*Test Coverage %*) dapat diukur secara objektif.
1. Buka menu **Requirements** (`/projects/:id/requirements`) pada bagian *Test management*.
2. Anda dapat memilih salah satu sumber kebutuhan:
   - **Tab Manual**: Klik tambah requirement manual untuk mencatat kode dan spesifikasi fitur langsung di TestPilot.
   - **Integrasi Jira / Linear / Notion**: Hubungkan akun workspace melalui **Workspace settings -> Integrations**, petakan project pada **Project settings -> Integrations**, lalu sinkronkan tiket ke halaman Requirements.
3. Jika tim Anda ingin langsung mencoba eksekusi cepat tanpa dokumen requirement, langkah ini boleh dilewati terlebih dahulu (kartu *Test coverage* di dashboard akan menampilkan keterangan belum ada requirement tertaut).

### Langkah 1.2: Buat Test Suite (Pengelompokan Modul)
1. Buka menu **Test cases** (`/projects/:id/testcases`).
2. Lihat panel **Suites** di sisi kiri layar, lalu klik tombol tambah suite (`+`).
3. Berikan nama sesuai modul atau fitur produk (contoh: `Autentikasi`, `Keranjang Belanja`, `Pembayaran`), isi deskripsi atau *preconditions* tingkat modul bila perlu, lalu simpan.
4. Anda dapat menyusun sub-suite bertingkat (induk dan anak) untuk menjaga kerapian repositori ketika jumlah skenario bertambah besar.

### Langkah 1.3: Buat Test Case (Kasus Uji Terstruktur)
1. Masih di halaman **Test cases**, pilih Test Suite tujuan di panel kiri, lalu klik tombol **New Test Case**.
2. Lengkapi atribut utama sesuai standar dokumentasi QA:
   - **Title**: Judul skenario yang spesifik menjelaskan kondisi dan hasil yang diuji.
   - **Scenario Type / ID Prefix**: Pilih kategori skenario (`SMOKE`, `IT` untuk Integration Test, `UAT`, `REG` untuk Regression, atau `DT`) serta prioritas (`P0` Kritis hingga `P3` Rendah).
   - **Preconditions**: Prasyarat data atau kondisi akun sebelum langkah uji dimulai.
   - **Steps (Action & Expected Result)**: Tuliskan urutan tindakan pengguna beserta hasil ekspektasi yang dapat diverifikasi untuk setiap langkah.
   - **Context / Linked Requirements**: Tautkan Test Case ke item Requirement (jika sudah dibuat pada Langkah 1.1) agar terhitung dalam matriks ketertelusuran.
3. Simpan Test Case. Anda juga dapat mengimpor banyak kasus uji sekaligus dari file CSV/XLSX menggunakan tombol **Import**.

### Langkah 1.4: Buat Test Plan (Rencana Siklus Rilis)
Test Plan berfungsi mengikat ruang lingkup pengujian, jadwal (*Start Date* & *Due Date*), target versi rilis, serta formulir persetujuan rencana uji (*QA Test Plan Form*).
1. Buka menu **Test plans** (`/projects/:id/plans`), lalu klik **New test plan**.
2. Isi nama rencana uji (contoh: `Regression Rilis v2.4`), target rilis, deskripsi cakupan, serta rentang tanggal mulai dan tenggat selesai.
3. Simpan Test Plan, lalu klik kartu Test Plan tersebut untuk masuk ke halaman detailnya (`/projects/:id/plans/:planId`).

### Langkah 1.5: Buat Test Run untuk Test Plan & Masukkan Test Case
Di TestPilot, satu Test Plan dapat menaungi beberapa **Test Run** (misalnya Run putaran pertama di `SIT`, Run *retest* perbaikan bug, dan Run di `Staging`).
1. Di halaman detail **Test Plan**, klik tombol **Create test run**.
2. Isi **Run Name** dan pilih **Environment** (dari daftar yang sudah disiapkan pada Langkah 0.2), lalu klik **Create Test Run**.
3. Klik nama Test Run yang baru terbentuk untuk membuka halaman kerja eksekusinya (`/projects/:id/cycles/:cycleId`).
4. **Penting**: Test Run yang baru dibuat dari Test Plan awalnya masih berisi `0` kasus uji (status `Planning`). Klik tombol **Add test cases** di halaman Test Run tersebut, filter berdasarkan **Suite** atau prioritas yang ingin diuji, centang kasus uji, lalu konfirmasi penambahan.

> **Alternatif Cepat**: Anda juga dapat membuat Test Run langsung dari halaman **Runs** (`/projects/:id/cycles`), menambahkan kasus uji di dalamnya, lalu menautkannya ke Test Plan melalui tombol **Link existing run** di halaman detail Test Plan.

### Langkah 1.6: Jalankan Eksekusi Manual, Lampirkan Evidence & Catat Bug
1. Di halaman detail **Test Run** (`/projects/:id/cycles/:cycleId`), klik salah satu baris Test Case untuk membuka panel eksekusi langkah demi langkah.
2. Jalankan pengujian pada aplikasi target sesuai urutan *Action* dan cocokkan dengan *Expected Result*.
3. Tetapkan status eksekusi:
   - **Passed**: Seluruh langkah sesuai ekspektasi.
   - **Failed**: Hasil aktual menyimpang dari ekspektasi.
   - **Blocked**: Pengujian tertahan kendala eksternal atau prasyarat yang belum siap.
   - **Skipped / Retest**: Dilewati sementara atau ditandai untuk pengujian ulang.
4. Pada bagian **Execution Evidence**, unggah tangkapan layar (*screenshot*), rekaman layar, atau file log sebagai bukti audit pengujian.
5. Jika status **Failed**, klik tombol **Log Bug** langsung dari panel eksekusi tersebut. Bug yang dicatat dari sini otomatis tertaut ke Test Case dan Test Run terkait, serta langsung terpantau di menu **Bugs** (`/projects/:id/bugs`) dan laporan **Insights** (`/projects/:id/reports`).

---

## Alur 2: Manage Automation Test (Playwright, Web Recorder & AI)

Alur ini memungkinkan tim mengubah skenario uji fungsional menjadi script otomasi **Playwright TypeScript** yang memiliki riwayat versi (*version history*), dapat dijalankan ulang kapan saja, dan menyimpan bukti eksekusi langsung pada skenario tersebut.

### Langkah 2.1: Siapkan Test Suite & Test Case
Gunakan Test Suite dan Test Case yang sudah Anda buat pada Alur 1, atau buat Suite dan Test Case baru di menu **Test cases** (`/projects/:id/testcases`). Penulisan langkah uji (*Steps*) yang jelas pada Test Case akan sangat membantu apabila Anda ingin menghasilkan script secara otomatis menggunakan agen AI.

### Langkah 2.2: Pasang Ekstensi Chrome TestPilot Web Recorder
Untuk merekam interaksi browser secara langsung maupun memicu eksekusi dari tab script, pasang ekstensi pendamping di Google Chrome satu kali saja:
1. Buka halaman **Test cases**, klik salah satu Test Case untuk membuka panel detailnya, lalu pilih tab **Script**.
2. Jika ekstensi belum terpasang, klik tombol **Record** atau **Run** untuk memunculkan panduan instalasi, lalu klik **Download Extension (.zip)** (atau unduh langsung dari `/downloads/testpilot-web-recorder.zip`) dan ekstrak file ZIP tersebut ke sebuah folder di komputer Anda.
3. Buka tab baru di Chrome dan akses alamat `chrome://extensions/`.
4. Aktifkan sakelar **Developer mode** di pojok kanan atas.
5. Klik tombol **Load unpacked**, lalu pilih folder hasil ekstraksi tadi.
6. Kembali ke tab TestPilot dan klik **Re-check Connection** (atau muat ulang halaman) hingga status ekstensi terdeteksi siap.

### Langkah 2.3: Rekam Interaksi Manual atau Generate Script Otomatis
Di dalam tab **Script** pada detail Test Case, isi kolom **Target URL** terlebih dahulu (misalnya menggunakan URL `Staging` dari environment Anda), lalu pilih salah satu dari tiga cara pembuatan script:
1. **Web Recorder (Rekam Manual)**: Klik **Record** untuk membuka jendela browser perekam. Lakukan klik, pengisian input, atau perpindahan tab di aplikasi target seperti pengguna biasa. Setiap tindakan otomatis dikompilasi menjadi kode Playwright dan disimpan ke Test Case saat perekaman diakhiri.
2. **3-Agent AI Generator**: Klik tombol **AI Generate** agar pipeline agen otomatis membaca langkah uji manual Test Case Anda, menjelajahi *Target URL*, memverifikasi selektor elemen asli di halaman, dan menyimpan script Playwright yang sudah tervalidasi.
3. **Starter Template / Penulisan Manual**: Gunakan tombol template dasar Playwright atau ketik langsung kode `.spec.ts` pada editor kode, lalu klik **Save Script** di bawah editor untuk menyimpan versi aktif (`v1`, `v2`, dan seterusnya).

### Langkah 2.4: Jalankan Script Otomasi (Run)
Anda dapat menjalankan script dalam dua cakupan:
- **Eksekusi Per Skenario (Dari Tab Script)**: Pilih browser (`Chromium`, `Firefox`, atau `WebKit`) serta mode eksekusi (**Headless** berjalan di *worker runner* belakang layar, atau **Headed** berjalan tampak di layar melalui ekstensi Chrome untuk kebutuhan *debugging*), lalu klik **Run**.
- **Eksekusi Massal Satu Siklus (Dari Menu Runs)**: Masukkan kumpulan Test Case yang sudah memiliki script ke dalam sebuah **Test Run** (`/projects/:id/cycles/:cycleId`), lalu klik tombol **Run Scripts** untuk mengeksekusi seluruh script secara terjadwal dalam satu siklus rilis.

### Langkah 2.5: Periksa Hasil Eksekusi & Evidence Skenario
1. Begitu eksekusi selesai (`passed`, `failed`, atau `error`), gulir ke bagian hasil eksekusi di bawah editor pada tab **Script**.
2. Periksa keluaran **stdout / log eksekusi** serta durasi pengujian.
3. Apabila terjadi kegagalan (*failed*), tinjau kotak **Failure Analysis** (baris kode yang gagal, selektor, nilai *Expected* vs *Received*) atau jalankan **Zyra Failure Triage** untuk membedakan apakah kegagalan disebabkan bug aplikasi atau perubahan selektor UI (lengkap dengan tombol **AI Heal** bila selektor perlu diperbaiki).
4. Periksa panel **Execution Evidence** di bagian bawah hasil run untuk melihat tangkapan layar (*screenshot*), rekaman panggilan API, atau berkas *trace* yang tertaut otomatis ke eksekusi skenario tersebut.

---

## Alur 3: Manage Performance Test (Grafana k6)

Alur ini digunakan untuk menguji ketahanan, kapasitas trafik, dan waktu respons endpoint API maupun alur bisnis web menggunakan **Grafana k6** tanpa harus menyiapkan infrastruktur k6 terpisah di komputer lokal.

### Langkah 3.1: Pastikan Modul Performance Aktif pada Project
1. Lihat menu navigasi kiri pada bagian *Execution*.
2. Jika menu **Performance** belum tampil, buka **Project settings -> General** (`/projects/:id/settings`), centang modul **Performance**, lalu simpan perubahan. Menu **Performance** akan langsung muncul di navigasi kiri.

### Langkah 3.2: Buat Konfigurasi Performance Test dengan Template k6
1. Buka menu **Performance** (`/projects/:id/performance`).
2. Klik tombol **New Performance Test** (atau **Record Web Flow** jika ingin merekam rangkaian panggilan API langsung dari interaksi halaman web atau mengimpor berkas `.har`).
3. Isi **Name** dan pilih mode konfigurasi sesuai kebutuhan:
   - **Builder Mode (Direkomendasikan untuk Mulai Cepat)**: Cukup tentukan HTTP Method (`GET`, `POST`, `PUT`, `DELETE`), **Target URL**, Header (seperti token `Authorization`), serta Payload Body tanpa perlu menulis kode JavaScript. Pada halaman detail skenario, Anda juga dapat langsung memilih **Load Profile Presets** standar QA:
     - `Smoke` (`3 VUs` selama `15s`): Verifikasi awal bahwa endpoint merespons tanpa error pada beban ringan.
     - `Ramp-Up Load` (`0 -> 25 -> 0 VUs` selama `40s`): Mengukur kestabilan waktu respons saat trafik naik bertahap.
     - `Spike Test` (lonjakan mendadak ke `60 VUs`): Menguji ketahanan sistem menghadapi lonjakan trafik tiba-tiba.
     - `Stress Test` (naik bertahap hingga `80 VUs`): Mencari titik jenuh kapasitas layanan.
     - `Constant RPS` (`20 req/s` konstan): Menguji target *throughput* pasti per detik.
   - **Script Mode (Template k6 Kustom)**: Otomatis mengisi editor dengan template standar script Grafana k6 (`http.get`, `check`, `sleep`, dan `options.thresholds`) yang siap langsung dijalankan atau dimodifikasi untuk logika autentikasi dinamis.
4. Tetapkan **SLA Thresholds** (kriteria lulus otomatis sesuai standar performa QA), misalnya **p95 Latency** di bawah `500 ms` dan **Error Rate** maksimal `1%`, lalu simpan konfigurasi.

### Langkah 3.3: Jalankan Pengujian Beban (Run)
1. Dari daftar skenario di `/projects/:id/performance` atau dari halaman detail skenario (`/projects/:id/performance/:testId`), klik tombol **Run**.
2. Pekerjaan uji beban akan dikirim ke *k6 worker* khusus dan statusnya diperbarui secara langsung (*queued* -> *running* -> *passed* / *failed*).

### Langkah 3.4: Evaluasi Hasil & Grafik Metrik Performa
Klik skenario tersebut untuk memeriksa laporan lengkap eksekusi di `/projects/:id/performance/:testId`:
- **Status Ambang Batas (Thresholds Verdict)**: Status akhir bernilai **passed** hanya jika seluruh batas SLA (*p95* dan *error rate*) terpenuhi. Jika salah satu melampaui ambang batas, run otomatis ditandai **failed** meskipun server tidak mati.
- **Metrik Utama**: Bandingkan angka **p95 Latency (ms)**, **Average / Median / p90 / Max Latency**, **RPS (Requests per Second)**, **Total Requests**, serta persentase **Error Rate**.
- **Grafik Time-Series k6**: Amati pergerakan kurva latensi terhadap jumlah *Virtual Users* dari detik ke detik untuk mendeteksi kapan waktu respons mulai melambat, serta periksa log keluaran k6 di bagian bawah halaman bila ada pemeriksaan (`checks`) yang gagal.

---

## Kendala Umum & Solusi Cepat (Troubleshooting)

### 1. Tombol "Create Test Run" di dalam Test Plan tidak bisa diklik
**Penyebab**: Project belum memiliki konfigurasi **Test Environment** yang lengkap (nama dan URL wajib terisi).
**Solusi**: Buka **Project settings -> Test Environments** (`/projects/:id/settings?tab=testRuns`), tambahkan minimal satu environment beserta URL aplikasinya, simpan, lalu kembali ke halaman Test Plan.

### 2. Test Run sudah dibuat dari Test Plan, tetapi daftar eksekusinya kosong (`0 cases`)
**Penyebab**: Pembuatan Test Run dari Test Plan menyiapkan wadah siklus pada environment terpilih, sehingga Anda dapat memilih subset kasus uji yang relevan untuk putaran tersebut.
**Solusi**: Buka Test Run terkait (`/projects/:id/cycles/:cycleId`), klik tombol **Add test cases**, pilih Suite atau centang Test Case yang akan diuji, lalu simpan.

### 3. Menu "Performance" tidak terlihat di Sidebar kiri
**Penyebab**: Opsi modul opsional **Performance** tidak dicentang ketika project pertama kali dibuat.
**Solusi**: Minta **Owner** atau **Manager** project membuka **Project settings -> General** (`/projects/:id/settings`) dan mengaktifkan centang **Performance**.

### 4. Muncul dialog "TestPilot Chrome Extension Required" saat klik Record atau Run di tab Script
**Penyebab**: Browser Chrome Anda belum memasang ekstensi pendamping **TestPilot Web Recorder**, atau ekstensi baru dipasang tetapi halaman belum melakukan pengecekan ulang.
**Solusi**: Unduh berkas ekstensi dari tombol di dalam dialog tersebut (`/downloads/testpilot-web-recorder.zip`), ekstrak foldernya, muat melalui `chrome://extensions/` dengan **Developer mode** aktif -> **Load unpacked**, lalu klik **Re-check Connection** pada dialog TestPilot.
