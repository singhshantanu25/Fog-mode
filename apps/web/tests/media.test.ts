import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MEDIA } from "@/components/home/real-media";

const root = join(__dirname, "..", "..", "..");
const credits = readFileSync(join(__dirname, "..", "public", "media", "CREDITS.md"), "utf8");
const script = readFileSync(join(root, "scripts", "add-media.sh"), "utf8");

describe("real media files", () => {
  it("every file the site loads has a licence credit and is placed by add-media.sh", () => {
    for (const path of [MEDIA.heroVideo, MEDIA.viaduct, MEDIA.stationClock]) {
      const name = path.replace("/media/", "");
      expect(path.startsWith("/media/")).toBe(true);
      expect(credits).toContain(`| ${name} |`);
      expect(script).toContain(name);
    }
    expect(credits).toContain("https://www.pexels.com/license/");
  });

  it("credits name a Pexels page and author for each file", () => {
    for (const id of ["33496319", "19419456", "33238166"]) {
      expect(credits).toMatch(new RegExp(`https://www\\.pexels\\.com/(video|photo)/[a-z0-9-]+-${id}/`));
      expect(script).toContain(id);
    }
  });
});
