import { describe, expect, it } from "vitest";
import {
  isPrerelease,
  labelsFromRelease,
  matchesFilters,
  nativeStatus,
  packagePath,
  parseReleaseId,
  releasePath,
  releaseSubjectId,
  statusFromRelease,
  subjectFromRelease,
  toIso,
  versionsFromPackage,
} from "./index";

const config = {
  apiUrl: "https://hex.pm/api",
  packageName: "ecto",
  limit: 100,
};

const pkg = {
  name: "ecto",
  latest_version: "3.14.0",
  inserted_at: "2014-05-01T20:05:49.000000Z",
  updated_at: "2026-05-19T16:10:08.201534Z",
  meta: {
    description: "A toolkit for data mapping and language integrated query for Elixir",
    licenses: ["Apache-2.0"],
    links: { GitHub: "https://github.com/elixir-ecto/ecto" },
    maintainers: ["hex"],
  },
  releases: [
    {
      version: "3.14.0",
      url: "https://hex.pm/api/packages/ecto/releases/3.14.0",
      has_docs: true,
      inserted_at: "2026-05-19T16:02:40.684729Z",
      updated_at: null,
      retirement: null,
    },
    {
      version: "3.13.5",
      url: "https://hex.pm/api/packages/ecto/releases/3.13.5",
      has_docs: true,
      inserted_at: "2025-11-09T08:10:52.139053Z",
      updated_at: null,
      retirement: null,
    },
    {
      version: "4.0.0-rc.1",
      url: "https://hex.pm/api/packages/ecto/releases/4.0.0-rc.1",
      has_docs: false,
      inserted_at: "2026-05-29T10:00:00Z",
      updated_at: null,
      retirement: null,
    },
    {
      version: "2.0.0",
      url: "https://hex.pm/api/packages/ecto/releases/2.0.0",
      has_docs: false,
      inserted_at: "2016-09-01T00:00:00Z",
      updated_at: null,
      retirement: { reason: "deprecated", message: "use a newer version" },
    },
  ],
};

const detail = {
  version: "3.13.5",
  url: "https://hex.pm/api/packages/ecto/releases/3.13.5",
  html_url: "https://hex.pm/packages/ecto/3.13.5",
  docs_html_url: "https://hexdocs.pm/ecto/3.13.5/",
  has_docs: true,
  downloads: 2948604,
  inserted_at: "2025-11-09T08:10:52.139053Z",
  updated_at: "2025-11-09T08:10:55.756171Z",
  checksum: "df9efebf70cf94142739ba357499661ef5dbb559ef902b68ea1f3c1fabce36de",
  retirement: null,
  requirements: {
    decimal: { app: "decimal", optional: false, requirement: "~> 2.0" },
    jason: { app: "jason", optional: true, requirement: "~> 1.0" },
  },
  meta: {
    elixir: "~> 1.14",
    app: "ecto",
    build_tools: ["mix"],
  },
  publisher: {
    url: "https://hex.pm/api/users/josevalim",
    email: "jose.valim@gmail.com",
    username: "josevalim",
  },
};

describe("Hex.pm helpers", () => {
  it("builds API paths and parses subject ids", () => {
    expect(packagePath("ecto")).toBe("/packages/ecto");
    expect(releasePath("ecto", "3.13.5")).toBe("/packages/ecto/releases/3.13.5");
    expect(releaseSubjectId("ecto", "3.13.5")).toBe("hexpm.release:ecto:3.13.5");
    expect(parseReleaseId("hexpm.release:ecto:3.13.5", "fallback")).toEqual({ packageName: "ecto", version: "3.13.5" });
    expect(parseReleaseId("3.13.5", "ecto")).toEqual({ packageName: "ecto", version: "3.13.5" });
  });

  it("maps releases to subjects", () => {
    const releases = versionsFromPackage(pkg);
    const latest = releases[0]!;
    const subject = subjectFromRelease(config, latest);

    expect(latest.latest).toBe(true);
    expect(nativeStatus(latest)).toBe("latest");
    expect(statusFromRelease(latest)).toBe("done");
    expect(subject.id).toBe("hexpm.release:ecto:3.14.0");
    expect(subject.kind).toBe("hexpm.release");
    expect(subject.created_at).toBe("2026-05-19T16:02:40.684Z");
    expect(subject.url).toBe("https://hex.pm/packages/ecto/3.14.0");
  });

  it("maps detail metadata", () => {
    const release = { package: pkg, summary: pkg.releases[1]!, detail, latest: false };
    const subject = subjectFromRelease(config, release);

    expect(subject.assignee).toBe("josevalim");
    expect(subject.url).toBe("https://hex.pm/packages/ecto/3.13.5");
    expect(subject.custom?.downloads).toBe(2948604);
    expect(labelsFromRelease(release)).toEqual(["ecto", "3.13.5", "released", "has-docs", "Apache-2.0", "maintainer:hex", "build:mix", "app:ecto", "publisher:josevalim", "dep:decimal", "dep:jason"]);
  });

  it("maps prerelease and retired statuses", () => {
    const releases = versionsFromPackage(pkg);
    const prerelease = releases.find((release) => release.summary.version === "4.0.0-rc.1")!;
    const retired = releases.find((release) => release.summary.version === "2.0.0")!;

    expect(isPrerelease(prerelease.summary.version)).toBe(true);
    expect(nativeStatus(prerelease)).toBe("prerelease");
    expect(statusFromRelease(prerelease)).toBe("in-progress");
    expect(nativeStatus(retired)).toBe("retired");
    expect(statusFromRelease(retired)).toBe("cancelled");
  });

  it("filters by env and list params", () => {
    const releases = versionsFromPackage(pkg);
    expect(releases.filter((release) => matchesFilters({ ...config, version: "3.13.5" }, release, {}))).toHaveLength(1);
    expect(releases.filter((release) => matchesFilters({ ...config, query: "apache" }, release, {}))).toHaveLength(4);
    expect(releases.filter((release) => matchesFilters(config, release, { status: ["in-progress"] }))).toHaveLength(1);
    expect(releases.filter((release) => matchesFilters(config, release, { labels_all: ["ecto", "latest"] }))).toHaveLength(1);
  });

  it("parses timestamps", () => {
    expect(toIso("2026-05-19T16:02:40.684729Z")).toBe("2026-05-19T16:02:40.684Z");
    expect(toIso(null)).toBeUndefined();
  });
});
