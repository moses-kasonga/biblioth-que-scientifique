import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPECTED_BRANCH,
  SETUP_STATEMENTS,
  APPLY_STATEMENTS,
  PREVIEW_SQL,
} from "./reconcile-openlibrary-catalogue.mjs";

test("reconciliation is pinned to the validation branch", () => {
  assert.equal(EXPECTED_BRANCH, "br-lingering-mud-becn8dmd");
});

test("preparation uses temporary staging tables only", () => {
  assert.ok(SETUP_STATEMENTS.length >= 8);
  for (const statement of SETUP_STATEMENTS) {
    assert.match(statement, /^(CREATE TEMP TABLE|INSERT INTO tmp_ol_language_map)/i);
  }
  assert.ok(SETUP_STATEMENTS.some((statement) => statement.includes("tmp_ol_record_langs")));
  assert.ok(SETUP_STATEMENTS.some((statement) => statement.includes("tmp_ol_work_disciplines")));
  assert.ok(SETUP_STATEMENTS.some((statement) => statement.includes("tmp_ol_edition_expression_candidates")));
  assert.ok(SETUP_STATEMENTS.some((statement) => statement.includes("tmp_ol_edition_olid_candidates")));
  assert.ok(SETUP_STATEMENTS.some((statement) => statement.includes("tmp_ol_work_olid_candidates")));
});

test("canonical reconciliation is insert-only and idempotent", () => {
  assert.ok(APPLY_STATEMENTS.length >= 15);
  assert.ok(APPLY_STATEMENTS.some((statement) => statement.includes("bibliotheque.edition_expressions")));
  assert.ok(APPLY_STATEMENTS.some((statement) => statement.includes("normalized_value, edition_id")));
  assert.ok(APPLY_STATEMENTS.some((statement) => statement.includes("normalized_value, work_id")));
  for (const statement of APPLY_STATEMENTS) {
    assert.match(statement, /INSERT INTO bibliotheque\./i);
    assert.match(statement, /ON CONFLICT/i);
    assert.doesNotMatch(statement, /\b(DELETE|UPDATE|TRUNCATE|DROP|ALTER)\b/i);
  }
});

test("preview exposes coverage metrics before writes", () => {
  for (const column of [
    "works_seen",
    "expression_candidates",
    "language_observations",
    "subject_observations",
    "scientifically_classified_works",
    "publication_type_assignments",
    "edition_expression_candidates",
    "edition_olid_candidates",
    "work_olid_candidates",
  ]) {
    assert.ok(PREVIEW_SQL.includes(column));
  }
});
