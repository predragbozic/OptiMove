import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Phase 4 of the Builder additions: a cover image URL field on the Builder's
// own "Create program" form. builder-view.js's own import chain touches
// `document` at module scope (same reasoning as other app.js-adjacent files
// in this suite - see athlete-mobile-navigation.test.mjs's header comment),
// so this is checked via source-pattern-guard over the raw file text.
function readSource(relativePath) {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

const builderViewSource = readSource("../builder-view.js");

// The window covers the create form (it grew with the template type choice).
function sliceFunction(source, name, windowSize = 6500) {
  const marker = source.includes(`function ${name}(`) ? `function ${name}(` : `export function ${name}(`;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `${name} must exist`);
  return source.slice(start, start + windowSize);
}

test("the shared cover field includes an external URL and enables the file input only when storage is configured", () => {
  const body = sliceFunction(builderViewSource, "renderProgramCoverField", 1100);
  assert.match(body, /name="coverImageUrl" type="url"/);
  assert.match(body, /available \? .*<input type="file"/);
});

test("the cover field is displayed for Program and Template, and omitted for Weekly", () => {
  const body = sliceFunction(builderViewSource, "renderBuilderInner");
  assert.match(body, /isWeekly \? "" : .*renderProgramCoverField/);
});

test("the cover field is rendered inside the existing create form", () => {
  const body = sliceFunction(builderViewSource, "renderBuilderInner");
  const formStart = body.indexOf('data-builder-form="create"');
  const fieldIndex = body.indexOf("renderProgramCoverField", formStart);
  const formEnd = body.indexOf("</form>", formStart);
  assert.ok(formStart >= 0 && fieldIndex > formStart && fieldIndex < formEnd);
});
