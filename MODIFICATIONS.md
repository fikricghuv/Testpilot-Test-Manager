# Modifications Notice (Apache License 2.0 — Section 4b)

In accordance with Section 4(b) of the Apache License, Version 2.0, this document records the modifications made to the original work by QAble Testlab (Copyright 2026 QAble Testlab).

## Modified Areas (2026-11-24 – 2026-11-25)

1. **Branding & Assets (`Testpilot-Frontend/`, `Testpilot-Backend-Nest/`, `deploy/`, `e2e/`, `sdk/`, `docs/`, `scripts/`)**
   - Replaced legacy branding, wordmarks, and logos with TestPilot brand assets (`Testpilot-Frontend/public/brand/testpilot-logo-light.svg`, `testpilot-logo-dark.svg`, `Testpilot-Frontend/app/icon.svg`).
   - Updated default branding configuration in `Testpilot-Frontend/lib/branding.ts`, `Testpilot-Frontend/components/BrandLogo.tsx`, `Testpilot-Frontend/app/layout.tsx`, and `Testpilot-Backend-Nest/src/legacy/legacy.service.ts`.

2. **Security Hardening (`docker-compose.yml`, `Testpilot-Backend-Nest/`, `Testpilot-Frontend/`)**
   - Removed hardcoded fallback encryption key in `docker-compose.yml`.
   - Added `SETUP_TOKEN` validation and IP rate limiting to `/api/setup/first-admin` (`app-config.service.ts`, `rate-limit.service.ts`, `setup.controller.ts`, `setup.service.ts`).
   - Upgraded vulnerable dependencies (`next`, `eslint-config-next`, `multer`, `body-parser`).

3. **Frontend Design & Motion System (`Testpilot-Frontend/`)**
   - Updated `Testpilot-Frontend/app/globals.css`, `Button.tsx`, `Modal.tsx`, `Sidebar.tsx`, `TopBar.tsx`, and `agents/zyra/page.tsx` with the TestPilot Zinc/Amber palette, flat hairline-bordered surfaces, tabular numbers, and motion curves.

4. **Repository Hygiene (`.gitignore`)**
   - Excluded local IDE configs, AI agent tooling files, local E2E run logs, and non-code reference PDFs from version control.


## Modified Areas (2026-12-04 – 2026-12-05)

5. **Execution Plane Separation (`Testpilot-Backend-Nest/`, `docker-compose.yml`, `docker.env.example`)**
   - Separated Playwright (`Dockerfile.playwright`) and Grafana k6 (`Dockerfile.k6`) runners into standalone worker containers using `WORKER_ROLE` (`api`, `playwright`, `k6`, `all`) and `worker.main.ts`.
   - Added internal HTTP RPC (`InternalPlaywrightController` and `playwright-rpc.util.ts`) to delegate synchronous PDF rendering and k6 recorder browser sessions from `backend` to `playwright-runner`.

6. **Project Workflow Stages (`Testpilot-Backend-Nest/`, `Testpilot-Frontend/`)**
   - Added `V175_project_workflow_stage.sql` and `project-workflow-stage.ts` supporting hybrid automatic and manual workflow stages (`requirements`, `test_design`, `testing`, `waiting_uat`, `uat`, `tabletop`, `komite_deployment`, `release_readiness`, `released`, `on_hold`).
   - Surfaced stage badges, filters, and compact 20+ project summaries in `/projects`, `/dashboard`, `/projects/[id]/dashboard`, and `/projects/[id]/settings`.

7. **Test Case ID Convention & UI Enhancements (`Testpilot-Backend-Nest/`, `Testpilot-Frontend/`)**
   - Updated test case ID generation to support `<PREFIX>-<INFIX>-<n>` (`SMOKE`, `IT`, `UAT`, `REG`, `DT` prefixes) and removed the 3-character limit on project ID infix.
   - Added linked Manual Requirements to the Test Case `Context` tab (`testcase-context.ts`, `ZyraCitationsBadge.tsx`, `testcases/page.tsx`) and moved `Save Script`, `Copy`, and `.spec.ts` buttons below the code editor in `TestCaseScriptTab.tsx`.

8. **Chrome Web Recorder Multi-Tab Support (`sdk/chrome-recorder/`, `Testpilot-Frontend/public/downloads/`)**
   - Added `chrome.tabs.onCreated` / `onUpdated` tracking in `sdk/chrome-recorder/background.js` and `{ page, context }` fixture compilation in `background.js` and `content/modal.js` to record `context.waitForEvent("page")` across newly opened tabs.

## Modified Areas (2026-12-07)

9. **RuangQA Rebranding & AI Agent Simplification (`Testpilot-Frontend/`, `Testpilot-Backend-Nest/`, `sdk/`, `docs/`)**
   - Rebranded user-facing product name, metadata, headers, emails, PDF/Excel reports, Chrome Web Recorder extension, and documentation to **RuangQA**.
   - Standardized user-facing AI assistant labels from Zyra to **Asisten QA** across chat copilot, task board, knowledge base context, requirements, and evaluations while preserving internal DB/API identifiers (`zyra`, `testpilot_*`) for schema and migration compatibility.
   - Disabled and removed the **NYRA** (*App Exploration Agent*) UI cards, routes, and backend module registration (`NyraModule`).
