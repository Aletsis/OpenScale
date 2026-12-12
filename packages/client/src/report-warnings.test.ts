import { describe, expect, it } from "vitest";

import { summarizeReportWarnings } from "./report-warnings.js";

describe("summarizeReportWarnings", () => {
  it("is empty when no report has warnings", () => {
    expect(summarizeReportWarnings([])).toBe("");
    expect(summarizeReportWarnings([{}, { warnings: [] }])).toBe("");
  });

  it("shows the first warning and counts the rest across reports", () => {
    expect(summarizeReportWarnings([{ warnings: ["a"] }])).toBe(" · a");
    expect(summarizeReportWarnings([{}, { warnings: ["a", "b"] }, { warnings: ["c"] }])).toBe(
      " · a (+2)",
    );
  });
});
