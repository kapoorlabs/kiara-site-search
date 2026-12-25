import { execFileSync } from "node:child_process";
import { join } from "node:path";

/** The viz tests render real pages, so build the browser client first. */
export default function setup(): void {
  execFileSync(process.execPath, [join(process.cwd(), "scripts", "build-viewer.mjs")], {
    stdio: "inherit",
  });
}
