import { buildRuangQaProductGuideContext, wantsRuangQaProductGuide } from "./ruangqa-product-guide";

describe("ruangqa-product-guide", () => {
  it("detects Indonesian and English product/field/menu questions", () => {
    expect(wantsRuangQaProductGuide("apa fungsi menu Release Readiness?")).toBe(true);
    expect(wantsRuangQaProductGuide("field p95 threshold ini untuk apa ya?")).toBe(true);
    expect(wantsRuangQaProductGuide("bedanya test plan dan test run apa?")).toBe(true);
    expect(wantsRuangQaProductGuide("bagaimana cara pakai Playwright automation?")).toBe(true);
    expect(wantsRuangQaProductGuide("how to set up environments?")).toBe(true);
    expect(wantsRuangQaProductGuide("what does Load Profile mean?")).toBe(true);
    expect(wantsRuangQaProductGuide("kenapa menu Performance tidak muncul?")).toBe(true);
  });

  it("does not trigger on unrelated data queries", () => {
    expect(wantsRuangQaProductGuide("buatkan 5 test case untuk login")).toBe(false);
    expect(wantsRuangQaProductGuide("list bug critical yang masih open")).toBe(false);
    expect(wantsRuangQaProductGuide("halo")).toBe(false);
  });

  it("prioritizes matching sections within charBudget and avoids legacy names", () => {
    const perfGuide = buildRuangQaProductGuideContext("arti field p95 threshold dan VUs di performance k6");
    expect(perfGuide.startsWith("[Field Performance Testing (Grafana k6)]")).toBe(true);
    expect(perfGuide).toContain("p95 Threshold (ms)");
    expect(perfGuide).toContain("VUs (Virtual Users)");
    expect(perfGuide).not.toMatch(/\b(zyra|nyra)\b/i);

    const capped = buildRuangQaProductGuideContext("cara pakai ruang qa", 800);
    expect(capped.length).toBeLessThanOrEqual(800);
  });
});
