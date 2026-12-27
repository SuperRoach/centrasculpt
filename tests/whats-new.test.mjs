import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { mountWhatsNew, newerRelease } from "../work/test-build/whats-new.mjs";

test("release comparisons handle two-digit updates, repeat visits and older tabs", () => {
  assert.equal(newerRelease("0.9.10", "0.9.9"), true);
  assert.equal(newerRelease("0.10.0", "0.9.11"), true);
  assert.equal(newerRelease("1.0.0", "1.0.0"), false);
  assert.equal(newerRelease("0.9.8", "0.10.0"), false);
  assert.equal(newerRelease("0.9.8", "unknown"), false);
});

function fixture() {
  const doc = {
    createElement(tag) {
      return {
        tag,
        ownerDocument: doc,
        children: [],
        attrs: {},
        events: {},
        open: false,
        append(...nodes) {
          this.children.push(...nodes);
        },
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        addEventListener(k, v) {
          this.events[k] = v;
        },
      };
    },
  };
  const anchor = {
    ownerDocument: doc,
    after(node) {
      this.next = node;
    },
  };
  return anchor;
}
test("history follows its anchor, starts collapsed and uses native keyboard disclosure", () => {
  const anchor = fixture(),
    panel = mountWhatsNew(anchor, "### Recent\n- New");
  assert.equal(anchor.next, panel);
  assert.equal(panel.tag, "details");
  assert.equal(panel.open, false);
  assert.equal(panel.children[0].tag, "summary");
  assert.equal(panel.children[0].textContent, "What's New");
  let stopped = false;
  panel.events.keydown({
    stopPropagation() {
      stopped = true;
    },
  });
  assert.ok(stopped);
});
test("arbitrary markup stays text and complete long history is focusable", () => {
  const text = "<img src=x onerror=alert(1)>\n" + "older\n".repeat(10000),
    panel = mountWhatsNew(fixture(), text),
    history = panel.children[1];
  assert.equal(history.children[0].textContent, "<img src=x onerror=alert(1)>");
  assert.equal(history.children.length, 10001);
  assert.equal(history.tabIndex, 0);
  assert.equal(history.attrs.role, "region");
  assert.equal(history.attrs["aria-label"], "What's New history");
});
test("build imports one Markdown history in newest-first phase order", () => {
  const source = readFileSync("src/main.ts", "utf8"),
    history = readFileSync("WHATS_NEW.md", "utf8");
  assert.match(source, /import whatsNew from ["']\.\.\/WHATS_NEW.md\?raw["']/);
  assert.match(source, /mountWhatsNew\(document.getElementById\("xr-tips-slot"\)!,\s*whatsNew\);/);
  assert.ok(history.indexOf("Phase 5.4") < history.indexOf("Phase 5.3"));
  assert.ok(history.indexOf("Phase 5.3") < history.indexOf("Phase 5.2"));
  const rendered = mountWhatsNew(fixture(), history).children[1];
  assert.equal(rendered.children[0].tag, "h3");
  assert.equal(
    rendered.children[0].attrs["data-release"],
    JSON.parse(readFileSync("package.json", "utf8")).version,
  );
  assert.equal(rendered.children[0].textContent, history.split("\n")[0].replace(/^###\s+/, ""));
  assert.equal(rendered.children[1].tag, "ul");
});
test("scroll height is bounded with focus styling; existing export controls remain", () => {
  const css = readFileSync("src/style.css", "utf8"),
    ui = readFileSync("src/ui.ts", "utf8");
  assert.match(css, /max-height: 20rem; overflow: auto; white-space: pre-wrap/);
  assert.match(css, /#whats-new summary:focus-visible/);
  for (const id of ["export-format", "export-selected", "export", "export-boolean"])
    assert.ok(ui.includes(`id="${id}"`));
});
