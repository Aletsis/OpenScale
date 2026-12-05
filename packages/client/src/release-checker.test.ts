import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_GITHUB_REPO,
  ReleaseCheckError,
  buildGitHubLatestReleaseUrl,
  checkLatestGitHubRelease,
  compareSemver,
  isNewerVersion,
  normalizeVersionTag,
  parseSemver,
  pickRecommendedAsset,
} from "./release-checker.js";

describe("release-checker SemVer utilities", () => {
  it("parses valid SemVer 2.0.0 strings with optional v prefix, prerelease, and build metadata", () => {
    expect(parseSemver("0.7.0")).toEqual({
      major: 0,
      minor: 7,
      patch: 0,
      prerelease: [],
      build: null,
    });
    expect(parseSemver("v1.2.3-alpha.1+build.42")).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ["alpha", 1],
      build: "build.42",
    });
    expect(parseSemver("  v2.0.0-rc.10  ")).toEqual({
      major: 2,
      minor: 0,
      patch: 0,
      prerelease: ["rc", 10],
      build: null,
    });
  });

  it("returns null for invalid SemVer strings", () => {
    expect(parseSemver("")).toBeNull();
    expect(parseSemver("1.2")).toBeNull();
    expect(parseSemver("v1.2.3.4")).toBeNull();
    expect(parseSemver("not-a-version")).toBeNull();
    expect(parseSemver("999999999999999999999.0.0")).toBeNull();
  });

  it("compares SemVer versions accurately according to SemVer 2.0.0", () => {
    expect(compareSemver("0.7.0", "0.7.0")).toBe(0);
    expect(compareSemver("v0.7.0", "0.7.0+meta")).toBe(0);
    expect(compareSemver("0.7.0", "0.8.0")).toBe(-1);
    expect(compareSemver("0.8.0", "0.7.0")).toBe(1);
    expect(compareSemver("1.0.0", "2.0.0")).toBe(-1);
    expect(compareSemver("2.0.0", "1.9.9")).toBe(1);
    expect(compareSemver("0.7.1", "0.7.2")).toBe(-1);
    expect(compareSemver("0.7.2", "0.7.1")).toBe(1);

    // Pre-release precedence
    expect(compareSemver("1.0.0-alpha", "1.0.0")).toBe(-1);
    expect(compareSemver("1.0.0", "1.0.0-alpha")).toBe(1);
    expect(compareSemver("1.0.0-alpha.1", "1.0.0-alpha.2")).toBe(-1);
    expect(compareSemver("1.0.0-alpha.2", "1.0.0-alpha.1")).toBe(1);
    expect(compareSemver("1.0.0-1", "1.0.0-alpha")).toBe(-1);
    expect(compareSemver("1.0.0-alpha", "1.0.0-1")).toBe(1);
    expect(compareSemver("1.0.0-alpha", "1.0.0-beta")).toBe(-1);
    expect(compareSemver("1.0.0-beta", "1.0.0-alpha")).toBe(1);
    expect(compareSemver("1.0.0-alpha", "1.0.0-alpha.1")).toBe(-1);
    expect(compareSemver("1.0.0-alpha.1", "1.0.0-alpha")).toBe(1);
    expect(compareSemver("1.0.0-alpha.1", "1.0.0-alpha.1")).toBe(0);
  });

  it("throws ReleaseCheckError when comparing invalid versions", () => {
    expect(() => compareSemver("bad", "1.0.0")).toThrow(ReleaseCheckError);
    expect(() => compareSemver("1.0.0", "bad")).toThrow(ReleaseCheckError);
  });

  it("evaluates isNewerVersion safely", () => {
    expect(isNewerVersion("0.7.0", "0.7.1")).toBe(true);
    expect(isNewerVersion("0.7.0", "v0.8.0")).toBe(true);
    expect(isNewerVersion("0.7.0", "0.7.0")).toBe(false);
    expect(isNewerVersion("0.8.0", "0.7.0")).toBe(false);
    expect(isNewerVersion("invalid", "0.8.0")).toBe(false);
    expect(isNewerVersion("0.7.0", "invalid")).toBe(false);
  });

  it("normalizes version tags and builds GitHub API URLs", () => {
    expect(normalizeVersionTag("v0.8.0")).toBe("0.8.0");
    expect(normalizeVersionTag("V1.0.0")).toBe("1.0.0");
    expect(normalizeVersionTag(" 0.7.0 ")).toBe("0.7.0");
    expect(buildGitHubLatestReleaseUrl()).toBe(
      `https://api.github.com/repos/${DEFAULT_GITHUB_REPO}/releases/latest`,
    );
    expect(buildGitHubLatestReleaseUrl("/owner/repo/")).toBe(
      "https://api.github.com/repos/owner/repo/releases/latest",
    );
  });
});

