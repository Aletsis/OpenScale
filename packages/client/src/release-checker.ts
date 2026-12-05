/**
 * GitHub Release detection and Semantic Versioning (SemVer 2.0.0) comparison utilities.
 */

export const DEFAULT_GITHUB_REPO = "Aletsis/OpenScale";

export type ReleaseCheckErrorCode =
  | "INVALID_VERSION"
  | "NETWORK_ERROR"
  | "HTTP_ERROR"
  | "RATE_LIMITED"
  | "NO_RELEASES"
  | "INVALID_RESPONSE";

export class ReleaseCheckError extends Error {
  readonly code: ReleaseCheckErrorCode;
  readonly status?: number;

  constructor(code: ReleaseCheckErrorCode, message: string, status?: number) {
    super(message);
    this.name = "ReleaseCheckError";
    this.code = code;
    this.status = status;
  }
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<number | string>;
  build: string | null;
}

export interface ReleaseAsset {
  name: string;
  downloadUrl: string;
  size: number;
  contentType: string | null;
}

export interface GitHubReleaseInfo {
  tagName: string;
  version: string;
  name: string;
  body: string;
  htmlUrl: string;
  publishedAt: string | null;
  prerelease: boolean;
  draft: boolean;
  assets: ReleaseAsset[];
}

export interface ReleaseCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  release: GitHubReleaseInfo;
  recommendedAsset: ReleaseAsset | null;
  checkedAt: string;
}

