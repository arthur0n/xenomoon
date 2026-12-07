// The fonts URL is a Google Fonts css2 URL naming the three families the stylesheet uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FONTS_HREF } from "./fonts.js";

void test("FONTS_HREF is a fonts.googleapis.com/css2 URL naming the three families", () => {
  const url = new URL(FONTS_HREF);
  assert.equal(`${url.origin}${url.pathname}`, "https://fonts.googleapis.com/css2");
  const families = url.searchParams.getAll("family").map((f) => f.split(":")[0]);
  assert.deepEqual(families, ["Bricolage Grotesque", "Archivo", "IBM Plex Mono"]);
  assert.equal(url.searchParams.get("display"), "swap");
});
