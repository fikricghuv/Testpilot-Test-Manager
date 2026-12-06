import { BadGatewayException, ServiceUnavailableException } from "@nestjs/common";
import { chromium } from "playwright";

export interface PdfRenderMargin {
  top?: string;
  bottom?: string;
  left?: string;
  right?: string;
}

export interface PdfRenderOptions {
  html: string;
  footerTemplate: string;
  margin?: PdfRenderMargin;
  landscape?: boolean;
  preferCSSPageSize?: boolean;
}

export function getPlaywrightRunnerUrl(): string | null {
  const url = (process.env.PLAYWRIGHT_RUNNER_URL ?? "").trim().replace(/\/+$/, "");
  return url || null;
}

export function getInternalRunnerHeaders(): Record<string, string> {
  const token = (process.env.INTERNAL_RUNNER_TOKEN ?? "").trim();
  return token ? { "x-internal-runner-token": token } : {};
}

export async function renderPdfLocally(options: PdfRenderOptions): Promise<Buffer> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(options.html, { waitUntil: "load" });
    const pdfBuffer = await page.pdf({
      format: "A4",
      landscape: Boolean(options.landscape),
      preferCSSPageSize: Boolean(options.preferCSSPageSize),
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: `<div></div>`,
      footerTemplate: options.footerTemplate,
      margin: options.margin ?? { top: "14mm", bottom: "16mm", left: "12mm", right: "12mm" }
    });
    return Buffer.from(pdfBuffer);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export async function renderPdfFromHtml(options: PdfRenderOptions): Promise<Buffer> {
  const runnerUrl = getPlaywrightRunnerUrl();
  if (!runnerUrl) {
    return renderPdfLocally(options);
  }

  let response: Response;
  try {
    response = await fetch(`${runnerUrl}/internal/render-pdf`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...getInternalRunnerHeaders()
      },
      body: JSON.stringify(options),
      signal: AbortSignal.timeout(60_000)
    });
  } catch (err) {
    throw new ServiceUnavailableException({
      error: `Playwright runner unavailable for PDF rendering: ${err instanceof Error ? err.message : String(err)}`
    });
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new BadGatewayException({
      error: `Playwright runner PDF render failed (${response.status}): ${detail || response.statusText}`
    });
  }

  return Buffer.from(await response.arrayBuffer());
}

export async function callPlaywrightRunnerJson<T>(
  path: string,
  init?: { method?: string; body?: unknown; timeoutMs?: number }
): Promise<T> {
  const runnerUrl = getPlaywrightRunnerUrl();
  if (!runnerUrl) {
    throw new ServiceUnavailableException({ error: "PLAYWRIGHT_RUNNER_URL is not configured." });
  }

  const method = init?.method ?? "GET";
  const headers: Record<string, string> = { ...getInternalRunnerHeaders() };
  let body: string | undefined;
  if (init?.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.body);
  }

  let response: Response;
  try {
    response = await fetch(`${runnerUrl}${path}`, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(init?.timeoutMs ?? 60_000)
    });
  } catch (err) {
    throw new ServiceUnavailableException({
      error: `Playwright runner unavailable: ${err instanceof Error ? err.message : String(err)}`
    });
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new BadGatewayException({
      error: `Playwright runner request failed (${response.status}): ${detail || response.statusText}`
    });
  }

  return (await response.json()) as T;
}

export async function callPlaywrightRunnerBuffer(path: string): Promise<Buffer> {
  const runnerUrl = getPlaywrightRunnerUrl();
  if (!runnerUrl) {
    throw new ServiceUnavailableException({ error: "PLAYWRIGHT_RUNNER_URL is not configured." });
  }

  let response: Response;
  try {
    response = await fetch(`${runnerUrl}${path}`, {
      method: "GET",
      headers: getInternalRunnerHeaders(),
      signal: AbortSignal.timeout(15_000)
    });
  } catch (err) {
    throw new ServiceUnavailableException({
      error: `Playwright runner unavailable: ${err instanceof Error ? err.message : String(err)}`
    });
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new BadGatewayException({
      error: `Playwright runner request failed (${response.status}): ${detail || response.statusText}`
    });
  }

  return Buffer.from(await response.arrayBuffer());
}