export interface CheckGitHubReleaseOptions {
  currentVersion: string;
  repo?: string;
  os?: string | null;
  includePrerelease?: boolean;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

const SEMVER_REGEX =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/**
 * Parses a SemVer 2.0.0 string (with optional leading `v`).
 * Returns `null` if the string is not a valid semantic version.
 */
export function parseSemver(raw: string): ParsedSemver | null {
  const trimmed = raw.trim();
  const match = SEMVER_REGEX.exec(trimmed);
  if (!match) {
    return null;
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  const prereleaseRaw = match[4];
  const prerelease: Array<number | string> = prereleaseRaw
    ? prereleaseRaw.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : [];

  return {
    major,
    minor,
    patch,
    prerelease,
    build: match[5] ?? null,
  };
}

/**
 * Compares two SemVer 2.0.0 version strings.
 * Returns `-1` if `a < b`, `0` if `a == b`, or `1` if `a > b`.
 * Throws `ReleaseCheckError(INVALID_VERSION)` if either string is invalid.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const parsedA = parseSemver(a);
  if (!parsedA) {
    throw new ReleaseCheckError("INVALID_VERSION", `Invalid semantic version: "${a}"`);
  }
  const parsedB = parseSemver(b);
  if (!parsedB) {
    throw new ReleaseCheckError("INVALID_VERSION", `Invalid semantic version: "${b}"`);
  }

  if (parsedA.major !== parsedB.major) {
    return parsedA.major < parsedB.major ? -1 : 1;
  }
  if (parsedA.minor !== parsedB.minor) {
    return parsedA.minor < parsedB.minor ? -1 : 1;
  }
  if (parsedA.patch !== parsedB.patch) {
    return parsedA.patch < parsedB.patch ? -1 : 1;
  }

  const aPre = parsedA.prerelease;
  const bPre = parsedB.prerelease;

  // SemVer 2.0.0 §11.3: Normal version has higher precedence than a pre-release version.
  if (aPre.length === 0 && bPre.length === 0) {
    return 0;
  }
  if (aPre.length === 0) {
    return 1;
  }
  if (bPre.length === 0) {
    return -1;
  }

  const len = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    const idA = aPre[i];
    const idB = bPre[i];
    if (idA === idB) {
      continue;
    }
    const aIsNum = typeof idA === "number";
    const bIsNum = typeof idB === "number";
    if (aIsNum && bIsNum) {
      return idA < idB ? -1 : 1;
    }
    // SemVer 2.0.0 §11.4.3: Numeric identifiers always have lower precedence than non-numeric.
    if (aIsNum && !bIsNum) {
      return -1;
    }
    if (!aIsNum && bIsNum) {
      return 1;
    }
    return String(idA) < String(idB) ? -1 : 1;
  }

  if (aPre.length !== bPre.length) {
    return aPre.length < bPre.length ? -1 : 1;
  }
  return 0;
}

/**
 * Returns `true` when `candidateVersion` is strictly newer than `currentVersion`.
 * Returns `false` if either version is invalid.
 */
export function isNewerVersion(currentVersion: string, candidateVersion: string): boolean {
  const parsedCurrent = parseSemver(currentVersion);
  const parsedCandidate = parseSemver(candidateVersion);
  if (!parsedCurrent || !parsedCandidate) {
    return false;
  }
  return compareSemver(currentVersion, candidateVersion) === -1;
}

/**
 * Strips an optional leading `v` from a version tag (e.g. `v0.8.0` -> `0.8.0`).
 */
export function normalizeVersionTag(tag: string): string {
  return tag.trim().replace(/^v/i, "");
}

/**
 * Builds the GitHub API URL for fetching the latest release of a repository.
 */
export function buildGitHubLatestReleaseUrl(repo: string = DEFAULT_GITHUB_REPO): string {
  const cleanRepo = repo.trim().replace(/^\/+|\/+$/g, "");
  return `https://api.github.com/repos/${cleanRepo}/releases/latest`;
}

/**
 * Picks the most suitable installer asset for the given OS name (`windows`, `macos`, `linux`).
 */
export function pickRecommendedAsset(
  assets: ReleaseAsset[],
  os?: string | null,
): ReleaseAsset | null {
  if (!os || assets.length === 0) {
    return null;
  }

  const normalizedOs = os.trim().toLowerCase();
  let preferredExtensions: string[];

  if (normalizedOs.includes("mac") || normalizedOs.includes("darwin")) {
    preferredExtensions = [".dmg", ".app.tar.gz"];
  } else if (normalizedOs.startsWith("win")) {
    preferredExtensions = [".exe", ".msi"];
  } else if (normalizedOs.includes("linux")) {
    preferredExtensions = [".appimage", ".deb", ".rpm"];
  } else {
    return null;
  }

  for (const ext of preferredExtensions) {
    const found = assets.find((asset) => asset.name.toLowerCase().endsWith(ext));
    if (found) {
      return found;
    }
  }

  return null;
}

interface RawGitHubAsset {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
  content_type?: unknown;
}

interface RawGitHubRelease {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  prerelease?: unknown;
  draft?: unknown;
  assets?: unknown;
}

function parseGitHubReleasePayload(payload: unknown): GitHubReleaseInfo {
  if (!payload || typeof payload !== "object") {
    throw new ReleaseCheckError("INVALID_RESPONSE", "GitHub release response is not a JSON object");
  }

  const raw = payload as RawGitHubRelease;
  if (typeof raw.tag_name !== "string" || raw.tag_name.trim().length === 0) {
    throw new ReleaseCheckError("INVALID_RESPONSE", "GitHub release response is missing tag_name");
  }
  if (typeof raw.html_url !== "string" || raw.html_url.trim().length === 0) {
    throw new ReleaseCheckError("INVALID_RESPONSE", "GitHub release response is missing html_url");
  }

  const tagName = raw.tag_name.trim();
  const version = normalizeVersionTag(tagName);
  if (!parseSemver(version)) {
    throw new ReleaseCheckError(
      "INVALID_VERSION",
      `Latest GitHub release tag "${tagName}" is not a valid semantic version`,
    );
  }

  const assets: ReleaseAsset[] = Array.isArray(raw.assets)
    ? (raw.assets as RawGitHubAsset[])
        .filter((item): item is RawGitHubAsset & { name: string; browser_download_url: string } =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof item.name === "string" &&
              typeof item.browser_download_url === "string" &&
              item.browser_download_url.startsWith("https://"),
          ),
        )
        .map((item) => ({
          name: item.name,
          downloadUrl: item.browser_download_url,
          size: typeof item.size === "number" && Number.isFinite(item.size) ? item.size : 0,
          contentType: typeof item.content_type === "string" ? item.content_type : null,
        }))
    : [];

  return {
    tagName,
    version,
    name: typeof raw.name === "string" && raw.name.trim().length > 0 ? raw.name.trim() : tagName,
    body: typeof raw.body === "string" ? raw.body.trim() : "",
    htmlUrl: raw.html_url.trim(),
    publishedAt: typeof raw.published_at === "string" ? raw.published_at : null,
    prerelease: raw.prerelease === true,
    draft: raw.draft === true,
    assets,
  };
}

/**
 * Checks GitHub Releases API for the latest published version of OpenScale
 * and compares it against `currentVersion`.
 */
export async function checkLatestGitHubRelease(
  options: CheckGitHubReleaseOptions,
): Promise<ReleaseCheckResult> {
  const currentVersion = normalizeVersionTag(options.currentVersion);
  if (!parseSemver(currentVersion)) {
    throw new ReleaseCheckError(
      "INVALID_VERSION",
      `Invalid current application version: "${options.currentVersion}"`,
    );
  }

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const url = buildGitHubLatestReleaseUrl(options.repo ?? DEFAULT_GITHUB_REPO);

  let response: Response;
  try {
    response = await fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
      },
      signal: options.signal,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ReleaseCheckError("NETWORK_ERROR", `Failed to reach GitHub API: ${message}`);
  }

  if (response.status === 404) {
    throw new ReleaseCheckError(
      "NO_RELEASES",
      "No published GitHub releases found for this repository",
      404,
    );
  }
  if (response.status === 403 || response.status === 429) {
    throw new ReleaseCheckError(
      "RATE_LIMITED",
      `GitHub API rate limit exceeded (HTTP ${response.status})`,
      response.status,
    );
  }
  if (!response.ok) {
    throw new ReleaseCheckError(
      "HTTP_ERROR",
      `GitHub API responded with HTTP ${response.status}`,
      response.status,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ReleaseCheckError("INVALID_RESPONSE", `Failed to parse GitHub JSON: ${message}`);
  }

  const release = parseGitHubReleasePayload(payload);
  const eligible = !release.draft && (options.includePrerelease === true || !release.prerelease);
  const updateAvailable = eligible && isNewerVersion(currentVersion, release.version);

  return {
    currentVersion,
    latestVersion: release.version,
    updateAvailable,
    release,
    recommendedAsset: pickRecommendedAsset(release.assets, options.os),
    checkedAt: new Date().toISOString(),
  };
}
