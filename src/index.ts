import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-hexpm-releases";
const VERSION = "0.1.0";
const SUBJECT_KIND = "hexpm.release";

interface Config {
  apiUrl: string;
  packageName: string;
  version?: string;
  query?: string;
  limit: number;
}

interface HexPackageMeta {
  description?: string;
  licenses?: string[];
  links?: Record<string, string>;
  maintainers?: string[];
}

interface HexReleaseSummary {
  version: string;
  url?: string;
  has_docs?: boolean;
  inserted_at?: string;
  updated_at?: string | null;
  retirement?: Record<string, unknown> | null;
}

interface HexPackage {
  name: string;
  latest_version?: string;
  inserted_at?: string;
  updated_at?: string;
  html_url?: string;
  url?: string;
  downloads?: Record<string, number>;
  meta?: HexPackageMeta;
  releases?: HexReleaseSummary[];
}

interface HexRequirement {
  app?: string;
  optional?: boolean;
  requirement?: string;
}

interface HexPublisher {
  url?: string;
  email?: string;
  username?: string;
}

interface HexReleaseDetail extends HexReleaseSummary {
  html_url?: string;
  docs_html_url?: string;
  downloads?: number;
  checksum?: string;
  package_url?: string;
  meta?: Record<string, unknown> & { app?: string; build_tools?: string[] };
  publisher?: HexPublisher | null;
  requirements?: Record<string, HexRequirement>;
}

interface HexRelease {
  package: HexPackage;
  summary: HexReleaseSummary;
  detail?: HexReleaseDetail;
  latest: boolean;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  const packageName = optionalEnv("HEXPM_PACKAGE");
  if (!packageName) throw new Error("HEXPM_PACKAGE is required");
  return {
    apiUrl: normalizeBaseUrl(optionalEnv("HEXPM_API_URL"), "https://hex.pm/api"),
    packageName,
    version: optionalEnv("HEXPM_VERSION"),
    query: optionalEnv("HEXPM_QUERY"),
    limit: readPositiveInt(optionalEnv("HEXPM_LIMIT"), 100, 500),
  };
}

function encodePathSegment(value: string): string {
  return encodeURIComponent(value);
}

function packagePath(packageName: string): string {
  return `/packages/${encodePathSegment(packageName)}`;
}

function releasePath(packageName: string, version: string): string {
  return `${packagePath(packageName)}/releases/${encodePathSegment(version)}`;
}

function releaseSubjectId(packageName: string, version: string): string {
  return `${SUBJECT_KIND}:${packageName}:${version}`;
}

