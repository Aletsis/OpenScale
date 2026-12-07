import { describe, expect, it } from "vitest";

import { SUPPORTED_LANGUAGES, initOpenScaleI18n, resources } from "./index.js";

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe("@openscale/i18n", () => {
  it("exposes English and Spanish dictionaries with matching keys", () => {
    expect(SUPPORTED_LANGUAGES).toEqual(["en", "es"]);
    expect(collectLeafKeys(resources.en.translation)).toEqual(
      collectLeafKeys(resources.es.translation),
    );
  });

  it("initializes i18next with defaults and switches languages between en and es", async () => {
    const instance = initOpenScaleI18n();
    expect(instance.isInitialized).toBe(true);
    expect(instance.language).toBe("en");
    expect(instance.options.fallbackLng).toEqual(["en"]);
    expect(instance.options.interpolation?.escapeValue).toBe(false);
    expect(instance.t("nav.catalog")).toBe("PLU Catalog");

    // Calling initOpenScaleI18n again after initialization should not re-initialize or change language
    initOpenScaleI18n("es");
    expect(instance.language).toBe("en");

    await instance.changeLanguage("es");
    expect(instance.t("nav.catalog")).toBe("Catálogo PLU");

    await instance.changeLanguage("en");
    expect(instance.t("scales.discover")).toBe("Discover Scales");
  });
});
