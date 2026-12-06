"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  IconActivity,
  IconAlertCircle,
  IconBook,
  IconChecklist,
  IconCode,
  IconDownload,
  IconFolderPlus,
  IconHelpCircle,
  IconSettings,
} from "@tabler/icons-react";
import { useAppData } from "@/components/app/AppDataProvider";
import { Button, Card, PageLoader } from "@/components/ui";
import { Breadcrumbs, PageHeader, StandardPageLayout } from "@/components/workflows";

type GuideTabId = "foundation" | "manual" | "automation" | "performance" | "troubleshooting";

interface StepAction {
  label: string;
  projectSubpath?: string;
  requiresPerformanceEnabled?: boolean;
  externalDownloadHref?: string;
  downloadFilename?: string;
}

interface GuideStep {
  number: string;
  title: string;
  badge?: {
    text: string;
    tone: "required" | "recommended";
  };
  summary: string;
  details: string[];
  qaNoteTitle: string;
  qaNote: string;
  actions?: StepAction[];
}

interface GuideSection {
  id: Exclude<GuideTabId, "troubleshooting">;
  shortLabel: string;
  title: string;
  goal: string;
  prerequisites: string;
  flowChain: string[];
  steps: GuideStep[];
}

const VALID_TABS = new Set<GuideTabId>([
  "foundation",
  "manual",
  "automation",
  "performance",
  "troubleshooting",
]);

