import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { zyraLanguage, ruPlural, zyraText, zyraValueLabel } from "../lib/zyra-i18n";

describe("Asisten QA i18n helpers", () => {
  it("resolves supported languages safely", () => {
    assert.equal(zyraLanguage("ru"), "ru");
    assert.equal(zyraLanguage("en"), "en");
    assert.equal(zyraLanguage("id"), "en");
    assert.equal(zyraLanguage(undefined), "en");
  });

  it("computes Russian plural forms accurately", () => {
    assert.equal(ruPlural(1, "тест-кейс", "тест-кейса", "тест-кейсов"), "тест-кейс");
    assert.equal(ruPlural(2, "тест-кейс", "тест-кейса", "тест-кейсов"), "тест-кейса");
    assert.equal(ruPlural(5, "тест-кейс", "тест-кейса", "тест-кейсов"), "тест-кейсов");
    assert.equal(ruPlural(11, "тест-кейс", "тест-кейса", "тест-кейсов"), "тест-кейсов");
    assert.equal(ruPlural(21, "тест-кейс", "тест-кейса", "тест-кейсов"), "тест-кейс");
  });

  it("uses Asisten QA branding in EN and RU translators", () => {
    const tEn = zyraText("en");
    const tRu = zyraText("ru");
    assert.equal(tEn("source.aiChat"), "AI · Asisten QA chat");
    assert.equal(tEn("msg.reasoning"), "Asisten QA reasoning");
    assert.match(tRu("source.aiChat"), /Asisten QA/);
    assert.equal(tEn.opt("non.existent.key"), undefined);
  });

  it("translates severity values in Russian and preserves English values", () => {
    assert.equal(zyraValueLabel("en", "severity", "Critical"), "Critical");
    assert.equal(zyraValueLabel("ru", "severity", "Critical"), "Критическая");
  });
});