describe("pickRecommendedAsset", () => {
  const sampleAssets = [
    {
      name: "OpenScale_0.8.0_x64_en-US.msi",
      downloadUrl: "https://github.com/Aletsis/OpenScale/releases/download/v0.8.0/OpenScale.msi",
      size: 12_000_000,
      contentType: "application/x-msi",
    },
    {
      name: "OpenScale_0.8.0_x64-setup.exe",
      downloadUrl: "https://github.com/Aletsis/OpenScale/releases/download/v0.8.0/OpenScale.exe",
      size: 10_000_000,
      contentType: "application/octet-stream",
    },
    {
      name: "OpenScale_0.8.0_amd64.deb",
      downloadUrl: "https://github.com/Aletsis/OpenScale/releases/download/v0.8.0/OpenScale.deb",
      size: 9_000_000,
      contentType: "application/vnd.debian.binary-package",
    },
    {
      name: "OpenScale_0.8.0_amd64.AppImage",
      downloadUrl:
        "https://github.com/Aletsis/OpenScale/releases/download/v0.8.0/OpenScale.AppImage",
      size: 14_000_000,
      contentType: "application/octet-stream",
    },
    {
      name: "OpenScale_0.8.0_universal.dmg",
      downloadUrl: "https://github.com/Aletsis/OpenScale/releases/download/v0.8.0/OpenScale.dmg",
      size: 15_000_000,
      contentType: "application/x-apple-diskimage",
    },
  ];

  it("picks preferred installer per OS", () => {
    expect(pickRecommendedAsset(sampleAssets, "windows")?.name).toBe(
      "OpenScale_0.8.0_x64-setup.exe",
    );
    expect(pickRecommendedAsset(sampleAssets, "macos")?.name).toBe("OpenScale_0.8.0_universal.dmg");
    expect(pickRecommendedAsset(sampleAssets, "darwin")?.name).toBe(
      "OpenScale_0.8.0_universal.dmg",
    );
    expect(pickRecommendedAsset(sampleAssets, "linux")?.name).toBe(
      "OpenScale_0.8.0_amd64.AppImage",
    );
  });

  it("returns null when OS is missing, unknown, or no matching asset exists", () => {
    expect(pickRecommendedAsset(sampleAssets, null)).toBeNull();
    expect(pickRecommendedAsset(sampleAssets, "freebsd")).toBeNull();
    expect(pickRecommendedAsset([], "linux")).toBeNull();
    expect(pickRecommendedAsset(sampleAssets.slice(0, 1), "linux")).toBeNull();
  });
});

