import { describe, expect, it } from "vitest";
import { countUrl } from "../site/analytics.js";

const visit = { path: "/kiara-site-search/", search: "", referrer: "", title: "Kiara", screenWidth: 1280 };

describe("demo analytics", () => {
  it("keeps campaign tags but never the visitor's question or click ids", () => {
    const url = countUrl("kiara", { ...visit, search: "?q=my+secret+question&utm_campaign=launch&utm_source=reddit&rdt_cid=123" })!;
    expect(url).not.toMatch(/secret|rdt_cid/);
    expect(new URL(url).searchParams.get("q")).toBe("?utm_campaign=launch&utm_source=reddit");
  });

  it("marks events and page views differently", () => {
    expect(new URL(countUrl("kiara", { ...visit, path: "copy-install", event: true })!).searchParams.get("e")).toBe("true");
    expect(new URL(countUrl("kiara", visit)!).searchParams.has("e")).toBe(false);
  });

  it("rejects a site code that would change the destination host", () => {
    expect(countUrl("evil.example/x", visit)).toBeNull();
  });
});
