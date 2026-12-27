import { loadKnowledgeSource } from "../src/okf/source.js";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { htmlTitle, htmlToText } from "../src/html.js";
import { indexDocuments, indexSite, loadSiteDocuments } from "../src/indexer.js";
import { markdownToSections, parseFrontMatter, slugify } from "../src/markdown.js";

const DOC = `---
title: Payments Guide
category: billing
tags: payments, invoices
version: "2.0"
---

# Payments Guide

Intro paragraph about payments and invoices.

## Payment terms

We accept bank transfer and cards. Payment terms are net 30.

## Refunds

Refunds take five business days.
`;

describe("markdown parsing", () => {
  it("parses front matter and strips it from the body", () => {
    const { frontMatter, body } = parseFrontMatter(DOC);
    expect(frontMatter.title).toBe("Payments Guide");
    expect(frontMatter.category).toBe("billing");
    expect(frontMatter.tags).toBe("payments, invoices");
    expect(body).not.toContain("---");
    expect(body).toContain("net 30");
  });

  it("splits sections on h2 headings", () => {
    const { body } = parseFrontMatter(DOC);
    const sections = markdownToSections(body);
    expect(sections).toHaveLength(3);
    expect(sections[0].heading).toBe("");
    expect(sections[0].text).toContain("Intro paragraph");
    expect(sections[1].heading).toBe("Payment terms");
    expect(sections[1].text).toContain("net 30");
  });

  it("slugifies headings into URL anchors", () => {
    expect(slugify("Payment terms!")).toBe("payment-terms");
  });
});

describe("indexDocuments", () => {
  const bundle = indexDocuments(
    [{ path: "guide/payments.md", content: DOC }],
    { baseUrl: "/docs/", fields: [{ name: "version", type: "text" }] },
  );

  it("creates one row per section with structured metadata", () => {
    expect(bundle.rows).toHaveLength(3);
    expect(bundle.rows[0].title).toBe("Payments Guide");
    expect(bundle.rows[0].category).toBe("billing");
    expect(bundle.rows[0].tags).toBe("payments, invoices");
    expect(bundle.fields).toEqual([{ name: "version", type: "text" }]);
  });

  it("builds page URLs with base URL and section anchors", () => {
    expect(bundle.rows[0].url).toBe("/docs/guide/payments");
    expect(bundle.rows[1].url).toBe("/docs/guide/payments#payment-terms");
    expect(bundle.rows[1].section).toBe("Payment terms");
  });

  it("carries declared front-matter fields on rows", () => {
    const row = bundle.rows[1] as Record<string, unknown>;
    expect(row.version).toBe("2.0");
  });

  it("falls back to the h1 title when front matter is missing", () => {
    const bare = indexDocuments([{ path: "x/intro.md", content: "# Hello\n\nWorld body." }]);
    expect(bare.rows[0].title).toBe("Hello");
    expect(bare.rows[0].url).toBe("x/intro");
  });

  it("indexes html pages as a single row", () => {
    const htmlBundle = indexDocuments([
      {
        path: "pages/api.html",
        content:
          "<html><head><title>API</title></head><body><p>REST endpoints and webhooks</p></body></html>",
      },
    ]);
    expect(htmlBundle.rows).toHaveLength(1);
    expect(htmlBundle.rows[0].title).toBe("API");
    expect(htmlBundle.rows[0].text).toContain("REST endpoints");
    expect(htmlBundle.rows[0].url).toBe("pages/api");
  });
});

