import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPECTED_BRANCH,
  stableCanonicalId,
  mapPhysicalFormat,
  canonicalAgentType,
  ensureEditionExpressionAssociation,
} from "./execute-openlibrary-canonical-import.mjs";

test("canonical IDs are deterministic, typed, and branch-pinned", () => {
  assert.equal(EXPECTED_BRANCH, "br-lingering-mud-becn8dmd");
  const first = stableCanonicalId("work", "OL123W");
  assert.equal(first, stableCanonicalId("work", "OL123W"));
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, stableCanonicalId("edition", "OL123M"));
  assert.notEqual(first, stableCanonicalId("work", "OL124W"));
  assert.throws(() => stableCanonicalId("work", "/works/OL123W"), /Identité Open Library invalide/);
});

test("maps common physical formats to the controlled Edition type", () => {
  assert.equal(mapPhysicalFormat("Paperback"), "print");
  assert.equal(mapPhysicalFormat("Hardcover"), "print");
  assert.equal(mapPhysicalFormat("E-book"), "ebook");
  assert.equal(mapPhysicalFormat("Audio CD"), "audiobook");
  assert.equal(mapPhysicalFormat("Microform"), "microform");
  assert.equal(mapPhysicalFormat("Braille"), "braille");
  assert.equal(mapPhysicalFormat("Unclassified object"), "other");
});

test("maps Open Library author entity types conservatively", () => {
  assert.equal(canonicalAgentType("person"), "person");
  assert.equal(canonicalAgentType("/type/author"), "person");
  assert.equal(canonicalAgentType({ key: "/type/organization" }), "corporate_body");
  assert.equal(canonicalAgentType("family"), "family");
  assert.equal(canonicalAgentType("unexpected"), "other");
});

test("creates idempotent Edition–Expression association and verifies the link", async () => {
  const statements = [];
  const client = {
    async query(sql, params) {
      statements.push({ sql, params });
      return sql.startsWith("SELECT") ? { rowCount: 1, rows: [{ ok: 1 }] } : { rowCount: 1, rows: [] };
    },
  };
  await ensureEditionExpressionAssociation(client, {
    editionId: "00000000-0000-5000-8000-000000000001",
    workId: "00000000-0000-5000-8000-000000000002",
    expressionId: "00000000-0000-5000-8000-000000000003",
  });
  assert.equal(statements.length, 2);
  assert.match(statements[0].sql, /INSERT INTO bibliotheque\.edition_expressions/);
  assert.match(statements[0].sql, /ON CONFLICT \(edition_id,work_id,expression_id\) DO NOTHING/);
  assert.match(statements[1].sql, /SELECT 1 FROM bibliotheque\.edition_expressions/);
});

test("rejects incomplete Edition–Expression associations", async () => {
  await assert.rejects(
    () => ensureEditionExpressionAssociation({ query: async () => ({ rowCount: 1 }) }, {
      editionId: "00000000-0000-5000-8000-000000000001",
      workId: null,
      expressionId: "00000000-0000-5000-8000-000000000003",
    }),
    /Association Edition–Expression incomplète/,
  );
});
