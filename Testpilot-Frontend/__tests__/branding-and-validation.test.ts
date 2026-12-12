import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PRODUCT_NAME, DEFAULT_LOGO_URL, isBuiltInLogo } from "../lib/branding";
import {
  validateName,
  validatePasswordValue,
  normalizeMobileNumber,
  validateMobileNumber,
  validateEmailValue,
} from "../lib/validation";

describe("Branding configuration", () => {
  it("defaults product name to RuangQA", () => {
    assert.equal(DEFAULT_PRODUCT_NAME, "RuangQA");
  });

  it("recognizes built-in logo URLs vs custom logo URLs", () => {
    assert.equal(isBuiltInLogo(null), true);
    assert.equal(isBuiltInLogo(undefined), true);
    assert.equal(isBuiltInLogo(DEFAULT_LOGO_URL), true);
    assert.equal(isBuiltInLogo("/brand/ruangqa-logo-dark-mode.svg"), true);
    assert.equal(isBuiltInLogo("/brand/testpilot-logo-dark.svg"), true);
    assert.equal(isBuiltInLogo("https://cdn.example.com/custom-logo.png"), false);
  });
});

describe("Form validation helpers", () => {
  it("validates person names with unicode and rejects invalid characters", () => {
    assert.equal(validateName("Budi Santoso"), null);
    assert.equal(validateName("   "), "Name is required");
    assert.match(validateName("Admin@123") ?? "", /can only contain/);
  });

  it("enforces password complexity rules", () => {
    assert.equal(validatePasswordValue("StrongPass1"), null);
    assert.match(validatePasswordValue("short") ?? "", /at least 8/);
    assert.match(validatePasswordValue("alllowercase1") ?? "", /uppercase/);
    assert.match(validatePasswordValue("ALLUPPERCASE1") ?? "", /lowercase/);
    assert.match(validatePasswordValue("NoNumbersHere") ?? "", /number/);
  });

  it("normalizes and validates E.164 mobile numbers", () => {
    assert.equal(normalizeMobileNumber(" +62 (812) 3456-7890 "), "+6281234567890");
    assert.equal(validateMobileNumber("+62 812-3456-7890"), null);
    assert.equal(validateMobileNumber(""), null);
    assert.match(validateMobileNumber("081234567890") ?? "", /country code/);
  });

  it("validates email addresses", () => {
    assert.equal(validateEmailValue("qa@ruangqa.id"), null);
    assert.equal(validateEmailValue(""), "Email is required");
    assert.equal(validateEmailValue("not-an-email"), "Enter a valid email address");
  });
});
