import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPECTED_BRANCH,
  SETUP_STATEMENTS,
  PREVIEW_SQL,
  APPLY_STATEMENTS,
  AFTER_SQL,
} from "./reconcile-openlibrary-edition-links.mjs";

test("edition-link backfill is pinned to the validation branch", () => {
  assert.equal(EXPECTED_BRANCH, "br-lingering-mud-becn8dmd");
});

test("all staging objects are temporary and leave canonical tables untouched", () => {
  assert.ok(SETUP_STATEMENTS.length >= 8);
  for (const statement of SETUP_STATEMENTS) {
    assert.match(statement, /^(CREATE TEMP TABLE|INSERT INTO tmp_existing_language_map)/i);
  }
  assert.ok(SETUP_STATEMENTS.some((statement) => statement.includes("tmp_existing_edition_expression_candidates")));
  assert.ok(SETUP_STATEMENTS.some((statement) => statement.includes("tmp_existing_work_olid_candidates")));
});

test("apply only inserts idempotent edition-expression and OLID links", () => {
  assert.equal(APPLY_STATEMENTS.length, 3);
  for (const statement of APPLY_STATEMENTS) {
    assert.match(statement, /^INSERT INTO bibliotheque\./i);
    assert.match(statement, /ON CONFLICT DO NOTHING|ON CONFLICT \(scheme_code, normalized_value\) DO NOTHING/i);
    assert.doesNotMatch(statement, /\b(DELETE|UPDATE|TRUNCATE|DROP|ALTER)\b/i);
  }
});

test("dry-run and after-apply reports expose all backfill counts", () => {
  for (const key of ["edition_expression_candidates", "edition_olid_candidates", "work_olid_candidates"]) {
    assert.ok(PREVIEW_SQL.includes(key));
  }
  for (const key of ["edition_expression_links_after", "edition_olid_identifiers_after", "work_olid_identifiers_after"]) {
    assert.ok(AFTER_SQL.includes(key));
  }
});
