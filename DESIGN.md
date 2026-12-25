---
version: 1.0.0
name: Testpilot (RuangQA) Design System
base: Vega Design System (shadcn/ui restyle — https://shadcn.faizintifada.com)
description: Tactile, quiet shadcn/ui design system adapted for Testpilot / RuangQA. Soft grey ground, white raised surfaces, one dark primary action, single-weight hierarchy, and crisp QA telemetry statuses.
colors:
  light:
    background: "#f9f9f9"
    foreground: "#202020"
    card: "#ffffff"
    card-foreground: "#202020"
    popover: "#ffffff"
    popover-foreground: "#202020"
    primary: "#202020"
    primary-foreground: "#fcfcfc"
    secondary: "#ffffff"
    secondary-foreground: "#202020"
    muted: "#f0f0f0"
    muted-foreground: "#646464"
    accent: "rgb(32 32 32 / 0.05)"
    accent-foreground: "#202020"
    destructive: "#ce2c31"
    border: "#d9d9d9"
    input: "#f0f0f0"
    ring: "#838383"
    sidebar: "#f9f9f9"
    sidebar-foreground: "#202020"
    sidebar-primary: "#202020"
    sidebar-primary-foreground: "#fcfcfc"
    sidebar-accent: "rgb(32 32 32 / 0.05)"
    sidebar-accent-foreground: "#202020"
    sidebar-border: "#d9d9d9"
    sidebar-ring: "#838383"
    brand-highlight: "#b45309"
    brand-highlight-foreground: "#ffffff"
    brand-highlight-soft: "#fef3c7"
  dark:
    background: "#080808"
    foreground: "#eeeeee"
    card: "#191919"
    card-foreground: "#eeeeee"
    popover: "#191919"
    popover-foreground: "#eeeeee"
    primary: "#eeeeee"
    primary-foreground: "#111111"
    secondary: "#222222"
    secondary-foreground: "#eeeeee"
    muted: "#222222"
    muted-foreground: "#b4b4b4"
    accent: "rgb(238 238 238 / 0.06)"
    accent-foreground: "#eeeeee"
    destructive: "#ff9592"
    border: "#313131"
    input: "#222222"
    ring: "#7b7b7b"
    sidebar: "#111111"
    sidebar-foreground: "#eeeeee"
    sidebar-primary: "#eeeeee"
    sidebar-primary-foreground: "#111111"
    sidebar-accent: "rgb(238 238 238 / 0.06)"
    sidebar-accent-foreground: "#eeeeee"
    sidebar-border: "#313131"
    sidebar-ring: "#7b7b7b"
    brand-highlight: "#f59e0b"
    brand-highlight-foreground: "#111111"
    brand-highlight-soft: "#451a03"
  dark-raised:
    secondary: "#2a2a2a"
    muted: "#2a2a2a"
    input: "#2a2a2a"
  chart:
    "1": "oklch(0.809 0.105 251.813)"
    "2": "oklch(0.623 0.214 259.815)"
    "3": "oklch(0.546 0.245 262.881)"
    "4": "oklch(0.488 0.243 264.376)"
    "5": "oklch(0.424 0.199 265.638)"
typography:
  page-title:
    fontFamily: Inter
    fontSize: 48px
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: -0.03em
  page-title-phone:
    fontFamily: Inter
    fontSize: 36px
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: -0.03em
  section-title:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: 500
    lineHeight: 32px
    letterSpacing: -0.01em
  card-title:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 500
    lineHeight: 24px
  body:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 500
    lineHeight: 20px
  caption:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.02em
  code:
    fontFamily: JetBrains Mono
    fontSize: 11px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.02em
rounded:
  sm: 4px
  md: 6px
  lg: 8px
  xl: 12px
  full: 9999px
spacing:
  unit: 4px
  label-to-field: 6px
  button-gap: 8px
  field-gap: 28px
  card-padding: 24px
  card-padding-sm: 16px
  dialog-padding: 20px
  column-form: 440px
  column-read: 800px
  column-data: 1200px
  column-wide: 1560px
motion:
  hover:
    duration: 150ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  popup-enter:
    duration: 150ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  popup-exit:
    duration: 120ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  dialog-enter:
    duration: 240ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  dialog-exit:
    duration: 200ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
components:
  button-primary:
    backgroundColor: "{colors.light.primary}"
    textColor: "{colors.light.primary-foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: 36px
    padding: 12px
  button-outline:
    backgroundColor: "{colors.light.secondary}"
    textColor: "{colors.light.secondary-foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: 36px
    padding: 12px
  button-destructive:
    backgroundColor: "{colors.light.secondary}"
    textColor: "{colors.light.destructive}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: 36px
    padding: 12px
  field:
    backgroundColor: "{colors.light.card}"
    textColor: "{colors.light.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: 32px
  card:
    backgroundColor: "{colors.light.card}"
    textColor: "{colors.light.card-foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: 24px
  badge:
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 20px
  tooltip:
    backgroundColor: "{colors.light.primary}"
    textColor: "{colors.light.primary-foreground}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
---

# Testpilot (RuangQA) Design System

Patokan tunggal untuk membangun dan memodernisasi UI di `Testpilot-Frontend`. Diadaptasi dari **Vega Design System** (tactile, quiet restyle of `shadcn/ui`) dan disesuaikan dengan stack serta kebutuhan domain QA di repo ini.

- Referensi utama: https://shadcn.faizintifada.com/llms.txt
- Dokumentasi Vega: https://shadcn.faizintifada.com/DESIGN.md
- Source Vega: https://github.com/julianromli/shadcn-vega-faiz
- CSS token Vega: https://raw.githubusercontent.com/julianromli/shadcn-vega-faiz/main/src/index.css

---

## 1. Filosofi & Prinsip

**Physical but quiet.**
Permukaan putih (`bg-card`) duduk di atas latar abu-abu lembut (`bg-background`), terangkat oleh ring halus dan drop shadow 1px yang tajam (`shadow-card`, `shadow-button`). Satu tombol hitam (`primary`) menegaskan langkah berikutnya. Hierarki dibangun dari **ukuran** dan **kontras tinta**, bukan dari teks tebal berlebihan atau warna dekoratif.

Prinsip khusus untuk Testpilot (RuangQA):
- **Tactile density untuk QA workflow**: tabel test case, test run, matrix, dan form request harus nyaman dipindai lama tanpa kelelahan visual.
- **Warna hanya untuk status & telemetry**: gunakan warna semantik untuk hasil eksekusi (`Pass`, `Fail`, `Blocked`, `Running`, dll.), severity, priority, dan confidence. Hindari warna aksen dekoratif pada chrome UI.
- **Satu sumber token**: seluruh komponen memakai semantic role (`bg-card`, `text-muted-foreground`, `border-border`), bukan hex mentah atau kelas `gray-*` / `slate-*` langsung.

---

## 2. Stack & Keselarasan Proyek

| Aspek | Testpilot-Frontend saat ini | Vega Reference | Keputusan di Testpilot |
| --- | --- | --- | --- |
| Framework | Next.js `16.4.6`, React `19.2.3`, TS `5` | React 19, Vite, TS | Tetap **Next.js 16 + App Router** (`@/*` → `./*`) |
| Styling | Tailwind CSS `v4` (`@import "tailwindcss"`) | Tailwind CSS `v4` | Adopsi token & utility Vega di `Testpilot-Frontend/app/globals.css` |
| Sans Font | Local `Inter` (`inter-variable.woff2`) | Inter Variable (`opsz`) | Tetap pakai local **`Inter`** (sudah terpasang di `app/layout.tsx`) |
| Mono Font | Local `JetBrains Mono` (`jetbrains-mono-variable.woff2`) | Paper Mono Variable | Tetap pakai local **`JetBrains Mono`** untuk kode, ID test case, shortcut |
| Icons | `@tabler/icons-react` | Hugeicons | Tetap pakai **`@tabler/icons-react`** untuk konsistensi; jangan campur dua icon pack tanpa alasan kuat |
| Components | Custom `components/ui/*.tsx` (23 file) | Restyled shadcn/ui (`@ui-sdk/react`) | Migrasi bertahap: copy komponen restyled dari Vega ke `components/ui/` (jangan pakai `npx shadcn add` polos jika ingin tampilan Vega) |
| Toast | Custom toast chip (`--toast-surface`) | Sonner (`sonner`) | Pasang `Toaster` dari `sonner` dengan gaya `shadow-menu` saat migrasi overlay |

> **Penting:** `npx shadcn add <component>` menghasilkan tampilan *stock* shadcn, bukan tampilan tactile Vega. Jika menambahkan komponen dari Vega, salin file sumbernya dari `shadcn-vega-faiz` lalu sesuaikan import icon (`@tabler/icons-react`) dan path `@/*`.

---

## 3. Color System (Semantic Roles)

Selalu gunakan **role**, bukan warna mentah. Dark mode diatur lewat class `.dark` pada `<html>` sehingga komponen **tidak perlu** override `dark:` untuk warna role.

### Core UI Tokens

| Role | Light | Dark | Kegunaan |
| --- | --- | --- | --- |
| `--background` | `#f9f9f9` | `#080808` | Latar utama halaman |
| `--foreground` | `#202020` | `#eeeeee` | Judul, nilai utama, label |
| `--card` | `#ffffff` | `#191919` | Permukaan terangkat (card, panel, tabel) |
| `--popover` | `#ffffff` | `#191919` | Permukaan melayang (dropdown, tooltip, popover) |
| `--primary` | `#202020` | `#eeeeee` | Satu aksi utama per surface, kontrol aktif/checked |
| `--primary-foreground` | `#fcfcfc` | `#111111` | Teks/ikon di atas `primary` |
| `--secondary` | `#ffffff` | `#222222` | Latar tombol outline/secondary yang terangkat (**bukan** abu-abu di light mode) |
| `--secondary-foreground` | `#202020` | `#eeeeee` | Teks pada tombol secondary/outline |
| `--muted` | `#f0f0f0` | `#222222` | Well / track cekung (tab track, chip pasif). **Catatan implementasi repo:** karena kode lama memakai `text-[var(--muted)]`, di `globals.css` `--muted` tetap menyimpan warna tinta (`#646464` / `#b4b4b4`), sedangkan class Tailwind `bg-muted` dipetakan ke `--muted-surface` (`#f0f0f0` / `#222222`). |
| `--muted-foreground` | `#646464` | `#b4b4b4` | Deskripsi, hint, header tabel, metadata (rasio kontras ≥ 5.19:1 di light) |
| `--accent` | `rgb(32 32 32 / 0.05)` | `rgb(238 238 238 / 0.06)` | Hover fill translusen untuk row dan tombol ghost |
| `--accent-foreground` | `#202020` | `#eeeeee` | Teks saat hover |
| `--destructive` | `#ce2c31` | `#ff9592` | Pesan error & teks tombol destructive |
| `--border` | `#d9d9d9` | `#313131` | Hairline border (utamakan `0.5px`: `border-b-[0.5px]`) |
| `--input` | `#f0f0f0` | `#222222` | Fill kontrol input non-raised |
| `--ring` | `#838383` | `#7b7b7b` | Focus outline 2px |
| `--sidebar` | `#f9f9f9` | `#111111` | Latar sidebar navigasi |
| `--brand-highlight` | `#b45309` | `#f59e0b` | Aksen highlight khas Testpilot/RuangQA (gunakan sangat hemat) |

**Dark Raise Rule:** Di dalam elemen terangkat (`[data-slot="card"]`, `[data-slot="table-container"]`, `[data-slot$="-content"]`, `[data-slot$="-popup"]`) pada dark mode, `--secondary`, `--muted`, dan `--input` otomatis naik menjadi `#2a2a2a` agar kontrol tetap terbaca terangkat.

### Generic Status Colors (Badge & Alert)

| Status | Light (fill / text) | Dark (fill / text) |
| --- | --- | --- |
| `success` | `green-50` / `green-700` | `green-950` / `green-300` |
| `warning` | `amber-50` / `amber-800` | `amber-950` / `amber-300` |
| `info` | `blue-50` / `blue-700` | `blue-950` / `blue-300` |
| `destructive` | `red-50` / `red-700` | `red-950` / `red-300` |

### QA Telemetry Domain Tokens (Dipertahankan dari `globals.css`)

Token berikut tetap dipertahankan untuk badge status test execution, severity, priority, dan AI confidence:

| Status QA | Light (`text` / `dot` / `fill`) | Dark (`text` / `dot` / `fill`) |
| --- | --- | --- |
| `Pass` | `#15803d` / `#16a34a` / `#f0fdf4` | `#4ade80` / `#22c55e` / `#052e16` |
| `Fail` | `#b91c1c` / `#ef4444` / `#fef2f2` | `#f87171` / `#ef4444` / `#450a0a` |
| `Blocked` | `#b45309` / `#d97706` / `#fefce8` | `#facc15` / `#eab308` / `#422006` |
| `Skipped` | `#475569` / `#64748b` / `#f1f5f9` | `#a1a1aa` / `#71717a` / `#27272a` |
| `In Review` | `#4338ca` / `#6366f1` / `#eef2ff` | `#a5b4fc` / `#818cf8` / `#1e1b4b` |
| `Draft` | `#334155` / `#64748b` / `#f1f5f9` | `#e4e4e7` / `#71717a` / `#27272a` |
| `Running` | `#c2410c` / `#ea580c` / `#fff7ed` | `#fb923c` / `#ea580c` / `#431407` |
| `Not Run` | `#0369a1` / `#0284c7` / `#f0f9ff` | `#38bdf8` / `#0284c7` / `#082f49` |
| `Retest` | `#0f766e` / `#14b8a6` / `#f0fdfa` | `#5eead4` / `#14b8a6` / `#042f2e` |

Saat dirender sebagai pill/badge, kombinasikan dengan `shadow-badge` dan **tanpa** border CSS tambahan agar tidak muncul double edge.

---

## 4. Typography

Gunakan **satu weight utama**: `Inter Medium` (`font-medium` / `500`) di `body`, dengan `font-synthesis: none`. Jangan gunakan `font-bold` / `font-semibold` untuk menciptakan hierarki — naikkan ukuran teks atau redupkan tinta ke `text-muted-foreground`.

| Token | Class Tailwind | Ukuran / Line-height | Penggunaan |
| --- | --- | --- | --- |
| `page-title` | `text-5xl/[1.08] tracking-[-0.03em]` | 48px (36px di mobile) | Judul landing/docs |
| `section-title` | `text-2xl tracking-[-0.01em]` | 24px / 32px | Judul layar app, heading section |
| `card-title` | `text-base` | 16px / 24px | Judul card, dialog, empty state |
| `body` | `text-sm` | 13px / 20px | Body, button, field, menu, tabel |
| `caption` | `text-xs` | 11px / 16px, `+0.02em` | Badge, hint, field error, metadata |
| `code` | `font-mono text-xs` | 11px / 16px (`JetBrains Mono`) | ID test case (`TC-001`), shortcut, kode |

Catatan implementasi Tailwind v4 di `globals.css`:
- Set `--text-sm: 0.8125rem` (13px) dan `--text-xs: 0.6875rem` (11px) di `@theme inline` agar skala Vega konsisten.
- Judul: `text-balance`. Deskripsi: `text-pretty`. Kolom angka/metrik: `tabular-nums`.
- Tautan di dalam paragraf memakai utility `link-underline`.

---

## 5. Layout & Spacing

- **Grid 4px**: `4–8px` di dalam kontrol, `12–16px` antar item, `24–32px` antar section.
- **Lebar kolom berdasarkan tipe halaman**:
  - `440px` — form/auth/onboarding flow tunggal
  - `800px` — halaman baca, detail spesifikasi, dokumentasi
  - `1200px` — layar data/settings standar
  - `1560px` (`--content-max`) — tabel dense & matriks QA Testpilot (test runs, repository, dashboard)
- **Aksi section**: letakkan di sisi kanan judul section, tepat di atas data yang terpengaruh.
- **Pagination**: letakkan di bawah data, di luar card tabel.
- **Footer form/dialog**: rata kanan, `Cancel` di kiri dan tombol konfirmasi di kanan. Di mobile, stack full-width dengan tombol konfirmasi di atas.
- **Mobile (`< 768px`)**: gutter `20px`, tidak ada fitur yang hanya bisa diakses via hover, target sentuh minimal `44px` (pakai utility `hit-area` untuk kontrol kecil).

---

## 6. Elevation, Shadows & Fields

Setiap elemen yang terangkat adalah **ring halus + drop shadow tajam**. Di dark mode, ring berubah menjadi outline solid `0.5px` dan drop menjadi hitam pekat. **Jangan** tambahkan `border` pada elemen yang sudah memakai shadow ring ini.

| Utility | Elemen | Light | Dark |
| --- | --- | --- | --- |
| `shadow-button` | Outline / secondary button | `0 1px 2px 0 rgb(32 32 32 / .12), 0 0 0 1px rgb(32 32 32 / .08)` | `0 0 0 .5px color-mix(in oklab, var(--secondary) 88%, white), 0 1px 2px 0 rgb(0 0 0 / .5)` |
| `shadow-primary` | Primary button | `inset 0 1px 0 0 rgb(255 255 255 / .12), 0 1px 2px 0 rgb(32 32 32 / .16)` | `0 0 0 .5px var(--primary), 0 1px 2px 0 rgb(0 0 0 / .5)` |
| `shadow-badge` | Status badge | `0 1px 2px 0 color-mix(in srgb, currentColor 16%, transparent), 0 0 0 1px color-mix(in srgb, currentColor 14%, transparent)` | `0 0 0 .5px color-mix(in srgb, currentColor 34%, #000), 0 1px 2px 0 rgb(0 0 0 / .5)` |
| `shadow-table` | Table container (`0.5px` border) | `0 1px 2px 0 rgb(32 32 32 / .12)` | `0 1px 2px 0 rgb(0 0 0 / .5)` |
| `shadow-card` | Cards | `0 0 0 1px rgb(32 32 32 / .07), 0 1px 2px 0 rgb(32 32 32 / .12), 0 3px 4px -2px rgb(32 32 32 / .08)` | `0 0 0 .5px #3a3a3a, 0 1px 2px 0 rgb(0 0 0 / .5), 0 3px 4px -2px rgb(0 0 0 / .4)` |
| `shadow-menu` | Menus, popovers, toasts | `0 0 0 1px rgb(32 32 32 / .08), 0 1px 2px 0 rgb(32 32 32 / .12), 0 4px 8px -4px rgb(32 32 32 / .16)` | `0 0 0 .5px #484848, 0 1px 2px 0 rgb(0 0 0 / .5), 0 4px 8px -4px rgb(0 0 0 / .5)` |
| `shadow-modal` | Dialogs, sheets, drawers | `0 0 0 1px rgb(32 32 32 / .07), 0 1px 2px 0 rgb(32 32 32 / .14), 0 6px 8px -4px rgb(32 32 32 / .14)` | `0 0 0 .5px #484848, 0 1px 2px 0 rgb(0 0 0 / .5), 0 6px 8px -4px rgb(0 0 0 / .5)` |

- **Modal backdrop**: `bg-black/30 backdrop-blur-[2px]` (light), `bg-black/90 backdrop-blur-[2px]` (dark).
- **Input / Field (`field-surface`)**: putih (`var(--card)`) dengan ring tipis `0.5px`, tanpa focus ring biru tebal; focus menebalkan edge menjadi `1px` hitam 28% (putih 30% di dark); error memberi edge `destructive` 55% (50% di dark).

---

## 7. Shape / Border Radius

| Token | Nilai | Penggunaan |
| --- | --- | --- |
| `rounded-sm` | `4px` | Menu item, checkbox |
| `rounded-md` | `6px` | Button, field/input, tooltip |
| `rounded-lg` | `8px` | Card, table container, menu popup, dialog |
| `rounded-xl` | `12px` | Container outer besar / feature panel |
| `rounded-full` | `9999px` | Badge, avatar, switch |

Jika padding lebih kecil dari outer radius, gunakan **nested radius**: `innerRadius = outerRadius - padding`.

---

## 8. Motion

- Easing utama untuk interaksi pengguna: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`.
- Press feedback tombol: `active:scale-[0.97]` (tombol lebih kecil boleh sedikit lebih dalam).
- Popup/menu/tooltip: masuk `150ms` (scale `0.97` → `1` + fade dari trigger), keluar `120ms`.
- Dialog/modal: masuk `240ms` (naik `16px` + blur `4px` → `0`), keluar `200ms`.
- Springs untuk indikator aktif: tabs/toggle pill `{ bounce: 0.12, duration: 0.4 }`, switch knob `{ bounce: 0.2, duration: 0.45 }`.
- Hormati `prefers-reduced-motion: reduce`: ubah semua travel/scale/blur menjadi fade sederhana.

---

## 9. Voice, Copy & Microcopy

- Gunakan **sentence case** di mana-mana (bukan Title Case atau ALL CAPS untuk label panjang).
- Label tombol berbentuk **kata kerja + objek**: `"Create project"`, `"Save changes"`, `"Run test suite"`.
- Status loading diakhiri elipsis asli `…`: `"Saving…"`, `"Generating…"`.
- Deskripsi menjelaskan **cara kerja / dampak**, bukan mengulang judul.
- Dialog konfirmasi destructive menyebut **konsekuensi spesifik**: `"This deletes 12 test cases from this suite."`
- Empty state berisi dua hal: **apa yang belum ada**, lalu **langkah berikutnya**.

---

## 10. Component Guidelines & Aturan Pemilihan

### Memilih Variant Button

| Variant | Kapan dipakai |
| --- | --- |
| `<Button>` (`default`) | Aksi utama berikutnya. **Maksimal 1 per surface.** |
| `variant="outline"` | Semua aksi lain, termasuk `Cancel`. (Sama tampilan dengan `secondary` — putih terangkat di light mode.) |
| `variant="ghost"` | Aksi tenang di toolbar, tabel, dan tombol ikon. |
| `variant="destructive"` | Membuka alur destructive (putih dengan teks merah). |
| `<AlertDialogAction variant="destructive">` | Konfirmasi final hapus/destruktif — **satu-satunya** tombol merah solid. |

**Ukuran:**
- Button: `xs` (24px), `sm` (32px), `default` (36px), `lg` (40px), plus `icon-xs`, `icon-sm`, `icon`, `icon-lg` (wajib `aria-label`).
- Field: `sm` (28px), `md` (32px), `lg` (36px).

### Pola Form (Vega Style)

- Untuk `TextField`, `TextArea`, `NumberInput`, `TagInput`, `DatePicker`, `TimePicker`: prop `label`, `hint`, `error`, `optional` langsung ditangani komponen — jangan bungkus lagi dengan `<Field>`.
- Untuk `Select`, `Combobox`, `Switch`, `Checkbox`, `RadioGroup`: bungkus dengan `<Field>`, `<FieldLabel>`, dan `<FieldDescription>`.
- Untuk override elemen trigger di komponen berbasis `@ui-sdk/react` / Vega, gunakan prop `render` (bukan `asChild`):
  ```tsx
  <DialogTrigger render={<Button variant="outline" />}>Edit</DialogTrigger>
  ```
- Untuk ikon di dalam tombol (pakai `@tabler/icons-react`): tambahkan `data-icon="inline-start"` atau `data-icon="inline-end"` pada ikon di sebelah teks.
- `AlertDialogAction` tidak otomatis menutup dialog; kontrol `open` secara eksplisit dan tutup setelah aksi sukses.

### Contoh Komponen Settings Card

```tsx
<Card>
  <CardHeader>
    <CardTitle>General</CardTitle>
    <CardDescription>The project name and default execution mode.</CardDescription>
  </CardHeader>
  <CardContent>
    <FieldGroup>
      <TextField
        label="Project name"
        hint="Shown in the workspace switcher and PDF exports."
        defaultValue="checkout-web"
      />
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="auto-retest">Auto-queue retest on fix</FieldLabel>
          <FieldDescription>Move failed items to Retest when linked bugs close.</FieldDescription>
        </FieldContent>
        <Switch id="auto-retest" defaultChecked />
      </Field>
    </FieldGroup>
  </CardContent>
  <CardFooter className="justify-end gap-2">
    <Button variant="outline">Discard</Button>
    <Button>Save changes</Button>
  </CardFooter>
</Card>
```

---

## 11. Peta Migrasi dari `Testpilot-Frontend/components/ui/`

Komponen yang sudah ada di `Testpilot-Frontend/components/ui/` dan padanan targetnya:

| Saat ini (`components/ui/`) | Target shadcn / Vega | Catatan |
| --- | --- | --- |
| `Button.tsx` | `button.tsx` | Terapkan `shadow-primary`, `shadow-button`, `active:scale-[0.97]`, `rounded-md` |
| `Card.tsx` | `card.tsx` | Terapkan `shadow-card`, `rounded-lg`, hapus border ganda |
| `Input.tsx`, `PasswordInput.tsx`, `PhoneInput.tsx` | `text-field.tsx` (+ wrapper password/phone) | Pakai `field-surface`, prop `label`/`hint`/`error` |
| `Textarea.tsx` | `text-area.tsx` | Pakai `field-surface` |
| `Select.tsx` | `select.tsx` / `native-select.tsx` / `combobox.tsx` | Pakai `field-surface` untuk trigger |
| `Field.tsx` | `field.tsx` | Bungkus `Select`, `Switch`, `Checkbox`, `RadioGroup` |
| `Modal.tsx` | `dialog.tsx` | Pakai `shadow-modal`, backdrop blur 2px |
| `ConfirmModal.tsx` | `alert-dialog.tsx` | Hanya `AlertDialogAction` destruktif yang merah solid |
| `Drawer.tsx` | `sheet.tsx` / `drawer.tsx` | `sheet` untuk side panel desktop, `drawer` untuk bottom sheet mobile |
| `StatusBadge.tsx`, `StatusChip.tsx`, `PriorityBadge.tsx`, `SeverityBadge.tsx` | `badge.tsx` + variant QA | Pertahankan token `--status-*`, padukan dengan `shadow-badge` |
| `EmptyStateBlock.tsx` | `empty.tsx` | Pesan ringkas: apa yang kosong + CTA utama |
| `ErrorBanner.tsx` | `alert.tsx` | `variant="destructive"` |
| `ListPagination.tsx` | `pagination.tsx` | Posisi di bawah dan di luar card tabel |
| `Skeleton.tsx`, `PageLoader.tsx` | `skeleton.tsx`, `spinner.tsx` | Pertahankan preset skeleton layar QA |
| `CopyButton.tsx` | `button.tsx` (ghost icon) | Ubah ikon menjadi centang — **jangan** tampilkan toast saat copy |

---

## 12. Do's and Don'ts

**Do**
- Gunakan komponen dari `components/ui/` terlebih dahulu; `className` hanya untuk layout (`w-*`, `mt-*`, `flex`, `gap-*`).
- Batasi **maksimal 1 tombol primary** per surface.
- Gunakan warna hanya untuk status/telemetry, bukan dekorasi.
- Gunakan `muted-foreground` untuk teks sekunder (sudah terjamin kontras WCAG AA).
- Cek **light mode, dark mode, lebar mobile, dan konten panjang** sebelum menganggap satu layar selesai.

**Don't**
- Jangan gunakan `font-bold` / `font-semibold` untuk hierarki — gunakan ukuran atau tinta `muted-foreground`.
- Jangan menambahkan gradient dekoratif, glow, atau drop shadow besar (`shadow-lg`, `shadow-xl`). Gunakan 7 utility shadow resmi.
- Jangan pasang `border` pada elemen yang sudah memiliki `shadow-card`, `shadow-button`, `shadow-menu`, `shadow-modal`, atau `shadow-badge`.
- Jangan membuat tombol secondary berwarna abu-abu di light mode; secondary harus putih dan terangkat.
- Jangan gunakan `transition-all`, `ease-in`, atau animasi scale dari `0`.
- Jangan menampilkan toast untuk aksi copy — cukup ubah ikon copy menjadi ikon centang.
- Jangan pakai placeholder sebagai satu-satunya label field.
- Jangan menambahkan override `!important` di `globals.css` untuk teks tombol dark mode — biarkan semantic token (`--primary` / `--primary-foreground`) bekerja secara alami.
