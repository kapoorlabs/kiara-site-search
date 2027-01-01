import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";

const root = process.cwd();
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  version: string;
};

describe("VERSION", () => {
  it("matches package.json", () => {
    expect(VERSION).toBe(version);
  });
});

describe("bundled CLIs", () => {
  let tmp: string;

  // Bundle all three CLIs once into tmp/bin/, next to a copy of package.json,
  // so src/version.ts resolves ../package.json the same way it does from dist/.
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), "kiara-cli-version-"));
    buildSync({
      entryPoints: {
        "kiara-index": join(root, "src/cli.ts"),
        "kiara-mcp": join(root, "src/mcp/cli.ts"),
        "kiara-viz": join(root, "src/viz/cli.ts"),
      },
      bundle: true,
      platform: "node",
      format: "esm",
      outdir: join(tmp, "bin"),
      packages: "external",
      logLevel: "silent",
    });
    cpSync(join(root, "package.json"), join(tmp, "package.json"));
    symlinkSync(join(root, "node_modules"), join(tmp, "node_modules"), "junction");
  });

  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it.each(["kiara-index", "kiara-mcp", "kiara-viz"])("%s rejects a missing exclusion", (cli) => {
    const result = spawnSync(process.execPath, [join(tmp, "bin", cli + ".js"), "--exclude"], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Missing value for --exclude");
  });

  it.each([
    ["kiara-index", "--out", "-h"],
    ["kiara-mcp", "--row-pool", "--version"],
    ["kiara-viz", "--title", "--version"],
  ])("%s rejects a flag in place of %s", (cli, flag, next) => {
    const result = spawnSync(process.execPath, [join(tmp, "bin", cli + ".js"), "docs", flag, next], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Missing value for " + flag);
  });

  it.each([
    ["kiara-index", "--title", "Guide"],
    ["kiara-mcp", "--row-pool", "12"],
    ["kiara-viz", "--title", "Guide"],
  ])("%s accepts a value before --version", (cli, flag, value) => {
    const result = spawnSync(process.execPath, [join(tmp, "bin", cli + ".js"), flag, value, "--version"], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(VERSION);
  });

  it("excludes relative paths and warns for missing paths and OKF input", () => {
    const docs = join(tmp, "docs");
    mkdirSync(docs);
    writeFileSync(join(docs, "keep.md"), "# Public page\n\nVisible penguins live here.\n");
    writeFileSync(join(docs, "draft.md"), "# Hidden draft\n\nInvisible wombats live here.\n");
    const index = (...args: string[]) => spawnSync(process.execPath, [join(tmp, "bin", "kiara-index.js"), ...args],
      { cwd: tmp, encoding: "utf8" });
    const result = index("docs", "--exclude", "draft.md", "--exclude", "typo", "--okf", "bundle");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('--exclude "typo" does not exist');
    const output = readFileSync(join(tmp, "search-index.json"), "utf8");
    expect(output).toContain("penguin");
    expect(output).not.toContain("wombat");
    const okf = index("bundle", "--exclude", "keep.md");
    expect(okf.status, okf.stderr).toBe(0);
    expect(okf.stderr).toContain("--exclude has no effect");
  });

  const run = (cli: string, flag: string): string =>
    execFileSync(process.execPath, [join(tmp, "bin", `${cli}.js`), flag], { encoding: "utf8" }).trim();

  it.each(["kiara-index", "kiara-mcp", "kiara-viz"])("%s prints the version for --version and -v", (cli) => {
    expect(run(cli, "--version")).toBe(version);
    expect(run(cli, "-v")).toBe(version);
  });
});
