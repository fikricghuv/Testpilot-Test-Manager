export interface ProductGuideSection {
  id: string;
  title: string;
  keywords: RegExp;
  body: string;
}

const GUIDE_SECTIONS: ProductGuideSection[] = [
  {
    id: "overview",
    title: "Navigasi & Struktur Ruang QA",
    keywords: /\b(sidebar|menu|navigasi|navigation|overview|dashboard|project home|weekly report|activity|roles?|peran|hak akses|permission|owner|manager|qa engineer|admin|opt[- ]?in|default|hilang|tidak muncul|missing)\b/i,
    body: [
      "- Sidebar Luar (Workspace): Dashboard, Projects, Weekly Report, Activity, (khusus Platform Admin: AI Evaluation), dan Workspace settings.",
      "- Sidebar Dalam (Project):",
      "  * Overview: Project home (ringkasan & stage workflow), Activity stream.",
      "  * Test management: QA Assessment, Requirements, Test cases, Test plans.",
      "  * Execution: Runs (Test Runs), Bugs, Doc Checklist, Release Readiness, Insights (Reports). Modul lanjutan opt-in (default OFF di project baru, diaktifkan di Project settings): Performance, Data Validation, AI Eval.",
      "  * Assets: Agents (Tasks, Agent list, Asisten QA settings), Knowledge base.",
      "  * Footer: Project settings (General, QA Governance, Test Runs/Environments, Custom Fields/Tags, API Tokens, Integrations).",
      "- Peran & Hak Akses: Owner/Manager dapat mengelola project settings, mengaktifkan modul opt-in, mengatur environments, dan mengubah Asisten QA Memory. QA Engineer fokus membuat/menjalankan test case, test run, melapor bug, dan memakai Knowledge Base / Asisten QA.",
    ].join("\n"),
  },
  {
    id: "concepts",
    title: "Perbedaan Konsep Inti",
    keywords: /\b(beda|bedanya|perbedaan|difference|vs|versus|compare|suite|plan|run|cycle|requirement|testcase|test case|bug)\b/i,
    body: [
      "- Requirements: kebutuhan/spesifikasi fitur yang diuji (bisa manual REQ-MANUAL-* atau hasil sinkronisasi Jira/Linear/Notion).",
      "- Test Suite: folder/pengelompokan test case di repositori (berdasarkan modul/fitur).",
      "- Test Case: skenario pengujian yang bisa dipakai ulang (title, precondition, steps, expected result, priority, tags, custom fields).",
      "- Test Plan: rencana pengujian untuk suatu rilis/sprint yang mengelompokkan beberapa Test Run.",
      "- Test Run (route /cycles): satu sesi eksekusi aktual pada environment/build tertentu. Di sinilah QA menandai hasil Passed/Failed/Blocked/Retest/Skipped.",
      "- Bugs: laporan defect/temuan error yang bisa dihubungkan langsung ke test case atau hasil eksekusi yang gagal.",
      "- Reports / Insights (route /reports): dashboard metrik, traceability matrix, execution report, trends, dan export CSV/Excel.",
    ].join("\n"),
  },
  {
    id: "workflow",
    title: "Alur Kerja Step-by-Step",
    keywords: /\b(alur|workflow|langkah|step|tahap|mulai|start|getting started|setup|onboarding|baru|first time|manual|automation|playwright|urutan|flow)\b/i,
    body: [
      "- Tahap 0 (Setup 1x — Owner/Manager): Buat Project -> Aktifkan modul opsional jika perlu (Performance / Data Validation / AI Eval di Project settings) -> Atur Test Environments (Nama & URL target) -> Hubungkan integrasi (Jira/Linear/Notion/Telegram) jika dipakai.",
      "- Alur Manual QA: Siapkan Requirements/Knowledge Base -> Buat Test Suite & Test Case (bisa dibantu Asisten QA atau import) -> Buat Test Plan (opsional) -> Buat Test Run & pilih environment -> Eksekusi tiap test case -> Jika Failed, buat Bug dan hubungkan ke eksekusi -> Pantau hasil di Insights / Release Readiness.",
      "- Alur Automation (Playwright): Pastikan Test Case & URL environment siap -> Buka tab script pada Test Case atau menu Agents -> Minta Asisten QA generate/heal script Playwright -> Jalankan script dan periksa hasil/trace.",
      "- Alur Performance (k6): Aktifkan modul Performance di Project settings -> Buat skenario (Target URL, Method, VUs, Duration, Load Profile, Threshold) -> Jalankan tes -> Tandai run sukses sebagai Baseline -> Bandingkan run berikutnya terhadap Baseline.",
      "- Catatan: Fitur Scheduled Test Runs (penjadwalan otomatis Test Run) belum diimplementasikan di backend; gunakan pembuatan Test Run manual.",
    ].join("\n"),
  },
  {
    id: "settings",
    title: "Field Project Settings & Workspace Settings",
    keywords: /\b(settings?|pengaturan|prefix|project key|environment|env|url|governance|pod|scope|lead qa|custom field|custom tag|tag|api token|integrasi|integration|jira|linear|notion|telegram|ai provider)\b/i,
    body: [
      "- Project Key: kode singkat unik project (dipakai pada URL dan referensi).",
      "- Testcase ID Prefix: awalan otomatis ID test case (mis. TC -> TC-1, TC-2).",
      "- Test Run Environments: daftar nama environment (mis. Dev, Staging, Prod) dan URL target yang dipakai saat menjalankan Test Run dan Automation.",
      "- Optional Modules (enablePerformance, enableAiEval, enableDataValidation): sakelar opt-in untuk menampilkan/menyembunyikan menu lanjutan agar sidebar tetap ringkas.",
      "- QA Governance: pengaturan default POD, Scope (New Project / CR-TRD / Adhoc-Hotfix / External App), Lead QA, PO, email & URL tim security untuk dokumen QA Assessment.",
      "- Custom Fields & Custom Tags: kolom/label tambahan khusus project untuk memfilter dan mengklasifikasi test case.",
      "- API Tokens: token akses untuk integrasi CI/CD, SDK, atau Playwright reporter.",
    ].join("\n"),
  },
  {
    id: "testcases-runs-bugs",
    title: "Field Test Cases, Test Runs & Bugs",
    keywords: /\b(testcase|test case|priority|prioritas|severity|status|precondition|prasyarat|expected|actual|steps?|reproduce|assignee|blocked|retest|skipped|passed|failed|untested|flaky|bug|defect|build|version)\b/i,
    body: [
      "- Test Case — Priority: tingkat urgensi/kepentingan pengujian (Critical/High/Medium/Low). Status: kondisi kesiapan test case (mis. Draft/Active/Deprecated).",
      "- Test Case — Preconditions: syarat awal sebelum langkah uji dijalankan (mis. user sudah login).",
      "- Test Case — Steps & Expected Result: langkah pengujian berurutan dan hasil yang seharusnya terjadi.",
      "- Test Run — Execution Status: Passed (sesuai expected), Failed (tidak sesuai -> buat bug), Blocked (tidak bisa diuji karena kendala/blocker), Retest (perlu diuji ulang setelah perbaikan), Skipped (sengaja dilewati), Untested (belum dikerjakan).",
      "- Bug — Severity vs Priority: Severity adalah tingkat dampak teknis/kerusakan pada sistem (mis. Crash/Blocker vs Minor/Cosmetic); Priority adalah urutan urgensi perbaikan oleh tim dev.",
      "- Bug — Steps to Reproduce: langkah singkat agar developer bisa memunculkan ulang error yang sama.",
    ].join("\n"),
  },
  {
    id: "performance",
    title: "Field Performance Testing (Grafana k6)",
    keywords: /\b(performance|perf|k6|vus?|virtual user|duration|durasi|load profile|ramp|spike|stress|soak|rps|target rps|p95|threshold|error rate|abort on fail|baseline|endpoint|headers?|latency)\b/i,
    body: [
      "- Target URL & Method: alamat endpoint API/halaman dan HTTP method (GET/POST/PUT/DELETE) yang diuji beban.",
      "- VUs (Virtual Users): jumlah pengguna virtual yang mengakses endpoint secara bersamaan.",
      "- Duration (durationSec): lama waktu pengujian beban berjalan (dalam detik).",
      "- Load Profile: pola beban traffic (mis. constant/steady, ramp-up, spike, stress, atau soak).",
      "- Target RPS: target jumlah Request Per Second yang ingin dicapai pada mode arrival-rate.",
      "- p95 Threshold (ms): batas maksimum waktu respons untuk 95% request tercepat (dalam milidetik). Jika melebihi batas, run ditandai gagal/melewati SLA.",
      "- Error Rate Threshold (%): persentase maksimum request gagal/error yang masih ditoleransi.",
      "- Abort on Fail: jika aktif, tes otomatis berhenti lebih awal begitu threshold terlanggar.",
      "- Baseline: menandai satu run yang lolos/stabil sebagai acuan pembanding untuk mendeteksi regresi performa di run berikutnya.",
    ].join("\n"),
  },
  {
    id: "data-validation-ai-eval",
    title: "Data Validation & AI Evaluation",
    keywords: /\b(data validation|validasi data|diff|mismatch|source|target|triage|ai eval|evaluation|dataset|human review|prompt|model|score|metric|ground truth)\b/i,
    body: [
      "- Data Validation (opt-in): membandingkan data antar sumber/target (suite -> run -> diff). Status mismatch ditinjau (triage) dan bisa langsung dibuatkan Bug jika ditemukan selisih data.",
      "- AI Eval (opt-in): mengevaluasi kualitas fitur AI/LLM memakai Target (fitur/prompt yang diuji), Dataset (kumpulan input & referensi), Eval Run (eksekusi uji otomatis), dan Human Review (penilaian manual untuk validasi hasil/skor).",
    ].join("\n"),
  },
  {
    id: "governance-release",
    title: "QA Assessment, Document Checklist & Release Readiness",
    keywords: /\b(qa assessment|assessment|handover|risk|risiko|doc checklist|document checklist|checklist|release readiness|readiness|go\/?no[- ]?go|signature|tanda tangan|sign[- ]?off|approval)\b/i,
    body: [
      "- QA Assessment: formulir penilaian risiko & dokumen serah terima QA (handover) termasuk scope, area terdampak, dan alur tanda tangan (signature workflow).",
      "- Doc Checklist: daftar kelengkapan dokumen wajib sebelum rilis (mis. FSD, test scenario, bukti UAT, security review).",
      "- Release Readiness: ringkasan kesiapan rilis (go/no-go) yang menggabungkan progres eksekusi test run, bug terbuka, checklist dokumen, dan QA Assessment.",
    ].join("\n"),
  },
  {
    id: "kb-agents",
    title: "Knowledge Base, Agents & Asisten QA",
    keywords: /\b(knowledge base|kb|folder|document|dokumen|ai memory|memori|trash|sampah|restore|version|versi|agents?|task board|tasks?|asisten qa|capabilities|capability|copilot|quick notes|guide|panduan|manual)\b/i,
    body: [
      "- Knowledge Base: penyimpanan dokumen proyek (folder, dokumen rich-text, lampiran, riwayat versi, dan trash/restore). Dokumen di sini menjadi konteks referensi Asisten QA.",
      "- Asisten QA Memory: catatan memori khusus project yang dipakai Asisten QA sebagai konteks lintas percakapan. Hanya Owner/Manager yang bisa mengedit/menghapus entri memori.",
      "- Agents -> Tasks: papan tugas asinkron untuk pembuatan test case/pekerjaan otomatis oleh AI.",
      "- Agents -> Asisten QA settings: pengaturan rentang jumlah generasi test case (1-10, 10-30, 30-50, all) serta sakelar Capabilities (menyalakan/mematikan akses Asisten QA ke tiap modul).",
      "- Quick Notes & User Manual: tersedia di TopBar (ikon catatan & ikon buku /guide). Pencarian cepat project bisa memakai Ctrl+K / Cmd+K.",
    ].join("\n"),
  },
];