function parseReleaseId(id: string, fallbackPackage: string): { packageName: string; version: string } {
  if (!id.startsWith(`${SUBJECT_KIND}:`)) {
    if (id.trim()) return { packageName: fallbackPackage, version: id.trim() };
    throw new Error(`expected id '${SUBJECT_KIND}:<package>:<version>', got '${id}'`);
  }
  const rest = id.slice(`${SUBJECT_KIND}:`.length);
  const split = rest.lastIndexOf(":");
  if (split < 1 || split === rest.length - 1) throw new Error(`expected id '${SUBJECT_KIND}:<package>:<version>', got '${id}'`);
  return { packageName: rest.slice(0, split), version: rest.slice(split + 1) };
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function isPrerelease(version: string): boolean {
  return /-[0-9A-Za-z.-]+$/.test(version);
}

function versionsFromPackage(pkg: HexPackage, limit = 100): HexRelease[] {
  const releases = (pkg.releases ?? []).slice(0, limit);
  return releases.map((summary) => ({
    package: pkg,
    summary,
    latest: summary.version === pkg.latest_version,
  }));
}

function nativeStatus(item: HexRelease): string {
  if (item.summary.retirement) return "retired";
  if (isPrerelease(item.summary.version)) return "prerelease";
  if (item.latest) return "latest";
  return "released";
}

function statusFromRelease(item: HexRelease): SubjectStatus {
  const status = nativeStatus(item);
  if (status === "retired") return "cancelled";
  if (status === "prerelease") return "in-progress";
  return "done";
}

function priorityFromRelease(item: HexRelease): number | undefined {
  const status = nativeStatus(item);
  if (status === "retired") return 1;
  if (status === "prerelease") return 2;
  if (status === "latest") return 5;
  if (status === "released") return 4;
  return undefined;
}

function labelsFromRelease(item: HexRelease): string[] {
  const detail = item.detail;
  const packageMeta = item.package.meta;
  const releaseMeta = detail?.meta;
  const labels = new Set<string>([item.package.name, item.summary.version, nativeStatus(item)]);
  if (item.summary.has_docs ?? detail?.has_docs) labels.add("has-docs");
  for (const license of packageMeta?.licenses ?? []) labels.add(license);
  for (const maintainer of packageMeta?.maintainers ?? []) labels.add(`maintainer:${maintainer}`);
  for (const tool of releaseMeta?.build_tools ?? []) labels.add(`build:${tool}`);
  if (typeof releaseMeta?.app === "string") labels.add(`app:${releaseMeta.app}`);
  if (detail?.publisher?.username) labels.add(`publisher:${detail.publisher.username}`);
  for (const [name, requirement] of Object.entries(detail?.requirements ?? {})) {
    labels.add(`dep:${requirement.app ?? name}`);
  }
  return [...labels];
}

function releaseUrl(item: HexRelease): string {
  return item.detail?.html_url ?? `https://hex.pm/packages/${encodeURIComponent(item.package.name)}/${encodeURIComponent(item.summary.version)}`;
}

function subjectFromRelease(_config: Config, item: HexRelease, fetchedAt = new Date().toISOString()): Subject {
  const detail = item.detail;
  const packageMeta = item.package.meta;
  const created = toIso(detail?.inserted_at ?? item.summary.inserted_at ?? item.package.inserted_at) ?? fetchedAt;
  const updated = toIso(detail?.updated_at ?? item.summary.updated_at ?? item.package.updated_at) ?? created;
  return {
    id: releaseSubjectId(item.package.name, item.summary.version),
    kind: SUBJECT_KIND,
    title: `Hex.pm package ${item.package.name} ${item.summary.version}`,
    description: packageMeta?.description ?? `Hex.pm release metadata for ${item.package.name} ${item.summary.version}`,
    status: statusFromRelease(item),
    created_at: created,
    updated_at: updated,
    labels: labelsFromRelease(item),
    assignee: detail?.publisher?.username,
    url: releaseUrl(item),
    native_status: nativeStatus(item),
    priority: priorityFromRelease(item),
    custom: {
      package: item.package.name,
      version: item.summary.version,
      latest: item.latest,
      latest_version: item.package.latest_version,
      inserted_at: detail?.inserted_at ?? item.summary.inserted_at,
      updated_at: detail?.updated_at ?? item.summary.updated_at,
      has_docs: item.summary.has_docs ?? detail?.has_docs,
      docs_html_url: detail?.docs_html_url,
      api_url: detail?.url ?? item.summary.url,
      package_url: detail?.package_url ?? item.package.url,
      html_url: detail?.html_url,
      checksum: detail?.checksum,
      downloads: detail?.downloads,
      package_downloads: item.package.downloads,
      retired: Boolean(item.summary.retirement),
      retirement: item.summary.retirement,
      description: packageMeta?.description,
      licenses: packageMeta?.licenses ?? [],
      maintainers: packageMeta?.maintainers ?? [],
      links: packageMeta?.links ?? {},
      release_meta: detail?.meta,
      requirements: detail?.requirements ?? {},
      publisher: detail?.publisher,
    },
  };
}

function matchesFilters(config: Config, item: HexRelease, params: SubjectListParams): boolean {
  const subject = subjectFromRelease(config, item);
  if (config.version && item.summary.version !== config.version) return false;
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = `${subject.title} ${subject.description ?? ""} ${(subject.labels ?? []).join(" ")}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

class HexPmReleasesClient {
  constructor(private readonly config: Config) {}

  async requestJson<T>(path: string): Promise<T> {
    const headers = new Headers();
    headers.set("Accept", "application/json");
    headers.set("User-Agent", `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`);
    const response = await fetch(`${this.config.apiUrl}${path}`, { headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`Hex.pm API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as T;
  }

  async package(packageName = this.config.packageName): Promise<HexPackage> {
    return this.requestJson<HexPackage>(packagePath(packageName));
  }

  async release(packageName: string, version: string): Promise<HexReleaseDetail> {
    return this.requestJson<HexReleaseDetail>(releasePath(packageName, version));
  }

  async list(): Promise<HexRelease[]> {
    const pkg = await this.package();
    return versionsFromPackage(pkg, this.config.limit);
  }

  async get(packageName: string, version: string): Promise<HexRelease> {
    const [pkg, detail] = await Promise.all([this.package(packageName), this.release(packageName, version)]);
    const summary = pkg.releases?.find((release) => release.version === version) ?? detail;
    return { package: pkg, summary, detail, latest: version === pkg.latest_version };
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: HexPmReleasesClient; config: Config } | null = null;
  const runtime = (): { client: HexPmReleasesClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new HexPmReleasesClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const releases = await client.list();
      return {
        subjects: releases.filter((release) => matchesFilters(config, release, params)).map((release) => subjectFromRelease(config, release)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      const parsed = parseReleaseId(params.id, config.packageName);
      return subjectFromRelease(config, await client.get(parsed.packageName, parsed.version));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["released", "latest", "prerelease", "retired"],
        status_dispatch_hints: [
          { native_status: "released", status: "done" },
          { native_status: "latest", status: "done" },
          { native_status: "prerelease", status: "in-progress" },
          { native_status: "retired", status: "cancelled" },
        ],
        custom_fields: ["package", "version", "latest", "latest_version", "inserted_at", "updated_at", "has_docs", "docs_html_url", "api_url", "package_url", "html_url", "checksum", "downloads", "package_downloads", "retired", "retirement", "description", "licenses", "maintainers", "links", "release_meta", "requirements", "publisher"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { HexPmReleasesClient, isPrerelease, labelsFromRelease, matchesFilters, nativeStatus, packagePath, parseReleaseId, priorityFromRelease, releasePath, releaseSubjectId, statusFromRelease, subjectFromRelease, toIso, versionsFromPackage };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Hex.pm package releases subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "HEXPM_PACKAGE", description: "Hex.pm package name, for example ecto.", required: true },
    { name: "HEXPM_API_URL", description: "Optional Hex.pm API base URL. Defaults to https://hex.pm/api.", required: false },
    { name: "HEXPM_VERSION", description: "Optional local package release version filter.", required: false },
    { name: "HEXPM_QUERY", description: "Optional local text query applied to list calls.", required: false },
    { name: "HEXPM_LIMIT", description: "Optional list page size from 1 to 500. Defaults to 100.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
