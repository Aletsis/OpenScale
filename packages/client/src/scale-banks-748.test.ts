import { describe, expect, it } from "vitest";
import {
  BANK_748_FIELDS,
  DEFAULT_BANKS_748,
  diffBanks748,
  readBankFieldValue,
  writeBankFieldValue,
} from "./scale-banks-748.js";

describe("scale-banks-748", () => {
  it("covers all 16 digits of every bank without gaps or overlaps", () => {
    for (const bank of [1, 2, 3, 4] as const) {
      const covered: number[] = [];
      for (const field of BANK_748_FIELDS.filter((f) => f.bank === bank)) {
        for (let offset = 0; offset < field.length; offset++) {
          covered.push(field.startDigit + offset);
        }
      }
      expect(covered).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    }
  });

  it("reads MXBusiness-verified parameters across all 4 banks from live XS200 baseline", () => {
    const byCode = (code: string) => {
      const field = BANK_748_FIELDS.find((f) => f.code === code);
      if (!field) {
        throw new Error(`Expected ${code} field in BANK_748_FIELDS`);
      }
      return field;
    };

    expect(readBankFieldValue(DEFAULT_BANKS_748, byCode("CAPF"))).toBe("8");
    expect(readBankFieldValue(DEFAULT_BANKS_748, byCode("PM"))).toBe("2");
    expect(readBankFieldValue(DEFAULT_BANKS_748, byCode("DSM"))).toBe("1");
    expect(readBankFieldValue(DEFAULT_BANKS_748, byCode("DOR"))).toBe("3");
    expect(readBankFieldValue(DEFAULT_BANKS_748, byCode("DPPF"))).toBe("2");
    expect(readBankFieldValue(DEFAULT_BANKS_748, byCode("CSY"))).toBe("02");
    expect(readBankFieldValue(DEFAULT_BANKS_748, byCode("LNR"))).toBe("01");
    expect(readBankFieldValue(DEFAULT_BANKS_748, byCode("CRE"))).toBe("32");
  });

  it("reads and updates verified parameters without mutating other digits", () => {
    const csy = BANK_748_FIELDS.find((f) => f.code === "CSY");
    const cre = BANK_748_FIELDS.find((f) => f.code === "CRE");
    if (!csy || !cre) {
      throw new Error("Expected CSY and CRE fields in BANK_748_FIELDS");
    }

    expect(readBankFieldValue(DEFAULT_BANKS_748, csy)).toBe("02");
    expect(readBankFieldValue(DEFAULT_BANKS_748, cre)).toBe("32");

    const updated = writeBankFieldValue(DEFAULT_BANKS_748, csy, "03");
    expect(readBankFieldValue(updated, csy)).toBe("03");
    expect(updated.bank1).toBe(DEFAULT_BANKS_748.bank1);
    expect(updated.bank3).toBe(DEFAULT_BANKS_748.bank3);
    expect(updated.bank4).toBe(DEFAULT_BANKS_748.bank4);

    const diffs = diffBanks748(DEFAULT_BANKS_748, updated);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]?.field.code).toBe("CSY");
    expect(diffs[0]?.before).toBe("02");
    expect(diffs[0]?.after).toBe("03");
  });

  it("supports alphanumeric bank flags such as CAPF (A-T) and KLMM (K-P)", () => {
    const klmm = BANK_748_FIELDS.find((f) => f.code === "KLMM");
    if (!klmm) {
      throw new Error("Expected KLMM field in BANK_748_FIELDS");
    }
    const updated = writeBankFieldValue(DEFAULT_BANKS_748, klmm, "k");
    expect(readBankFieldValue(updated, klmm)).toBe("K");
  });

  it("writes fields across banks 1, 3, and 4 without mutating sibling banks", () => {
    const bank1Field = BANK_748_FIELDS.find((f) => f.bank === 1);
    const bank3Field = BANK_748_FIELDS.find((f) => f.bank === 3);
    const bank4Field = BANK_748_FIELDS.find((f) => f.bank === 4);
    if (!bank1Field || !bank3Field || !bank4Field) {
      throw new Error("Expected fields in banks 1, 3, and 4");
    }

    const u1 = writeBankFieldValue(DEFAULT_BANKS_748, bank1Field, "1");
    expect(u1.bank2).toBe(DEFAULT_BANKS_748.bank2);
    const u3 = writeBankFieldValue(u1, bank3Field, "1");
    expect(u3.bank4).toBe(DEFAULT_BANKS_748.bank4);
    const u4 = writeBankFieldValue(u3, bank4Field, "1");
    expect(readBankFieldValue(u4, bank4Field)).toHaveLength(bank4Field.length);
  });
});
