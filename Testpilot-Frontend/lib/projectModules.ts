export type ProjectModuleFlags = {
  enableRequirements: boolean;
  enableTestCases: boolean;
  enableTestPlans: boolean;
  enableTestRuns: boolean;
  enableReports: boolean;
  enableKnowledgeBase: boolean;
  enableAgents: boolean;
  enablePerformance: boolean;
  enableAiEval: boolean;
  enableDataValidation: boolean;
};

export type ProjectPresetKey =
  | "adhoc_hotfix"
  | "cr_trd"
  | "new_project"
  | "external_app"
  | "custom";

export type OptionalModuleMeta = {
  key: keyof ProjectModuleFlags;
  label: string;
  description: string;
  group: "core" | "assets" | "advanced";
};

export const OPTIONAL_MODULES: OptionalModuleMeta[] = [
  {
    key: "enableRequirements",
    label: "Requirements",
    description: "Kelola requirement manual & sinkronisasi tiket (Jira/Linear/Notion).",
    group: "core",
  },
  {
    key: "enableTestCases",
    label: "Test cases",
    description: "Repositori skenario pengujian & suite.",
    group: "core",
  },
  {
    key: "enableTestPlans",
    label: "Test plans",
    description: "Rencana pengujian untuk sprint atau rilis.",
    group: "core",
  },
  {
    key: "enableTestRuns",
    label: "Runs (Test Runs)",
    description: "Eksekusi test case pada environment tertentu.",
    group: "core",
  },
  {
    key: "enableReports",
    label: "Insights (Reports)",
    description: "Metrik eksekusi, traceability, trends, dan export laporan.",
    group: "core",
  },
  {
    key: "enableKnowledgeBase",
    label: "Knowledge base",
    description: "Folder dokumen proyek & referensi konteks Asisten QA.",
    group: "assets",
  },
  {
    key: "enableAgents",
    label: "Agents",
    description: "Task board otomatis, daftar agent, dan pengaturan Asisten QA.",
    group: "assets",
  },
  {
    key: "enablePerformance",
    label: "Performance",
    description: "Pengujian beban (k6 / load testing) pada project ini.",
    group: "advanced",
  },
  {
    key: "enableAiEval",
    label: "AI Eval",
    description: "Evaluasi kualitas model, dataset, & prompt pada project ini.",
    group: "advanced",
  },
  {
    key: "enableDataValidation",
    label: "Data Validation",
    description: "Validasi & perbandingan data antar sumber pada project ini.",
    group: "advanced",
  },
];

export const PROJECT_PRESETS: Array<{
  key: ProjectPresetKey;
  label: string;
  description: string;
  modules: ProjectModuleFlags;
}> = [
  {
    key: "adhoc_hotfix",
    label: "Adhoc / Hotfix",
    description: "Paling ringkas — hanya 7 menu wajib (Project home, Activity, QA Assessment, Bugs, Doc Checklist, Release Readiness, Settings).",
    modules: {
      enableRequirements: false,
      enableTestCases: false,
      enableTestPlans: false,
      enableTestRuns: false,
      enableReports: false,
      enableKnowledgeBase: false,
      enableAgents: false,
      enablePerformance: false,
      enableAiEval: false,
      enableDataValidation: false,
    },
  },
  {
    key: "cr_trd",
    label: "CR / TRD",
    description: "Menu wajib + Requirements, Test cases, Test plans, Runs, Insights, dan Knowledge base.",
    modules: {
      enableRequirements: true,
      enableTestCases: true,
      enableTestPlans: true,
      enableTestRuns: true,
      enableReports: true,
      enableKnowledgeBase: true,
      enableAgents: false,
      enablePerformance: false,
      enableAiEval: false,
      enableDataValidation: false,
    },
  },
  {
    key: "new_project",
    label: "New Project (Full Core)",
    description: "Menu wajib + semua modul inti, Knowledge base, dan Agents (modul teknis lanjutan tetap opsional).",
    modules: {
      enableRequirements: true,
      enableTestCases: true,
      enableTestPlans: true,
      enableTestRuns: true,
      enableReports: true,
      enableKnowledgeBase: true,
      enableAgents: true,
      enablePerformance: false,
      enableAiEval: false,
      enableDataValidation: false,
    },
  },
  {
    key: "external_app",
    label: "External App",
    description: "Menu wajib + semua modul inti, Knowledge base, dan Agents (modul teknis lanjutan tetap opsional).",
    modules: {
      enableRequirements: true,
      enableTestCases: true,
      enableTestPlans: true,
      enableTestRuns: true,
      enableReports: true,
      enableKnowledgeBase: true,
      enableAgents: true,
      enablePerformance: false,
      enableAiEval: false,
      enableDataValidation: false,
    },
  },
  {
    key: "custom",
    label: "Custom",
    description: "Centang modul opsional secara manual sesuai kebutuhan project.",
    modules: {
      enableRequirements: false,
      enableTestCases: false,
      enableTestPlans: false,
      enableTestRuns: false,
      enableReports: false,
      enableKnowledgeBase: false,
      enableAgents: false,
      enablePerformance: false,
      enableAiEval: false,
      enableDataValidation: false,
    },
  },
];

export const DEFAULT_PROJECT_PRESET: ProjectPresetKey = "new_project";

export function getPresetModules(preset: ProjectPresetKey): ProjectModuleFlags {
  const found = PROJECT_PRESETS.find((p) => p.key === preset);
  return { ...(found ?? PROJECT_PRESETS[0]).modules };
}

export function resolveModuleFlags(raw: Record<string, unknown> | null | undefined): ProjectModuleFlags {
  const src = raw ?? {};
  const coreDefault = (val: unknown) => (typeof val === "boolean" ? val : true);
  const optInDefault = (val: unknown) => (typeof val === "boolean" ? val : false);
  return {
    enableRequirements: coreDefault(src.enableRequirements),
    enableTestCases: coreDefault(src.enableTestCases),
    enableTestPlans: coreDefault(src.enableTestPlans),
    enableTestRuns: coreDefault(src.enableTestRuns),
    enableReports: coreDefault(src.enableReports),
    enableKnowledgeBase: coreDefault(src.enableKnowledgeBase),
    enableAgents: coreDefault(src.enableAgents),
    enablePerformance: optInDefault(src.enablePerformance),
    enableAiEval: optInDefault(src.enableAiEval),
    enableDataValidation: optInDefault(src.enableDataValidation),
  };
}