describe("checkLatestGitHubRelease", () => {
  it("detects when a newer release is available on GitHub", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          tag_name: "v0.8.0",
          name: "Release v0.8.0",
          body: "## What's Changed\n- New feature",
          html_url: "https://github.com/Aletsis/OpenScale/releases/tag/v0.8.0",
          published_at: "2026-12-05T12:00:00Z",
          prerelease: false,
          draft: false,
          assets: [
            {
              name: "OpenScale_0.8.0_amd64.AppImage",
              browser_download_url:
                "https://github.com/Aletsis/OpenScale/releases/download/v0.8.0/OpenScale.AppImage",
              size: 15_728_640,
              content_type: "application/octet-stream",
            },
            {
              name: "ignored-insecure.exe",
              browser_download_url: "http://insecure.example.com/file.exe",
              size: 100,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await checkLatestGitHubRelease({
      currentVersion: "0.7.0",
      os: "linux",
      fetchImpl: mockFetch,
    });

    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.github.com/repos/Aletsis/OpenScale/releases/latest",
      expect.objectContaining({
        method: "GET",
        headers: { Accept: "application/vnd.github+json" },
      }),
    );
    expect(result.updateAvailable).toBe(true);
    expect(result.currentVersion).toBe("0.7.0");
    expect(result.latestVersion).toBe("0.8.0");
    expect(result.release.tagName).toBe("v0.8.0");
    expect(result.release.assets).toHaveLength(1);
    expect(result.recommendedAsset?.name).toBe("OpenScale_0.8.0_amd64.AppImage");
  });

  it("reports no update when already on latest version or newer", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          tag_name: "v0.7.0",
          html_url: "https://github.com/Aletsis/OpenScale/releases/tag/v0.7.0",
          prerelease: false,
          draft: false,
          assets: [],
        }),
        { status: 200 },
      ),
    );

    const result = await checkLatestGitHubRelease({
      currentVersion: "0.7.0",
      fetchImpl: mockFetch,
    });

    expect(result.updateAvailable).toBe(false);
    expect(result.release.name).toBe("v0.7.0");
    expect(result.release.body).toBe("");
    expect(result.release.publishedAt).toBeNull();
  });

  it("ignores prereleases unless includePrerelease is true", async () => {
    const makeResponse = () =>
      new Response(
        JSON.stringify({
          tag_name: "v0.9.0-beta.1",
          html_url: "https://github.com/Aletsis/OpenScale/releases/tag/v0.9.0-beta.1",
          prerelease: true,
          draft: false,
        }),
        { status: 200 },
      );

    const excluded = await checkLatestGitHubRelease({
      currentVersion: "0.7.0",
      fetchImpl: vi.fn().mockResolvedValue(makeResponse()),
    });
    expect(excluded.updateAvailable).toBe(false);

    const included = await checkLatestGitHubRelease({
      currentVersion: "0.7.0",
      includePrerelease: true,
      fetchImpl: vi.fn().mockResolvedValue(makeResponse()),
    });
    expect(included.updateAvailable).toBe(true);
  });

  it("handles HTTP 404, 403/429 rate limit, 500, network, and invalid JSON errors", async () => {
    await expect(
      checkLatestGitHubRelease({
        currentVersion: "bad-ver",
        fetchImpl: vi.fn(),
      }),
    ).rejects.toMatchObject({ code: "INVALID_VERSION" });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi.fn().mockRejectedValue(new Error("offline")),
      }),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
      }),
    ).rejects.toMatchObject({ code: "NO_RELEASES", status: 404 });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 403 })),
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", status: 403 });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi.fn().mockResolvedValue(new Response(null, { status: 500 })),
      }),
    ).rejects.toMatchObject({ code: "HTTP_ERROR", status: 500 });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi.fn().mockResolvedValue(new Response("not-json", { status: 200 })),
      }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify(null), { status: 200 })),
      }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi
          .fn()
          .mockResolvedValue(
            new Response(JSON.stringify({ html_url: "https://x" }), { status: 200 }),
          ),
      }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi
          .fn()
          .mockResolvedValue(new Response(JSON.stringify({ tag_name: "v1.0.0" }), { status: 200 })),
      }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    await expect(
      checkLatestGitHubRelease({
        currentVersion: "0.7.0",
        fetchImpl: vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              tag_name: "not-semver",
              html_url: "https://github.com/Aletsis/OpenScale/releases/tag/not-semver",
            }),
            { status: 200 },
          ),
        ),
      }),
    ).rejects.toMatchObject({ code: "INVALID_VERSION" });
  });
});