const GUIDE_SECTIONS: Record<Exclude<GuideTabId, "troubleshooting">, GuideSection> = {
  foundation: {
    id: "foundation",
    shortLabel: "0. Pondasi Awal",
    title: "Tahap 0: Pondasi Project (Setup 1 Kali)",
    goal: "Menyiapkan satu wadah project dan daftar environment pengujian yang dipakai bersama oleh alur Manual, Automation Playwright, maupun Performance k6.",
    prerequisites: "Akun dengan peran Workspace Owner, Admin, atau Manager untuk membuat project dan mengubah pengaturan environment.",
    flowChain: [
      "Buat Project Baru",
      "Aktifkan Modul Opsional",
      "Atur Test Environments (Nama & URL)",
      "Pilih Alur Pengujian",
    ],
    steps: [
      {
        number: "01",
        title: "Buat Project Baru & Aktifkan Modul sesuai Kebutuhan",
        badge: { text: "Wajib di Awal", tone: "required" },
        summary:
          "Satu project di TestPilot dapat menampung skenario manual, script otomasi Playwright, dan uji beban k6 sekaligus tanpa perlu membuat project terpisah.",
        details: [
          "Buka halaman Projects lalu klik tombol Create project.",
          "Isi Name, Key (opsional, otomatis diturunkan dari nama bila kosong), dan Description.",
          "Pada bagian Optional Modules, centang Performance bila tim akan menjalankan load test Grafana k6, atau AI Eval bila menguji kualitas model AI.",
        ],
        qaNoteTitle: "Catatan Peran & Modul",
        qaNote:
          "Saat membuat project dari jendela modal, opsi Performance secara bawaan belum tercentang. Jika terlewat, Owner atau Manager tetap dapat mengaktifkannya kapan saja di Project settings tab General.",
      },
      {
        number: "02",
        title: "Konfigurasi Test Environments & Base URL",
        badge: { text: "Wajib Sebelum Test Run", tone: "required" },
        summary:
          "Daftarkan minimal satu lingkungan uji seperti SIT, Staging, atau UAT beserta alamat URL lengkap aplikasinya.",
        details: [
          "Buka Project settings lalu pilih tab Test Environments.",
          "Isi Environment name (contoh: Staging) dan Environment URL lengkap dengan protokol http:// atau https://.",
          "Tambahkan environment ke daftar lalu simpan pengaturan project.",
        ],
        qaNoteTitle: "Mengapa Wajib Disiapkan di Awal?",
        qaNote:
          "Pembuatan Test Run dari dalam Test Plan mewajibkan pemilihan Environment. Tanpa minimal satu environment aktif (nama dan URL terisi), tombol Create Test Run di Test Plan tidak dapat dijalankan.",
        actions: [
          { label: "Buka Test Environments", projectSubpath: "/settings?tab=testRuns" },
          { label: "Buka General Settings", projectSubpath: "/settings" },
        ],
      },
    ],
  },
  manual: {
    id: "manual",
    shortLabel: "1. Manage Test Scenario",
    title: "Alur 1: Manage Test Scenario (Manual QA & Governance)",
    goal: "Mengelola siklus pengujian fungsional terstruktur sesuai standar QA: mulai dari ketertelusuran kebutuhan, penyusunan kasus uji, perencanaan siklus rilis, hingga eksekusi manual dan pencatatan bug.",
    prerequisites: "Pondasi Project dan minimal satu Test Environment telah tersimpan di Project settings.",
    flowChain: [
      "Requirements (Disarankan)",
      "Test Suite",
      "Test Case",
      "Test Plan",
      "Test Run + Pilih Case",
      "Eksekusi Manual & Evidence",
    ],
    steps: [
      {
        number: "01",
        title: "Definisikan Requirements untuk Ketertelusuran",
        badge: { text: "Disarankan Standar QA", tone: "recommended" },
        summary:
          "Catat daftar kebutuhan fitur agar setiap Test Case memiliki acuan bisnis dan metrik Test Coverage di dashboard terhitung akurat.",
        details: [
          "Buka menu Requirements di kelompok Test management.",
          "Pilih tab Manual untuk menulis spesifikasi kebutuhan secara langsung, atau sinkronkan tiket dari integrasi Jira, Linear, maupun Notion.",
        ],
        qaNoteTitle: "Praktik Standar QA (Traceability)",
        qaNote:
          "Tim yang baru mencoba alur cepat boleh melewati langkah ini sementara waktu. Namun untuk rilis produksi, menautkan Requirement memastikan tidak ada kebutuhan bisnis yang terlewat tanpa skenario uji.",
        actions: [{ label: "Buka Menu Requirements", projectSubpath: "/requirements" }],
      },
      {
        number: "02",
        title: "Susun Test Suite Berdasarkan Modul Produk",
        badge: { text: "Langkah Inti", tone: "required" },
        summary:
          "Kelompokkan skenario pengujian ke dalam folder modul atau fitur agar repositori mudah difilter saat memilih cakupan regresi.",
        details: [
          "Buka menu Test cases.",
          "Pada panel Suites di sisi kiri halaman, klik tombol tambah suite (+).",
          "Beri nama sesuai modul (misalnya Autentikasi, Pembayaran, atau Manajemen User) dan tambahkan sub-suite bila diperlukan.",
        ],
        qaNoteTitle: "Lokasi Menu Suite",
        qaNote:
          "Pengelolaan Test Suite menyatu langsung di panel kiri halaman Test cases sehingga Anda dapat berpindah modul dan membuat kasus uji tanpa berganti layar.",
        actions: [{ label: "Buka Halaman Test Cases", projectSubpath: "/testcases" }],
      },
      {
        number: "03",
        title: "Tulis Test Case Lengkap dengan Langkah & Ekspektasi",
        badge: { text: "Langkah Inti", tone: "required" },
        summary:
          "Dokumentasikan skenario uji yang dapat diulang secara konsisten oleh anggota tim mana pun.",
        details: [
          "Pilih Suite tujuan di panel kiri halaman Test cases, lalu klik New Test Case.",
          "Tentukan kategori skenario (SMOKE, IT, UAT, REG, atau DT), tingkat prioritas (P0 sampai P3), dan Preconditions.",
          "Isi pasangan Action dan Expected Result pada tab Steps, serta tautkan ke Requirement pada tab Context bila tersedia.",
        ],
        qaNoteTitle: "Kualitas Langkah Uji",
        qaNote:
          "Penulisan Action dan Expected Result yang spesifik tidak hanya memperjelas eksekusi manual, tetapi juga menjadi sumber instruksi utama apabila kelak skenario diotomasi dengan 3-Agent AI.",
        actions: [{ label: "Buat & Kelola Test Case", projectSubpath: "/testcases" }],
      },
      {
        number: "04",
        title: "Buat Test Plan untuk Cakupan Rilis",
        badge: { text: "Langkah Inti", tone: "required" },
        summary:
          "Tetapkan batas waktu siklus uji, target versi rilis, serta dokumen rencana pengujian QA.",
        details: [
          "Buka menu Test plans lalu klik New test plan.",
          "Isi nama rencana uji (contoh: Regression Rilis v2.4), target rilis, tanggal mulai (Start Date), dan tenggat (Due Date).",
          "Klik kartu Test Plan yang baru dibuat untuk masuk ke ruang detail rencana tersebut.",
        ],
        qaNoteTitle: "Fungsi Test Plan vs Test Run",
        qaNote:
          "Test Plan memayungi satu target rilis dan dapat menampung beberapa putaran Test Run sekaligus (misalnya Run siklus 1 di SIT, Run perbaikan bug, dan Run final di Staging).",
        actions: [{ label: "Buat Test Plan", projectSubpath: "/plans?create=1" }],
      },
      {
        number: "05",
        title: "Buat Test Run dari Test Plan & Masukkan Test Case",
        badge: { text: "Langkah Inti", tone: "required" },
        summary:
          "Bentuk siklus eksekusi untuk Test Plan pada environment tertentu, lalu pilih daftar Test Case yang akan dijalankan.",
        details: [
          "Di dalam halaman detail Test Plan, klik Create test run, isi nama run, dan pilih Environment.",
          "Klik nama Test Run yang baru terbentuk untuk membuka halaman detail eksekusinya.",
          "Klik tombol Add test cases di halaman Test Run tersebut, pilih Suite atau centang skenario yang masuk cakupan uji, lalu simpan.",
        ],
        qaNoteTitle: "Penting Diperhatikan",
        qaNote:
          "Test Run yang baru dibuat dari Test Plan diawali dengan 0 kasus uji (status Planning) agar Anda bebas memilih subset skenario yang relevan untuk putaran tersebut.",
        actions: [
          { label: "Buka Daftar Test Plan", projectSubpath: "/plans" },
          { label: "Buka Daftar Runs", projectSubpath: "/cycles" },
        ],
      },
      {
        number: "06",
        title: "Jalankan Eksekusi Manual, Unggah Evidence & Catat Bug",
        badge: { text: "Langkah Inti & Bukti Audit", tone: "required" },
        summary:
          "Verifikasi tiap skenario pada aplikasi target, rekam status kelulusan, lampirkan bukti uji, dan catat temuan bila terjadi kegagalan.",
        details: [
          "Pada halaman detail Test Run, klik baris Test Case untuk membuka panel eksekusi.",
          "Tandai hasil pengujian dengan status Passed, Failed, Blocked, Skipped, atau Retest.",
          "Unggah tangkapan layar atau file log pada bagian Execution Evidence.",
          "Jika berstatus Failed, klik tombol Log Bug langsung dari panel eksekusi agar laporan bug otomatis terhubung ke Test Case dan Test Run tersebut.",
        ],
        qaNoteTitle: "Penutupan Siklus QA",
        qaNote:
          "Progres eksekusi dan rasio kelulusan otomatis memperbarui metrik di Project home, menu Insights, Document Checklist, hingga Release Readiness.",
        actions: [
          { label: "Buka Menu Runs", projectSubpath: "/cycles" },
          { label: "Buka Daftar Bugs", projectSubpath: "/bugs" },
        ],
      },
    ],
  },
  automation: {
    id: "automation",
    shortLabel: "2. Manage Automation Test",
    title: "Alur 2: Manage Automation Test (Playwright, Recorder & AI)",
    goal: "Merekam interaksi browser atau men-generate script Playwright TypeScript secara otomatis pada Test Case, menjalankannya, dan meninjau bukti eksekusi langsung di skenario terkait.",
    prerequisites: "Browser Google Chrome dengan ekstensi TestPilot Web Recorder terpasang, serta minimal satu Test Case dan Target URL aplikasi.",
    flowChain: [
      "Test Suite & Case",
      "Pasang Chrome Extension",
      "Tab Script: Record / AI Generate",
      "Run Script (Headless / Headed)",
      "Periksa Log & Evidence",
    ],
    steps: [
      {
        number: "01",
        title: "Siapkan Test Suite & Test Case Tujuan",
        badge: { text: "Terhubung dengan Alur 1", tone: "required" },
        summary:
          "Pilih Test Case yang sudah dibuat pada Alur 1 atau buat Test Case baru di dalam Test Suite yang sesuai.",
        details: [
          "Buka menu Test cases dan klik salah satu skenario yang ingin diotomasi untuk membuka panel detailnya.",
          "Pindah ke tab paling kanan bernama Script pada panel detail Test Case tersebut.",
        ],
        qaNoteTitle: "Satu Repositori Terpadu",
        qaNote:
          "Script otomasi melekat langsung pada entitas Test Case yang sama dengan pengujian manual, lengkap dengan penyimpanan riwayat versi (v1, v2, dan seterusnya).",
        actions: [{ label: "Buka Test Cases", projectSubpath: "/testcases" }],
      },
      {
        number: "02",
        title: "Pasang Ekstensi Chrome TestPilot Web Recorder",
        badge: { text: "Setup Browser 1 Kali", tone: "required" },
        summary:
          "Pasang ekstensi pendamping di Google Chrome agar halaman TestPilot dapat meluncurkan perekam multi-tab dan memicu eksekusi Playwright.",
        details: [
          "Unduh paket ekstensi menggunakan tombol Unduh Chrome Extension (.zip) di bawah lalu ekstrak foldernya di komputer Anda.",
          "Buka alamat chrome://extensions/ di Google Chrome dan aktifkan Developer mode di sudut kanan atas.",
          "Klik tombol Load unpacked dan arahkan ke folder hasil ekstraksi tadi.",
          "Kembali ke tab Script di TestPilot lalu klik Re-check Connection atau muat ulang halaman.",
        ],
        qaNoteTitle: "Syarat Koneksi Ekstensi",
        qaNote:
          "Tombol Record maupun Run pada tab Script memeriksa status ekstensi terlebih dahulu sebelum berjalan. Pemasangan cukup dilakukan satu kali pada profil browser Chrome Anda.",
        actions: [
          {
            label: "Unduh Chrome Extension (.zip)",
            externalDownloadHref: "/downloads/testpilot-web-recorder.zip",
            downloadFilename: "testpilot-web-recorder.zip",
          },
        ],
      },
      {
        number: "03",
        title: "Rekam Manual (Web Recorder) atau Generate Script Otomatis",
        badge: { text: "Langkah Inti", tone: "required" },
        summary:
          "Isi kolom Target URL pada tab Script, kemudian bentuk kode Playwright menggunakan perekam browser, generator agen AI, atau editor kode.",
        details: [
          "Masukkan alamat halaman awal pengujian pada kolom Target URL (contoh: URL Staging project Anda).",
          "Opsi A (Web Recorder): Klik Record, lakukan interaksi klik dan ketik di aplikasi target (mendukung perpindahan tab baru), lalu simpan hasil rekaman.",
          "Opsi B (3-Agent AI Generate): Klik AI Generate untuk menyusun dan memverifikasi selektor script secara otomatis berdasarkan langkah tertulis Test Case.",
          "Opsi C (Template / Manual): Gunakan template dasar Playwright di editor, sesuaikan assertion, lalu klik Save Script di bawah editor.",
        ],
        qaNoteTitle: "Pemeliharaan Script (Self-Healing)",
        qaNote:
          "Jika tampilan aplikasi berubah di rilis berikutnya, Anda dapat memakai fitur AI Heal dengan peninjauan manusia (Requires Review) sebelum mengesahkan versi script baru.",
        actions: [{ label: "Buka Repositori Script di Test Cases", projectSubpath: "/testcases" }],
      },
      {
        number: "04",
        title: "Jalankan Script Otomasi (Single Run atau Siklus Massal)",
        badge: { text: "Langkah Inti", tone: "required" },
        summary:
          "Uji jalannya script secara individual saat pengembangan, atau eksekusi seluruh kumpulan script sekaligus di dalam satu Test Run.",
        details: [
          "Untuk uji satuan di tab Script: pilih browser target (Chromium, Firefox, WebKit) dan mode jalan (Headless di worker belakang layar atau Headed di Chrome untuk debugging visual), lalu klik Run.",
          "Untuk eksekusi satu siklus rilis: buka Test Run di menu Runs yang berisi kasus uji ber-script, lalu klik tombol Run Scripts.",
        ],
        qaNoteTitle: "Pemilihan Mode Jalan",
        qaNote:
          "Gunakan mode Headed ketika Anda ingin mengamati jalannya interaksi langkah demi langkah di layar, dan mode Headless untuk verifikasi regresi cepat yang konsisten.",
        actions: [{ label: "Buka Menu Runs untuk Batch Script", projectSubpath: "/cycles" }],
      },
      {
        number: "05",
        title: "Periksa Hasil, Triage Kegagalan & Evidence Skenario",
        badge: { text: "Verifikasi Bukti Uji", tone: "required" },
        summary:
          "Evaluasi log keluaran, diagnosis baris error bila gagal, serta tinjau bukti rekaman otomatis tepat di bawah hasil eksekusi.",
        details: [
          "Lihat status akhir run (passed, failed, atau error) beserta keluaran stdout di bagian bawah tab Script.",
          "Bila terjadi kegagalan, periksa panel Failure Analysis (nomor baris, selektor, Expected vs Received) atau klik Zyra Failure Triage untuk membuat draf laporan bug.",
          "Tinjau panel Execution Evidence pada bagian bawah hasil run tersebut untuk memeriksa tangkapan layar otomatis dan artefak pembuktian skenario.",
        ],
        qaNoteTitle: "Sinkronisasi Riwayat Bukti",
        qaNote:
          "Setiap eksekusi script otomatis menautkan hasil dan lampiran buktinya ke catatan eksekusi Test Case, sehingga siap diaudit bersama pengujian manual.",
        actions: [{ label: "Periksa di Halaman Test Cases", projectSubpath: "/testcases" }],
      },
    ],
  },
  performance: {
    id: "performance",
    shortLabel: "3. Manage Performance Test",
    title: "Alur 3: Manage Performance Test (Grafana k6)",
    goal: "Menjalankan pengujian beban dan ketahanan API maupun alur bisnis web menggunakan template Grafana k6 serta memvalidasi kelulusan ambang batas SLA (p95 latency dan error rate).",
    prerequisites: "Modul opsional Performance telah aktif pada pengaturan project.",
    flowChain: [
      "Pastikan Modul Performance Aktif",
      "Buka Menu Performance",
      "Pilih Template Preset k6 & SLA",
      "Jalankan Load Test (Run)",
      "Evaluasi Grafik & Threshold",
    ],
    steps: [
      {
        number: "01",
        title: "Pastikan Modul Performance Aktif pada Project",
        badge: { text: "Prasyarat Menu", tone: "required" },
        summary:
          "Periksa kemunculan menu Performance pada kelompok Execution di navigasi samping kiri project.",
        details: [
          "Jika menu Performance belum muncul di navigasi kiri, buka Project settings tab General.",
          "Centang opsi Performance pada bagian Optional Modules lalu klik simpan.",
        ],
        qaNoteTitle: "Visibilitas Navigasi",
        qaNote:
          "Menu Performance sengaja dapat disembunyikan per project agar ruang kerja tim yang hanya menjalankan pengujian fungsional tetap ringkas.",
        actions: [{ label: "Cek Pengaturan Modul di Project Settings", projectSubpath: "/settings" }],
      },
      {
        number: "02",
        title: "Buat Konfigurasi Performance Test dengan Template k6",
        badge: { text: "Langkah Inti", tone: "required" },
        summary:
          "Susun skenario uji beban menggunakan formulir visual ber-preset k6, perekam alur web, atau template kode script k6 bawaan.",
        details: [
          "Buka menu Performance lalu klik New Performance Test (atau klik Record Web Flow untuk merekam panggilan API dari halaman web / impor file HAR).",
          "Gunakan Builder Mode untuk pengisian cepat tanpa coding: masukkan HTTP Method, Target URL, Header autentikasi, jumlah Virtual Users (VUs), dan durasi.",
          "Atau pilih Script Mode yang langsung menyediakan template standar Grafana k6 (lengkap dengan blok options.thresholds, http.get, dan check) yang siap dijalankan.",
          "Di halaman detail skenario, Anda juga dapat memakai tombol Load Profile Presets standar QA: Smoke (3 VUs, 15s), Ramp-Up Load, Spike Test, Stress Test, atau Constant RPS.",
        ],
        qaNoteTitle: "Standar Penetapan SLA Threshold",
        qaNote:
          "Selalu isi batas p95 Latency (misalnya 500 ms) dan Error Rate maksimal (misalnya 1%). Dalam standar performance QA, uji beban dinilai dari kepatuhan waktu respons terhadap SLA, bukan sekadar server tidak mati.",
        actions: [
          {
            label: "Buka Menu Performance",
            projectSubpath: "/performance",
            requiresPerformanceEnabled: true,
          },
        ],
      },
      {
        number: "03",
        title: "Jalankan Eksekusi Load Test (Run)",
        badge: { text: "Langkah Inti", tone: "required" },
        summary:
          "Kirim skenario ke worker Grafana k6 terisolasi dan pantau perubahan status eksekusi secara langsung.",
        details: [
          "Klik tombol Run pada baris skenario di tabel Performance atau dari dalam halaman detail skenario tersebut.",
          "Tunggu status bergerak otomatis dari queued menjadi running hingga selesai (passed atau failed).",
        ],
        qaNoteTitle: "Praktik Aman Uji Beban",
        qaNote:
          "Mulailah selalu dengan profil beban kecil (preset Smoke: 3 VUs selama 15 detik) pada environment Staging/SIT untuk memastikan endpoint dan kredensial valid sebelum menaikkan beban ke Ramp-Up atau Stress.",
        actions: [
          {
            label: "Jalankan dari Daftar Performance",
            projectSubpath: "/performance",
            requiresPerformanceEnabled: true,
          },
        ],
      },
      {
        number: "04",
        title: "Evaluasi Hasil, Grafik Time-Series & Ambang Batas SLA",
        badge: { text: "Analisis Hasil", tone: "required" },
        summary:
          "Buka halaman detail skenario performance untuk membaca ringkasan telemetri dan grafik pergerakan beban dari waktu ke waktu.",
        details: [
          "Periksa lencana status akhir: passed menandakan seluruh ambang batas SLA terpenuhi, sedangkan failed menandakan p95 latency atau error rate melampaui batas yang ditetapkan.",
          "Bandingkan angka p95 Latency, Average/Median/Max Latency, capaian RPS (Requests per Second), Total Requests, dan rasio Checks yang lulus.",
          "Amati grafik K6Charts untuk melihat korelasi kenaikan Virtual Users terhadap lonjakan latensi maupun error di tiap titik waktu.",
        ],
        qaNoteTitle: "Pelaporan Kesiapan Rilis",
        qaNote:
          "Ringkasan uji performa juga terintegrasi ke menu Insights pada tab Performance Report sebagai bahan evaluasi kelayakan rilis.",
        actions: [
          {
            label: "Lihat Laporan di Insights",
            projectSubpath: "/reports",
          },
        ],
      },
    ],
  },
};

