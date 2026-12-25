import { existsSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
const C = new URL("./.cache/", import.meta.url).pathname;
mkdirSync(C, { recursive: true });
const sh = (cmd) => execSync(cmd, { stdio: "inherit", cwd: C });
if (!existsSync(C + "k8s/content/en/docs")) {
  sh("git clone --filter=blob:none --no-checkout https://github.com/kubernetes/website.git k8s");
  sh("cd k8s && git sparse-checkout set content/en/docs && git checkout 7420e6bb42351bac86b577b41cf0aa54e28a4e1a");
}
const only = process.argv[2]; // "k8s" fetches just the Kubernetes docs (used by the site build)
if (only !== "k8s" && !existsSync(C + "scifact/corpus.jsonl")) {
  sh("curl -sSL -o scifact.zip https://public.ukp.informatik.tu-darmstadt.de/thakur/BEIR/datasets/scifact.zip && unzip -q -o scifact.zip && rm scifact.zip");
}
console.log("bench data ready in", C);
