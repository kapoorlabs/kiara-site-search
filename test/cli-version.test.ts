import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  version: string;
};

function runBundledCli(entry: string, outRel: string, flag: string): string {
  const tmp = mkdtempSync(join(tmpdir(), "kiara-cli-version-"));
  const outfile = join(tmp, outRel);
  try {
    // The CLIs resolve the version from ../package.json (or ../../) relative to
    // import.meta.url, so reproduce the dist layout next to a copy of package.json.
    buildSync({
      entryPoints: [join(root, entry)],
      bundle: true,
      platform: "node",
      format: "esm",
      outfile,
      packages: "external",
      logLevel: "silent",
    });
    cpSync(join(root, "package.json"), join(tmp, "package.json"));
    symlinkSync(join(root, "node_modules"), join(tmp, "node_modules"));
    return execFileSync(process.execPath, [outfile, flag], { cwd: root, encoding: "utf8" });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

describe("cli --version", () => {
  it("prints the package version for each CLI", () => {
    const cases = [
      { entry: "src/cli.ts", out: "dist/cli.js" },
      { entry: "src/mcp/cli.ts", out: "dist/mcp/cli.js" },
      { entry: "src/viz/cli.ts", out: "dist/viz/cli.js" },
    ];
    for (const c of cases) {
      expect(runBundledCli(c.entry, c.out, "--version").trim()).toBe(version);
      expect(runBundledCli(c.entry, c.out, "-v").trim()).toBe(version);
    }
  }, 120_000);
});