const TROUBLESHOOTING_ITEMS: Array<{
  question: string;
  cause: string;
  solution: string;
  action?: StepAction;
}> = [
  {
    question: "Mengapa tombol Create Test Run di halaman Test Plan tidak aktif (disabled)?",
    cause:
      "Project belum memiliki entri Test Environment yang lengkap (nama dan URL wajib terisi) di pengaturan project.",
    solution:
      "Buka Project settings pada tab Test Environments, tambahkan minimal satu environment seperti Staging beserta URL aplikasinya, simpan perubahan, lalu kembali ke Test Plan.",
    action: { label: "Atur Test Environments", projectSubpath: "/settings?tab=testRuns" },
  },
  {
    question: "Mengapa Test Run yang baru dibuat dari Test Plan menampilkan 0 kasus uji?",
    cause:
      "Pembuatan Test Run dari Test Plan menyiapkan wadah siklus pada environment terpilih tanpa menyalin seluruh repositori secara paksa, sehingga Anda bisa memilih subset skenario yang relevan.",
    solution:
      "Klik nama Test Run tersebut untuk masuk ke halaman detailnya, lalu klik tombol Add test cases untuk memilih Suite atau kasus uji yang ingin dijalankan.",
    action: { label: "Buka Daftar Runs", projectSubpath: "/cycles" },
  },
  {
    question: "Mengapa menu Performance tidak terlihat di navigasi kiri project?",
    cause:
      "Kotak centang modul opsional Performance belum diaktifkan ketika project pertama kali dibuat.",
    solution:
      "Minta Owner atau Manager project membuka Project settings tab General, mencentang modul Performance, lalu menyimpan pengaturan.",
    action: { label: "Buka Project Settings", projectSubpath: "/settings" },
  },
  {
    question: "Mengapa muncul jendela TestPilot Chrome Extension Required saat klik Record atau Run di tab Script?",
    cause:
      "Ekstensi pendamping TestPilot Web Recorder belum dipasang di Chrome, masih nonaktif di chrome://extensions, atau tab belum melakukan pengecekan ulang.",
    solution:
      "Unduh paket ZIP ekstensi, ekstrak foldernya, aktifkan Developer mode di chrome://extensions, klik Load unpacked ke folder tersebut, lalu tekan tombol Re-check Connection.",
    action: {
      label: "Unduh Chrome Extension (.zip)",
      externalDownloadHref: "/downloads/testpilot-web-recorder.zip",
      downloadFilename: "testpilot-web-recorder.zip",
    },
  },
];

