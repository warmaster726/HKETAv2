import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeEntities, htmlToText, replaceTags } from "../lib/html-text.mts";

test("tags are replaced once, and stray brackets stay as text", () => {
  assert.equal(replaceTags("<b>Central</b> (<i>Ferry</i>)", ""), "Central (Ferry)");
  assert.equal(replaceTags("a<br>b", " "), "a b");
  assert.equal(replaceTags("a <> b < c", ""), "a <> b < c");
  assert.equal(replaceTags("", " "), "");
});

test("character references are decoded exactly once", () => {
  assert.equal(
    decodeEntities("A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#39;"),
    "A & B <C> \"D\" 'E'",
  );
  assert.equal(decodeEntities("&amp;lt;b&amp;gt; &amp;#39;"), "&lt;b&gt; &#39;");
  assert.equal(decodeEntities("a&nbsp;b&#160;c"), "a b c");
  assert.equal(decodeEntities("&#9999999; &unknown;"), "&#9999999; &unknown;");
});

test("htmlToText reads a fare-table cell", () => {
  assert.equal(htmlToText("<td> <b>Tai&nbsp;Po</b>\n &amp; Fanling </td>"), "Tai Po & Fanling");
});

test("a long run of opening brackets is read in linear time", () => {
  const started = performance.now();
  replaceTags("<".repeat(500_000), "");
  assert.ok(performance.now() - started < 1_000);
});