/**
 * Returns true when the user is asking how to use Ruang QA itself —
 * e.g. what a menu, workflow, role, or form field is for.
 */
export function wantsRuangQaProductGuide(message: string): boolean {
  const text = String(message || "").trim();
  if (!text || text.length < 4) return false;
  return /\b(cara\s+(pakai|penggunaan|menggunakan|kerja|setup|buat|membuat|aktif|mengaktifkan|mulai|jalan|menjalankan|pakainya)|bagaimana\s+cara|gimana\s+(cara|pakai)|fungsi(\s+dari)?(\s+menu|\s+fitur|\s+field|\s+kolom|\s+tombol)?|kegunaan|untuk\s+apa|buat\s+apa|artinya|arti\s+(field|kolom|status|istilah|menu|parameter)|apa\s+itu|apa\s+maksud|maksudnya|penjelasan|jelaskan\s+(menu|fitur|field|kolom|alur|cara|perbedaan|beda)|beda(nya)?\s+.+\s+(dan|dengan|vs|sama)|perbedaan\s+.+\s+(dan|dengan|vs)|alur\s+(kerja|pengujian|qa|manual|automation|performance)|langkah(-|\s+)langkah|tahap(an)?|panduan|tutorial|manual\s+book|user\s+guide|how\s+(to|do\s+i|does)|what\s+is\s+(the\s+)?(purpose|meaning|difference|field|menu|button|feature)|what\s+does\s+.+\s+mean|explain\s+(the\s+)?(menu|field|feature|workflow|difference|setting|threshold|profile)|guide\s+(me|for|to)|where\s+(can\s+i|do\s+i|is\s+the)\s+(enable|turn\s+on|find|set\s+up|configure)|tidak\s+muncul|menu\s+.+\s+hilang|kenapa\s+(menu|tombol|fitur).+(disabled|mati|hilang|tidak\s+ada|tidak\s+bisa)|field\s+\w+|kolom\s+\w+|load\s*profile|p95\s*threshold|error\s*rate\s*threshold|abort\s*on\s*fail|target\s*rps|testcase\s*id\s*prefix|qa\s*governance)\b/i.test(text);
}

/**
 * Builds a concise, accurate Ruang QA product guide block prioritized by
 * whichever sections match the user's question.
 */
export function buildRuangQaProductGuideContext(message: string, charBudget = 4500): string {
  const text = String(message || "");
  const scored = GUIDE_SECTIONS.map((section, index) => ({
    section,
    index,
    matched: section.keywords.test(text),
  }));

  // Matched sections come first so specific questions (e.g. about k6 fields)
  // never get truncated behind general sections.
  scored.sort((a, b) => {
    if (a.matched !== b.matched) return a.matched ? -1 : 1;
    return a.index - b.index;
  });

  const chunks: string[] = [];
  let used = 0;
  for (const { section } of scored) {
    const block = `[${section.title}]\n${section.body}`;
    if (chunks.length > 0 && used + block.length + 2 > charBudget) break;
    chunks.push(block);
    used += block.length + 2;
  }

  return chunks.join("\n\n").slice(0, charBudget);
}