describe("html helpers", () => {
  it("extracts the title and strips tags", () => {
    const html = "<html><head><title>Docs</title></head><body><h1>Hi</h1><p>Body</p></body></html>";
    expect(htmlTitle(html)).toBe("Docs");
    expect(htmlToText(html)).toBe("Hi Body");
  });
});
describe("directory-scoped gitignore regressions", () => {
  it("matches leading literal closing brackets in nested ignore rules", async () => {
    const root = mkdtempSync(join(tmpdir(), "kiara-ignore-bracket-"));
    try {
      mkdirSync(join(root, "nested"));
      writeFileSync(join(root, ".gitignore"), "*.md\n");
      writeFileSync(join(root, "nested", ".gitignore"), "!*.md\npart[]a].md\n");
      for (const name of ["part].md", "parta.md", "partb.md"]) {
        writeFileSync(join(root, "nested", name), "# Part\n\nContent.\n");
      }
      expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["nested/partb.md"]);
      expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([
        "nested/part].md", "nested/parta.md", "nested/partb.md",
      ]);
      writeFileSync(join(root, "nested", ".gitignore"), "!*.md\npart[!]a].md\n");
      expect((await loadSiteDocuments(root)).map((doc) => doc.path).sort()).toEqual([
        "nested/part].md", "nested/parta.md",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("ignores a BOM-prefixed first rule and permits opting out", async () => {
    const root = mkdtempSync(join(tmpdir(), "kiara-ignore-bom-"));
    try {
      mkdirSync(join(root, "build"));
      writeFileSync(join(root, ".gitignore"), "\uFEFFbuild/\n");
      writeFileSync(join(root, "build", "page.md"), "# Generated\n\nContent.\n");
      writeFileSync(join(root, "keep.md"), "# Keep\n\nContent.\n");
      expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["keep.md"]);
      expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([
        "build/page.md", "keep.md",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mdx", () => {
  it("loads .mdx files and builds extensionless urls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kiara-mdx-"));
    try {
      writeFileSync(join(dir, "install.mdx"), "# Install\n\nRun the frobnicator.\n");
      const documents = await loadSiteDocuments(dir);
      expect(documents.map((document) => document.path)).toEqual(["install.mdx"]);
      const bundle = indexDocuments(documents);
      expect(bundle.rows[0].url).toBe("install");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


const unicodeGitAvailable = spawnSync("git", ["--version"]).status === 0;
it.skipIf(!unicodeGitAvailable)("matches Git wildcard bytes for UTF-8 filenames", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-utf8-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    const names = ["café.md", "cafe.md", "caf😀.md"];
    for (const name of names) writeFileSync(join(root, name), "# Visible unless ignored\n");
    const cases = [
      { rule: "caf??.md", ignored: ["café.md"] },
      { rule: "caf?.md", ignored: ["cafe.md"] },
      { rule: "caf????.md", ignored: ["caf😀.md"] },
      { rule: "café.md", ignored: ["café.md"] },
    ];
    for (const { rule, ignored } of cases) {
      writeFileSync(join(root, ".gitignore"), rule + "\n");
      const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        cwd: root, encoding: "utf8", input: names.join("\0") + "\0",
      });
      expect(git.status).toBe(0);
      expect(git.stdout.split("\0").filter(Boolean)).toEqual(ignored);
      expect((await loadSiteDocuments(root)).map((doc) => doc.path).sort()).toEqual(
        names.filter((name) => !ignored.includes(name)).sort(),
      );
      expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([...names].sort());
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(!unicodeGitAvailable)("honors repository ignoreCase for directory rules and character classes", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-case-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    const docs = join(root, "docs");
    mkdirSync(join(docs, "Build"), { recursive: true });
    const names = ["Build/guide.md", "lower-a.md", "upper-A.md"];
    for (const name of names) writeFileSync(join(docs, name), "# Document\n");
    writeFileSync(join(docs, ".gitignore"), "build/\n*-[[:upper:]].md\n");
    for (const setting of [true, false]) {
      expect(spawnSync("git", ["-C", root, "config", "core.ignoreCase", String(setting)]).status).toBe(0);
      const git = spawnSync("git", ["-C", docs, "-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        encoding: "utf8", input: names.join("\0") + "\0",
      });
      expect(git.status).toBe(0);
      const ignored = git.stdout.split("\0").filter(Boolean);
      expect(ignored.sort()).toEqual((setting ? names : ["upper-A.md"]).slice().sort());
      expect((await loadSiteDocuments(docs)).map((doc) => doc.path).sort()).toEqual(names.filter((name) => !ignored.includes(name)).sort());
      expect((await loadSiteDocuments(docs, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([...names].sort());
    }

    expect(spawnSync("git", ["-C", root, "config", "core.ignoreCase", "true"]).status).toBe(0);
    for (const { rule, ignored } of [
      { rule: String.raw`*-[\A].md`, ignored: [] },
      { rule: "*-[A].md", ignored: [] },
      { rule: String.raw`*-\A.md`, ignored: [] },
      { rule: String.raw`*-[\a].md`, ignored: ["lower-a.md", "upper-A.md"] },
      { rule: "*-[a].md", ignored: ["lower-a.md", "upper-A.md"] },
      { rule: "*-[A-Z].md", ignored: ["lower-a.md", "upper-A.md"] },
      { rule: String.raw`*-\a.md`, ignored: ["lower-a.md", "upper-A.md"] },
    ]) {
      writeFileSync(join(docs, ".gitignore"), rule + "\n");
      const git = spawnSync("git", ["-C", docs, "-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        encoding: "utf8", input: names.join("\0") + "\0",
      });
      expect(git.status).toBe(ignored.length ? 0 : 1);
      expect(git.stdout.split("\0").filter(Boolean)).toEqual(ignored);
      expect((await loadSiteDocuments(docs)).map((doc) => doc.path).sort()).toEqual(names.filter((name) => !ignored.includes(name)).sort());
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it("still applies ignore files when Git is unavailable", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-no-git-"));
  try {
    writeFileSync(join(root, ".gitignore"), "ignored.md\n");
    writeFileSync(join(root, "ignored.md"), "# Ignored\n");
    writeFileSync(join(root, "visible.md"), "# Visible\n");
    vi.stubEnv("PATH", join(root, "no-executables"));
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["visible.md"]);
    expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual(["ignored.md", "visible.md"]);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(!unicodeGitAvailable)("keeps standalone directories case-sensitive despite a global Git setting", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-global-case-"));
  try {
    const config = join(root, "global-config");
    writeFileSync(config, "[core]\n  ignoreCase = true\n");
    vi.stubEnv("GIT_CONFIG_GLOBAL", config);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    const docs = join(root, "standalone");
    mkdirSync(join(docs, "Build"), { recursive: true });
    writeFileSync(join(docs, ".gitignore"), "build/\n");
    writeFileSync(join(docs, "Build", "guide.md"), "# Visible\n");
    const global = spawnSync("git", ["-C", docs, "config", "--type=bool", "--get", "core.ignoreCase"], { encoding: "utf8" });
    expect(global.status).toBe(0);
    expect(global.stdout.trim()).toBe("true");
    expect((await loadSiteDocuments(docs)).map((doc) => doc.path)).toEqual(["Build/guide.md"]);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("warns and keeps inherited rules when a nested ignore file is unreadable", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-unreadable-"));
  const ignoredFile = join(root, "nested", ".gitignore");
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    mkdirSync(join(root, "nested"));
    mkdirSync(join(root, "sibling"));
    writeFileSync(join(root, ".gitignore"), "*.tmp.md\n");
    writeFileSync(ignoredFile, "guide.md\n");
    writeFileSync(join(root, "nested", "guide.md"), "# Nested guide\n");
    writeFileSync(join(root, "nested", "generated.tmp.md"), "# Generated\n");
    writeFileSync(join(root, "sibling", "guide.md"), "# Sibling guide\n");
    chmodSync(ignoredFile, 0);
    expect((await loadSiteDocuments(root)).map((doc) => doc.path).sort()).toEqual(["nested/guide.md", "sibling/guide.md"]);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(ignoredFile));
    warning.mockClear();
    expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([
      "nested/generated.tmp.md", "nested/guide.md", "sibling/guide.md",
    ]);
    expect(warning).not.toHaveBeenCalled();
  } finally {
    chmodSync(ignoredFile, 0o600);
    warning.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
});


describe("directory-scoped gitignore", () => {
  it("inherits rules, permits nested overrides and prunes ignored parents", async () => {
    const root = mkdtempSync(join(tmpdir(), "kiara-ignore-"));
    const files: Record<string, string> = {
      ".gitignore": "# generated\r\nbuild/\r\n/site/\r\n*.md\r\n!keep.md\r\n!nested/\r\n!other/\r\n**/cache/**\r\n!build/rescue.md\r\n",
      "keep.md": "# Keep\n\nVisible.",
      "drop.md": "# Drop",
      "build/rescue.md": "# Still ignored",
      "build/.gitignore": "!rescue.md\n",
      "site/page.html": "<p>Generated</p>",
      "nested/.gitignore": "!*.md\nprivate/\n/root.md\npart[0-9].md\n",
      "nested/good.md": "# Good\n\nVisible.",
      "nested/private/page.md": "# Private\n\nExcluded by the nested directory rule.",
      "nested/root.md": "# Root",
      "nested/part2.md": "# Part",
      "nested/private/a.md": "# Private",
      "nested/deep/root.md": "# Deep\n\nVisible.",
      "nested/cache/a.html": "<p>Cache</p>",
      "nested/site/a.html": "<p>Nested site</p>",
      "other/drop.md": "# Parent rule applies",
      "other/keep.md": "# Keep\n\nVisible.",
      "other/build/a.html": "<p>Build</p>",
      "node_modules/a.md": "# Always skipped",
      ".hidden/a.md": "# Always skipped",
    };
    try {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
      }
      const expected = ["keep.md", "nested/deep/root.md", "nested/good.md", "nested/site/a.html", "other/keep.md"];
      expect((await loadSiteDocuments(root)).map((d) => d.path).sort()).toEqual(expected);
      expect((await loadKnowledgeSource(root)).documents.map((d) => d.path).sort()).toEqual(expected);
      const bundle = await indexSite({ dir: root });
      expect(bundle.rows.some((row) => row.url === "drop")).toBe(false);
      const all = (await loadSiteDocuments(root, undefined, { gitignore: false })).map((d) => d.path);
      expect(all).toContain("build/rescue.md");
      expect(all).toContain("drop.md");
      expect(all).toContain("nested/private/page.md");
      expect(all).not.toContain("node_modules/a.md");
      expect(all).not.toContain(".hidden/a.md");
      const excluded = await loadSiteDocuments(root, undefined, { gitignore: false, exclude: [join(root, "build")] });
      expect(excluded.some((d) => d.path.startsWith("build/"))).toBe(false);
      expect((await loadKnowledgeSource(root, { gitignore: false })).documents.some((d) => d.path === "drop.md")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});


const gitAvailable = spawnSync("git", ["--version"]).status === 0;

it("preserves punctuation class membership in nested ignore rules", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-punct-"));
  try {
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, ".gitignore"), "*.md\n");
    writeFileSync(join(root, "nested", ".gitignore"), "!*.md\npart[[:punct:]].md\n");
    for (const name of ["part!.md", "partA.md"]) {
      writeFileSync(join(root, "nested", name), "# Part\n\nContent.\n");
    }
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["nested/partA.md"]);
    expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([
      "nested/part!.md", "nested/partA.md",
    ]);
    if (gitAvailable) {
      expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
      const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        cwd: root, encoding: "utf8", input: "nested/part!.md\0nested/partA.md\0",
      });
      expect(git.status).toBe(0);
      expect(git.stdout.split("\0").filter(Boolean)).toEqual(["nested/part!.md"]);
    }
    writeFileSync(join(root, "nested", ".gitignore"), "!*.md\npart[![:punct:]].md\n");
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["nested/part!.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!gitAvailable)("matches Git for nested POSIX digit classes", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-class-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, ".gitignore"), "*.md\n");
    writeFileSync(join(root, "nested", ".gitignore"), "!*.md\npart[[:digit:]].md\n");
    for (const name of ["part2.md", "partx.md"]) {
      writeFileSync(join(root, "nested", name), "# Part\n\nContent.\n");
    }
    const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
      cwd: root, encoding: "utf8", input: "nested/part2.md\0nested/partx.md\0",
    });
    expect(git.status).toBe(0);
    expect(git.stdout.split("\0").filter(Boolean)).toEqual(["nested/part2.md"]);
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["nested/partx.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!gitAvailable)("matches Git character-class escapes in nested ignore rules", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-class-escape-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, ".gitignore"), "*.md\n");
    writeFileSync(join(root, "nested", ".gitignore"), "!*.md\npart[\\d].md\n");
    for (const name of ["partd.md", "part2.md"]) {
      writeFileSync(join(root, "nested", name), "# Part\n\nContent.\n");
    }
    const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
      cwd: root, encoding: "utf8", input: "nested/partd.md\0nested/part2.md\0",
    });
    expect(git.status).toBe(0);
    expect(git.stdout.split("\0").filter(Boolean)).toEqual(["nested/partd.md"]);
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["nested/part2.md"]);
    expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([
      "nested/part2.md", "nested/partd.md",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(sep !== "/")("preserves published paths for backslash names while matching native paths", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-backslash-"));
  try {
    mkdirSync(join(root, "vendor"));
    writeFileSync(join(root, "vendor", "docs.md"), "# Excluded\n\nGenerated.\n");
    writeFileSync(join(root, "vendor\\docs.md"), "# Visible\n\nOriginal.\n");
    writeFileSync(join(root, ".gitignore"), "/vendor/docs.md\n");
    expect(await loadSiteDocuments(root)).toEqual([{ path: "vendor/docs.md", content: "# Visible\n\nOriginal.\n" }]);
    expect((await indexSite({ dir: root })).rows.map((row) => row.url)).toEqual(["vendor/docs"]);
    for (const gitignore of [true, false]) {
      if (gitignore) rmSync(join(root, ".gitignore"));
      const documents = await loadSiteDocuments(root, undefined, { gitignore });
      expect(documents).toHaveLength(2);
      expect(documents.every((doc) => doc.path === "vendor/docs.md")).toBe(true);
      expect(documents.map((doc) => doc.content).sort()).toEqual(["# Excluded\n\nGenerated.\n", "# Visible\n\nOriginal.\n"]);
      const bundle = await indexSite({ dir: root, gitignore });
      expect(bundle.rows.map((row) => row.url)).toEqual(["vendor/docs", "vendor/docs"]);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(sep !== "/")("retains draft.md when .gitignore is a symbolic link", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-symlink-"));
  try {
    writeFileSync(join(root, "rules.txt"), "draft.md\n");
    writeFileSync(join(root, "draft.md"), "# Draft\n\nVisible.\n");
    symlinkSync("rules.txt", join(root, ".gitignore"));
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["draft.md"]);
    if (gitAvailable) {
      expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
      const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--", "draft.md"], { cwd: root, encoding: "utf8" });
      expect(git.status).toBe(1);
      expect(git.stdout).toBe("");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!gitAvailable)("matches Git caret negation with a literal closing bracket", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-caret-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, ".gitignore"), "*.md\n");
    const names = ["nested/partb.md", "nested/part].md", "nested/parta.md"];
    for (const name of names) writeFileSync(join(root, name), "# Part\n");
    for (const marker of ["!", "^"]) {
      writeFileSync(join(root, "nested", ".gitignore"), `!*.md\npart[${marker}]a].md\n`);
      const result = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        cwd: root, encoding: "utf8", input: names.join("\0") + "\0",
      });
      expect(result.status).toBe(0);
      expect(result.stdout.split("\0").filter(Boolean)).toEqual(["nested/partb.md"]);
      expect((await loadSiteDocuments(root)).map((doc) => doc.path).sort()).toEqual([
        "nested/part].md", "nested/parta.md",
      ]);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(sep !== "/" || !gitAvailable)("matches Git globstar for a newline in a filename", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-newline-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    mkdirSync(join(root, "generated"));
    const ignored = "generated/line\nbreak.md";
    writeFileSync(join(root, ".gitignore"), "generated/**\n");
    writeFileSync(join(root, ignored), "# Generated\n");
    writeFileSync(join(root, "source.md"), "# Source\n");
    const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
      cwd: root, encoding: "utf8", input: ignored + "\0source.md\0",
    });
    expect(git.status).toBe(0);
    expect(git.stdout.split("\0").filter(Boolean)).toEqual([ignored]);
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["source.md"]);
    expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([ignored, "source.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(sep !== "/" || !gitAvailable)("does not match a directory rule before its final newline", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-directory-newline-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    writeFileSync(join(root, ".gitignore"), "docs/\n");
    const names = ["docs/index.md", "docs\n/index.md"];
    for (const name of names) {
      mkdirSync(join(root, name.slice(0, name.lastIndexOf("/"))), { recursive: true });
      writeFileSync(join(root, name), "# Document\n");
    }
    const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
      cwd: root, encoding: "utf8", input: names.join("\0") + "\0",
    });
    expect(git.status).toBe(0);
    expect(git.stdout.split("\0").filter(Boolean)).toEqual([names[0]]);
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual([names[1]]);
    expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([...names].sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(!gitAvailable)("matches Git for incomplete classes and escaped literal brackets", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-invalid-class-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    const names = ["draft[1.md", "draftn].md", "control.md", "partx.md", "partz.md", "part[.md"];
    for (const name of names) writeFileSync(join(root, name), "# Document\n");
    for (const { rule, ignored } of [
      { rule: "draft[1.md", ignored: [] },
      { rule: "draft\\[1.md", ignored: ["draft[1.md"] },
      { rule: "draft[[:nope:]].md", ignored: [] },
      { rule: "part[[:x].md", ignored: ["partx.md", "part[.md"] },
      { rule: "part[[:x:]].md", ignored: [] },
      { rule: "part[[:alpha:]].md", ignored: ["partx.md", "partz.md"] },
    ]) {
      writeFileSync(join(root, ".gitignore"), rule + "\n");
      const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        cwd: root, encoding: "utf8", input: names.join("\0") + "\0",
      });
      expect(git.status).toBe(ignored.length ? 0 : 1);
      expect(git.stdout.split("\0").filter(Boolean)).toEqual(ignored);
      expect((await loadSiteDocuments(root)).map((doc) => doc.path).sort()).toEqual(names.filter((name) => !ignored.includes(name)).sort());
      expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([...names].sort());
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(sep !== "/" || !gitAvailable)("treats a dangling escape as a non-match", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-dangling-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    const directory = "draft" + String.fromCharCode(92);
    const name = directory + "/guide.md";
    mkdirSync(join(root, directory));
    writeFileSync(join(root, name), "# Document\n");
    for (const { rule, ignored } of [
      { rule: directory, ignored: [] },
      { rule: directory + String.fromCharCode(92), ignored: [name] },
    ]) {
      writeFileSync(join(root, ".gitignore"), rule + "\n");
      const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        cwd: root, encoding: "utf8", input: name + "\0",
      });
      expect(git.status).toBe(ignored.length ? 0 : 1);
      expect(git.stdout.split("\0").filter(Boolean)).toEqual(ignored);
      expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(ignored.length ? [] : [name.replace(/\\/g, "/")]);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(!gitAvailable)("accepts escaped slashes at globstar boundaries", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-escaped-separator-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    const names = ["vendor/generated.md", "vendor/sdk/v1/generated.md", "vendor/sdk/v1/guide.md", "source.md"];
    for (const name of names) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), "# Document\n");
    }
    for (const { rule, ignored } of [
      { rule: "vendor/**/generated.md", ignored: names.slice(0, 2) },
      { rule: String.raw`vendor/**\/generated.md`, ignored: [names[1]] },
      { rule: String.raw`vendor\/**/generated.md`, ignored: names.slice(0, 2) },
    ]) {
      writeFileSync(join(root, ".gitignore"), rule + "\n");
      const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        cwd: root, encoding: "utf8", input: names.join("\0") + "\0",
      });
      expect(git.status).toBe(0);
      expect(git.stdout.split("\0").filter(Boolean)).toEqual(ignored);
      expect((await loadSiteDocuments(root)).map((doc) => doc.path).sort()).toEqual(names.filter((name) => !ignored.includes(name)).sort());
      expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([...names].sort());
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(!gitAvailable)("matches Git for final carriage returns and NUL-terminated patterns", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-line-endings-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    mkdirSync(join(root, "build"));
    const names = ["build/guide.md", "plain.md"];
    for (const name of names) writeFileSync(join(root, name), "# Document\n");
    const cases = [
      {"input": "build/", "ignored": ["build/guide.md"]},
      {"input": "build/\n", "ignored": ["build/guide.md"]},
      {"input": "build/\r", "ignored": ["build/guide.md"]},
      {"input": "build/\r\n", "ignored": ["build/guide.md"]},
      {"input": "build/\r\r", "ignored": []},
      {"input": "build/\r\r\n", "ignored": []},
      {"input": "build/ \r", "ignored": ["build/guide.md"]},
      {"input": "build/\r ", "ignored": []},
      {"input": "build/\u0000suffix", "ignored": ["build/guide.md"]},
      {"input": "build/\u0000suffix\n", "ignored": ["build/guide.md"]},
      {"input": "build/\r\u0000suffix", "ignored": []},
      {"input": "build/\u0000\r", "ignored": ["build/guide.md"]},
      {"input": "build/ \u0000suffix", "ignored": ["build/guide.md"]},
      {"input": "build/\u0000 \r", "ignored": ["build/guide.md"]},
      {"input": "build/\u0000suffix\n!build/", "ignored": []},
      {"input": "\ufeffbuild/\r", "ignored": ["build/guide.md"]},
      {"input": "plain.md\n\ufeffbuild/", "ignored": ["plain.md"]},
    ];
    for (const { input, ignored } of cases) {
      writeFileSync(join(root, ".gitignore"), input);
      const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
        cwd: root, encoding: "utf8", input: names.join("\0") + "\0",
      });
      expect(git.status).toBe(ignored.length ? 0 : 1);
      expect(git.stdout.split("\0").filter(Boolean)).toEqual(ignored);
      expect((await loadSiteDocuments(root)).map((doc) => doc.path).sort()).toEqual(names.filter((name) => !ignored.includes(name)).sort());
      expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path).sort()).toEqual([...names].sort());
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


it.skipIf(!gitAvailable)("preserves raw ignore bytes for valid UTF-8 document names", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-raw-bytes-"));
  try {
    expect(spawnSync("git", ["init", "--quiet", root]).status).toBe(0);
    writeFileSync(join(root, "café.md"), "# Visible unless ignored\n");
    writeFileSync(join(root, ".gitignore"), Buffer.from("6361665bc35d3f2e6d640a", "hex"));
    const git = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"], {
      cwd: root, encoding: "utf8", input: "café.md\0",
    });
    expect(git.status).toBe(0);
    expect(git.stdout.split("\0").filter(Boolean)).toEqual(["café.md"]);
    expect(await loadSiteDocuments(root)).toEqual([]);
    expect((await loadSiteDocuments(root, undefined, { gitignore: false })).map((doc) => doc.path)).toEqual(["café.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(process.platform !== "linux")("prunes a directory with raw non-UTF8 name bytes before recursion", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-raw-entry-"));
  try {
    const raw = Buffer.from([0x62, 0x61, 0x64, 0xff]);
    mkdirSync(Buffer.concat([Buffer.from(root + "/"), raw]));
    writeFileSync(join(root, ".gitignore"), Buffer.concat([raw, Buffer.from("/\n")]));
    writeFileSync(join(root, "keep.md"), "# Keep\n");
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["keep.md"]);
    expect((await indexSite({ dir: root })).rows.map((row) => row.url)).toEqual(["keep"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(process.platform !== "linux")("matches nested file rules through raw non-UTF8 directory paths", async () => {
  const root = mkdtempSync(join(tmpdir(), "kiara-ignore-raw-traversal-"));
  try {
    const directory = Buffer.concat([Buffer.from(root + "/bad"), Buffer.from([0xff])]);
    mkdirSync(directory);
    writeFileSync(Buffer.concat([directory, Buffer.from("/generated.md")]), "# Generated\n");
    writeFileSync(join(root, "keep.md"), "# Keep\n");
    writeFileSync(join(root, ".gitignore"), "*/generated.md\n");
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["keep.md"]);
    expect((await indexSite({ dir: root })).rows.map((row) => row.url)).toEqual(["keep"]);
    const all = await loadSiteDocuments(root, undefined, { gitignore: false });
    expect(all.map((doc) => doc.path).sort()).toEqual(["bad\ufffd/generated.md", "keep.md"]);
    expect(all.find((doc) => doc.path.startsWith("bad"))?.content).toBe("# Generated\n");
    expect((await indexSite({ dir: root, gitignore: false })).rows.map((row) => row.url).sort()).toEqual(["bad\ufffd/generated", "keep"]);
    writeFileSync(join(root, ".gitignore"), "");
    writeFileSync(Buffer.concat([directory, Buffer.from("/.gitignore")]), "generated.md\n");
    expect((await loadSiteDocuments(root)).map((doc) => doc.path)).toEqual(["keep.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
