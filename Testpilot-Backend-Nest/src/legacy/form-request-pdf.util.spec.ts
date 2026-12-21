import { PDFDocument } from "pdf-lib";
import {
  extractFormRequestMetadataFromText,
  formatFormRequestNumber,
  mergeFormRequestAndAssessmentPdfs,
  stampFormRequestPdf
} from "./form-request-pdf.util";

describe("form-request-pdf.util", () => {
  it("formats monthly sequential numbers as XXX/QA/FR/MM/YYYY", () => {
    expect(formatFormRequestNumber(1, "2026-12")).toBe("001/QA/FR/12/2026");
    expect(formatFormRequestNumber(10, "2026-12")).toBe("010/QA/FR/12/2026");
    expect(formatFormRequestNumber(123, "2027-01")).toBe("123/QA/FR/01/2027");
  });

  it("extracts metadata from standard FORM REQUEST TESTING text", () => {
    const sampleText = [
      "FORM REQUEST TESTING",
      "REQUEST INFORMATION",
      "No. Request (diisi QA)",
      "Jenis Request ☐ Project / Modul Baru ☐ Change Request (CR)",
      "☑ Adhoc / Bug / Issue ☐ Hotfix / Urgent Fix",
      "Tanggal Pengajuan 16 Desember 2026",
      "Nama Project / Aplikasi Permohonan Pengecekan ID Report PBD000001E pada care web",
      "(Nama / Team) Application Operation Department",
      "Product Owner Reinsurance Division",
      "Deskripsi Request / Perubahan / Issue",
      "Bersama ini kami mohon untuk melakukan pengecekan pada ID Report PBD000001E.",
      "Environment Testing Care Simulasi",
      "Target Tanggal Mulai Testing",
      "Target Release / Verification"
    ].join("\n");

    const meta = extractFormRequestMetadataFromText(sampleText);
    expect(meta.requestName).toBe("Permohonan Pengecekan ID Report PBD000001E pada care web");
    expect(meta.requestBy).toBe("Application Operation Department");
    expect(meta.productOwner).toBe("Reinsurance Division");
    expect(meta.requestType).toBe("Adhoc");
    expect(meta.startDate).toBe("2026-12-16");
    expect(meta.environment).toBe("Care Simulasi");
  });

  it("stamps request number onto page 1 and preserves total page count", async () => {
    const src = await PDFDocument.create();
    src.addPage([595.28, 841.89]);
    src.addPage([595.28, 841.89]);
    const input = Buffer.from(await src.save());

    const stamped = await stampFormRequestPdf(input, "010/QA/FR/12/2026");
    const loaded = await PDFDocument.load(stamped);
    expect(loaded.getPageCount()).toBe(2);
    expect(stamped.length).toBeGreaterThan(input.length);
  });

  it("merges Form Request PDF pages followed by QA Assessment PDF pages", async () => {
    const fr = await PDFDocument.create();
    fr.addPage([595.28, 841.89]);
    fr.addPage([595.28, 841.89]);
    const qa = await PDFDocument.create();
    qa.addPage([595.28, 841.89]);

    const merged = await mergeFormRequestAndAssessmentPdfs(
      Buffer.from(await fr.save()),
      Buffer.from(await qa.save())
    );
    const loaded = await PDFDocument.load(merged);
    expect(loaded.getPageCount()).toBe(3);
  });
});
