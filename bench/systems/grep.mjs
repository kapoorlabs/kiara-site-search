import { spawnSync } from "node:child_process";
import { relative } from "node:path";
import { grepTerms } from "../lib/text.mjs";

/** kind: "grep" | "rg". Ranks files by number of lines matching ANY query word (case-insensitive). */
export function grepSystem(kind) {
  let dir;
  return {
    name: kind,
    async setup(ds) { dir = ds.docsDir; return { startupMs: 0 }; },
    async search(text, limit) {
      const terms = grepTerms(text);
      if (terms.length === 0) return { ranked: [], payloadChars: 0 };
      const args = kind === "rg"
        ? ["-i", "-c", "--no-messages", "--glob", "*.md", ...terms.flatMap((t) => ["-e", t]), dir]
        : ["-r", "-i", "-c", "-E", "--include=*.md", terms.join("|"), dir];
      const r = spawnSync(kind, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      const rows = [];
      for (const line of (r.stdout || "").split("\n")) {
        const i = line.lastIndexOf(":");
        if (i < 0) continue;
        const n = Number(line.slice(i + 1));
        if (n > 0) rows.push([relative(dir, line.slice(0, i)).split("\\").join("/"), n]);
      }
      rows.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      return { ranked: rows.slice(0, Math.max(limit, 10)).map((x) => x[0]), payloadChars: (r.stdout || "").length };
    },
    async close() {},
  };
}