const TAB_ORDER: Array<{ id: GuideTabId; label: string }> = [
  { id: "foundation", label: "0. Pondasi Awal" },
  { id: "manual", label: "1. Manage Test Scenario" },
  { id: "automation", label: "2. Manage Automation Test" },
  { id: "performance", label: "3. Manage Performance Test" },
  { id: "troubleshooting", label: "Kendala Umum" },
];

function GuidePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentUser, workspace, projects } = useAppData();

  const tabParam = searchParams.get("tab");
  const initialTab: GuideTabId =
    tabParam && VALID_TABS.has(tabParam as GuideTabId) ? (tabParam as GuideTabId) : "foundation";

  const [activeTab, setActiveTab] = useState<GuideTabId>(initialTab);
  const projectParam = searchParams.get("projectId") ?? "";
  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => {
    if (projectParam && projects.some((p) => p.id === projectParam)) return projectParam;
    return projects[0]?.id ?? "";
  });

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!currentUser) {
      router.replace("/login");
    }
  }, [currentUser, router]);

  // Keep tab synced when arriving via a new ?tab= query link.
  useEffect(() => {
    if (!tabParam || !VALID_TABS.has(tabParam as GuideTabId)) return;
    const next = tabParam as GuideTabId;
    queueMicrotask(() => {
      setActiveTab(next);
    });
  }, [tabParam]);

  // Ensure selectedProjectId always points to an accessible project when projects finish loading or query changes.
  const effectiveProjectId = useMemo(() => {
    if (selectedProjectId && projects.some((p) => p.id === selectedProjectId)) {
      return selectedProjectId;
    }
    if (projectParam && projects.some((p) => p.id === projectParam)) {
      return projectParam;
    }
    return projects[0]?.id ?? "";
  }, [selectedProjectId, projectParam, projects]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === effectiveProjectId) ?? null,
    [projects, effectiveProjectId],
  );

  if (!currentUser) {
    return <PageLoader variant="screen" label="Memuat panduan..." />;
  }

  const workspaceRole = (workspace?.role ?? "").trim().toLowerCase();
  const canCreateProject =
    workspaceRole === "owner" || workspaceRole === "admin" || workspaceRole === "manager";
  const performanceEnabledOnSelected = activeProject ? activeProject.enablePerformance !== false : false;

  function handleSelectTab(nextTab: GuideTabId) {
    setActiveTab(nextTab);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", nextTab);
    if (effectiveProjectId) {
      params.set("projectId", effectiveProjectId);
    }
    router.replace(`/guide?${params.toString()}`, { scroll: false });
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") {
      nextIndex = (index + 1) % TAB_ORDER.length;
    } else if (e.key === "ArrowLeft") {
      nextIndex = (index - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = TAB_ORDER.length - 1;
    }
    if (nextIndex !== null) {
      e.preventDefault();
      const target = TAB_ORDER[nextIndex];
      handleSelectTab(target.id);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  function resolveActionTarget(action: StepAction): string | null {
    if (!activeProject) return null;
    if (action.requiresPerformanceEnabled && !performanceEnabledOnSelected) {
      return `/projects/${activeProject.id}/settings`;
    }
    return `/projects/${activeProject.id}${action.projectSubpath ?? "/dashboard"}`;
  }

  const activeSection = activeTab !== "troubleshooting" ? GUIDE_SECTIONS[activeTab] : null;

  return (
    <StandardPageLayout
      header={
        <PageHeader
          title="Panduan Penggunaan & Alur Kerja QA"
          subtitle="Urutan persiapan project, pengelolaan skenario manual, otomasi Playwright, dan uji performa Grafana k6 sesuai standar QA."
          breadcrumb={
            <Breadcrumbs
              items={
                activeProject && projectParam === activeProject.id
                  ? [
                      { label: "Projects", href: "/projects" },
                      { label: activeProject.name, href: `/projects/${activeProject.id}/dashboard` },
                      { label: "User Manual" },
                    ]
                  : [
                      { label: workspace?.name || "Workspace", href: "/dashboard" },
                      { label: "User Manual" },
                    ]
              }
            />
          }
          actions={
            activeProject ? (
              <Button
                variant="secondary"
                className="min-h-[44px] sm:min-h-9"
                onClick={() => router.push(`/projects/${activeProject.id}/dashboard`)}
              >
                Kembali ke {activeProject.key}
              </Button>
            ) : undefined
          }
        />
      }
    >
      {/* Contextual Project Selector / Empty Workspace State */}
      {projects.length === 0 ? (
        <Card className="p-4 sm:p-5" data-testid="guide-empty-projects">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                <IconFolderPlus size={18} stroke={1.75} className="shrink-0 text-[var(--ink-600)]" />
                <span>Belum ada project di workspace ini</span>
              </div>
              <p className="text-[13px] leading-relaxed text-[var(--ink-600)]">
                {canCreateProject
                  ? "Buat project pertama Anda terlebih dahulu agar seluruh tombol pintasan menu pada panduan ini aktif dan terhubung langsung ke project tersebut."
                  : "Anda belum memiliki akses ke project mana pun. Minta Owner atau Manager workspace menambahkan akun Anda ke dalam project."}
              </p>
            </div>
            {canCreateProject && (
              <Button
                className="min-h-[44px] shrink-0"
                onClick={() => router.push("/projects?create=1")}
              >
                Buat Project Pertama
              </Button>
            )}
          </div>
        </Card>
      ) : (
        <Card className="p-4" data-testid="guide-project-context">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="space-y-0.5">
              <label
                htmlFor="guide-project-select"
                className="block text-[13px] font-semibold text-[var(--foreground)]"
              >
                Target Project untuk Pintasan Menu
              </label>
              <p className="text-[12.5px] text-[var(--muted)]">
                Setiap tombol aksi di bawah akan langsung membuka menu pada project yang dipilih.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                id="guide-project-select"
                value={effectiveProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="min-h-[44px] min-w-[220px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[13px] font-medium text-[var(--foreground)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.key})
                  </option>
                ))}
              </select>
              {activeProject && (
                <span
                  className={`inline-flex min-h-[32px] items-center rounded-[6px] border px-2.5 py-1 text-[12px] font-medium ${
                    performanceEnabledOnSelected
                      ? "border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-foreground)]"
                      : "border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-foreground)]"
                  }`}
                >
                  {performanceEnabledOnSelected
                    ? "Modul Performance: Aktif"
                    : "Modul Performance: Nonaktif"}
                </span>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Track Overview Quick Cards (3-state responsive grid: 1 col phone -> 2 col tablet -> 4 col desktop) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => handleSelectTab("foundation")}
          className={`flex min-h-[44px] flex-col items-start rounded-[8px] border p-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
            activeTab === "foundation"
              ? "border-[var(--brand-primary)] bg-[var(--surface)] shadow-[var(--shadow-card)]"
              : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]"
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase text-[var(--muted)]">
              Tahap 0 (1x)
            </span>
            <IconSettings size={16} stroke={1.75} className="text-[var(--ink-600)]" />
          </div>
          <span className="mt-1.5 text-[14px] font-semibold text-[var(--foreground)]">
            Pondasi Project & Environment
          </span>
          <span className="mt-1 text-[12.5px] leading-snug text-[var(--muted)]">
            Buat project, pilih modul opsional, dan daftarkan URL Test Environment.
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTab("manual")}
          className={`flex min-h-[44px] flex-col items-start rounded-[8px] border p-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
            activeTab === "manual"
              ? "border-[var(--brand-primary)] bg-[var(--surface)] shadow-[var(--shadow-card)]"
              : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]"
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase text-[var(--muted)]">
              Alur 1
            </span>
            <IconChecklist size={16} stroke={1.75} className="text-[var(--ink-600)]" />
          </div>
          <span className="mt-1.5 text-[14px] font-semibold text-[var(--foreground)]">
            Manage Test Scenario
          </span>
          <span className="mt-1 text-[12.5px] leading-snug text-[var(--muted)]">
            Requirements, Suite, Test Case, Test Plan, Run, eksekusi manual, dan bug.
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTab("automation")}
          className={`flex min-h-[44px] flex-col items-start rounded-[8px] border p-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
            activeTab === "automation"
              ? "border-[var(--brand-primary)] bg-[var(--surface)] shadow-[var(--shadow-card)]"
              : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]"
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase text-[var(--muted)]">
              Alur 2
            </span>
            <IconCode size={16} stroke={1.75} className="text-[var(--ink-600)]" />
          </div>
          <span className="mt-1.5 text-[14px] font-semibold text-[var(--foreground)]">
            Manage Automation Test
          </span>
          <span className="mt-1 text-[12.5px] leading-snug text-[var(--muted)]">
            Chrome Web Recorder, 3-Agent AI Playwright, eksekusi script, dan evidence.
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTab("performance")}
          className={`flex min-h-[44px] flex-col items-start rounded-[8px] border p-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
            activeTab === "performance"
              ? "border-[var(--brand-primary)] bg-[var(--surface)] shadow-[var(--shadow-card)]"
              : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]"
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase text-[var(--muted)]">
              Alur 3
            </span>
            <IconActivity size={16} stroke={1.75} className="text-[var(--ink-600)]" />
          </div>
          <span className="mt-1.5 text-[14px] font-semibold text-[var(--foreground)]">
            Manage Performance Test
          </span>
          <span className="mt-1 text-[12.5px] leading-snug text-[var(--muted)]">
            Template preset beban Grafana k6, batas SLA p95 & error rate, serta grafik.
          </span>
        </button>
      </div>

      {/* Accessible Tab Bar */}
      <div
        role="tablist"
        aria-label="Bagian panduan penggunaan"
        className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3"
      >
        {TAB_ORDER.map((tab, idx) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              id={`guide-tab-${tab.id}`}
              aria-selected={isSelected}
              aria-controls={`guide-panel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => handleSelectTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border px-3.5 py-2 text-[13px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                isSelected
                  ? "border-[var(--brand-primary)] bg-[var(--cta-primary)] text-white dark:text-[#09090b]"
                  : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-secondary)]"
              }`}
            >
              {tab.id === "troubleshooting" && <IconHelpCircle size={15} stroke={1.75} />}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Section Panel */}
      {activeSection ? (
        <div
          role="tabpanel"
          id={`guide-panel-${activeSection.id}`}
          aria-labelledby={`guide-tab-${activeSection.id}`}
          className="space-y-5"
        >
          {/* Section Summary & Flow Chain */}
          <Card className="p-4 sm:p-6">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.4fr_1fr]">
              <div className="space-y-2">
                <h2 className="text-[18px] font-semibold tracking-tight text-[var(--foreground)]">
                  {activeSection.title}
                </h2>
                <p className="text-[13.5px] leading-relaxed text-[var(--ink-600)]">
                  {activeSection.goal}
                </p>
              </div>
              <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-secondary)] p-3.5">
                <div className="text-[12px] font-semibold text-[var(--foreground)]">
                  Prasyarat Alur Ini
                </div>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-600)]">
                  {activeSection.prerequisites}
                </p>
              </div>
            </div>

            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <div className="mb-2.5 text-[12px] font-semibold text-[var(--foreground)]">
                Urutan Tahapan End-to-End
              </div>
              <ol className="flex flex-wrap items-center gap-2" aria-label="Ringkasan urutan langkah">
                {activeSection.flowChain.map((item, idx) => (
                  <li key={item} className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--foreground)]">
                      <span className="font-mono text-[11px] font-semibold text-[var(--muted)]">
                        {idx + 1}.
                      </span>
                      <span>{item}</span>
                    </span>
                    {idx < activeSection.flowChain.length - 1 && (
                      <span aria-hidden="true" className="font-mono text-[12px] text-[var(--muted)]">
                        /
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </Card>

          {/* Step-by-Step Timeline Cards */}
          <div className="space-y-4">
            {activeSection.steps.map((step) => (
              <Card key={step.number} className="p-4 sm:p-6">
                <div className="flex flex-col gap-4 md:flex-row md:items-start">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-secondary)] font-mono text-[13px] font-semibold text-[var(--foreground)]">
                    {step.number}
                  </div>
                  <div className="min-w-0 flex-1 space-y-3.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-[15.5px] font-semibold text-[var(--foreground)]">
                        {step.title}
                      </h3>
                      {step.badge && (
                        <span
                          className={`inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[11.5px] font-medium ${
                            step.badge.tone === "required"
                              ? "border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-foreground)]"
                              : "border-[var(--info-border)] bg-[var(--info-soft)] text-[var(--info-foreground)]"
                          }`}
                        >
                          {step.badge.text}
                        </span>
                      )}
                    </div>

                    <p className="text-[13.5px] leading-relaxed text-[var(--ink-600)]">
                      {step.summary}
                    </p>

                    <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-[var(--foreground)]">
                      {step.details.map((detail) => (
                        <li key={detail} className="pl-1">
                          {detail}
                        </li>
                      ))}
                    </ol>

                    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-secondary)] p-3.5">
                      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--foreground)]">
                        <IconBook size={14} stroke={1.75} className="shrink-0 text-[var(--ink-600)]" />
                        <span>{step.qaNoteTitle}</span>
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-600)]">
                        {step.qaNote}
                      </p>
                    </div>

                    {step.actions && step.actions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        {step.actions.map((action) => {
                          if (action.externalDownloadHref) {
                            return (
                              <a
                                key={action.label}
                                href={action.externalDownloadHref}
                                download={action.downloadFilename}
                                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-transparent bg-[var(--cta-primary)] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[var(--cta-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] dark:text-[#09090b]"
                              >
                                <IconDownload size={15} stroke={1.75} />
                                <span>{action.label}</span>
                              </a>
                            );
                          }

                          const targetHref = resolveActionTarget(action);
                          if (!targetHref) return null;

                          const needsEnableRedirect =
                            Boolean(action.requiresPerformanceEnabled) && !performanceEnabledOnSelected;

                          return (
                            <Button
                              key={action.label}
                              variant="secondary"
                              className="min-h-[44px]"
                              onClick={() => router.push(targetHref)}
                            >
                              {needsEnableRedirect
                                ? "Aktifkan Performance di Project Settings"
                                : `${action.label} (${activeProject?.key})`}
                            </Button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>

          {/* Next Track Navigation Footer */}
          <Card className="p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[13px] text-[var(--ink-600)]">
                {activeSection.id === "foundation"
                  ? "Pondasi selesai disiapkan? Lanjutkan ke salah satu dari tiga alur pengujian utama."
                  : "Mengalami tombol terkunci atau kendala teknis saat mengikuti langkah di atas?"}
              </p>
              <div className="flex flex-wrap gap-2">
                {activeSection.id === "foundation" ? (
                  <>
                    <Button
                      variant="primary"
                      className="min-h-[44px]"
                      onClick={() => handleSelectTab("manual")}
                    >
                      Lanjut ke 1. Manage Test Scenario
                    </Button>
                    <Button
                      variant="secondary"
                      className="min-h-[44px]"
                      onClick={() => handleSelectTab("automation")}
                    >
                      2. Automation
                    </Button>
                    <Button
                      variant="secondary"
                      className="min-h-[44px]"
                      onClick={() => handleSelectTab("performance")}
                    >
                      3. Performance
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="secondary"
                    className="min-h-[44px]"
                    onClick={() => handleSelectTab("troubleshooting")}
                  >
                    Lihat Solusi Kendala Umum
                  </Button>
                )}
              </div>
            </div>
          </Card>
        </div>
      ) : (
        <div
          role="tabpanel"
          id="guide-panel-troubleshooting"
          aria-labelledby="guide-tab-troubleshooting"
          className="space-y-4"
        >
          <Card className="p-4 sm:p-6">
            <h2 className="text-[18px] font-semibold tracking-tight text-[var(--foreground)]">
              Kendala Teknis Umum & Solusi Cepat
            </h2>
            <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ink-600)]">
              Daftar pemeriksaan langsung untuk kondisi yang paling sering ditemui pengguna baru saat menyiapkan Test Plan, Playwright Recorder, maupun modul Grafana k6.
            </p>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {TROUBLESHOOTING_ITEMS.map((item) => {
              const targetHref = item.action ? resolveActionTarget(item.action) : null;
              return (
                <Card key={item.question} className="flex flex-col justify-between p-4 sm:p-5">
                  <div className="space-y-3">
                    <div className="flex items-start gap-2.5">
                      <IconAlertCircle
                        size={18}
                        stroke={1.75}
                        className="mt-0.5 shrink-0 text-[var(--warning-foreground)]"
                      />
                      <h3 className="text-[14.5px] font-semibold leading-snug text-[var(--foreground)]">
                        {item.question}
                      </h3>
                    </div>
                    <div className="space-y-2 text-[13px] leading-relaxed">
                      <p className="text-[var(--ink-600)]">
                        <strong className="font-semibold text-[var(--foreground)]">Penyebab: </strong>
                        {item.cause}
                      </p>
                      <p className="text-[var(--ink-600)]">
                        <strong className="font-semibold text-[var(--foreground)]">Solusi: </strong>
                        {item.solution}
                      </p>
                    </div>
                  </div>

                  {item.action && (
                    <div className="mt-4 border-t border-[var(--border)] pt-3.5">
                      {item.action.externalDownloadHref ? (
                        <a
                          href={item.action.externalDownloadHref}
                          download={item.action.downloadFilename}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-[13px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-secondary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                        >
                          <IconDownload size={15} stroke={1.75} />
                          <span>{item.action.label}</span>
                        </a>
                      ) : targetHref ? (
                        <Button
                          variant="secondary"
                          className="min-h-[44px]"
                          onClick={() => router.push(targetHref)}
                        >
                          {item.action.label} ({activeProject?.key})
                        </Button>
                      ) : null}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </StandardPageLayout>
  );
}

export default function GuidePage() {
  return (
    <Suspense fallback={<PageLoader variant="screen" label="Memuat panduan..." />}>
      <GuidePageContent />
    </Suspense>
  );
}
