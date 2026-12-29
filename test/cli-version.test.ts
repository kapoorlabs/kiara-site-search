import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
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

describe("cli --version", () => {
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
    symlinkSync(join(root, "node_modules"), join(tmp, "node_modules"));
  });

  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  const run = (cli: string, flag: string): string =>
    execFileSync(process.execPath, [join(tmp, "bin", `${cli}.js`), flag], { encoding: "utf8" }).trim();

  it.each(["kiara-index", "kiara-mcp", "kiara-viz"])("%s prints the version for --version and -v", (cli) => {
    expect(run(cli, "--version")).toBe(version);
    expect(run(cli, "-v")).toBe(version);
  });
});
