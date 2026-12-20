import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPECTED_BRANCH,
  stableCanonicalId,
  mapPhysicalFormat,
  canonicalAgentType,
  ensureEditionExpressionAssociation,
  findExpressionForEdition,
  findLegacyAgentEvidence,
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

test("creates a language-specific Expression only for one recognized, controlled language", async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("SELECT payload->>'title'")) {
        return { rowCount: 1, rows: [{ title: "Introduction to Physics", languages: [{ key: "/languages/eng" }] }] };
      }
      if (sql.includes("SELECT 1 FROM bibliotheque.languages")) return { rowCount: 1, rows: [{ ok: 1 }] };
      if (sql.includes("SELECT 1 FROM bibliotheque.source_record_links")) return { rowCount: 1, rows: [{ ok: 1 }] };
      return { rowCount: 1, rows: [] };
    },
  };
  const expressionId = await findExpressionForEdition(
    client,
    "source-work-id",
    "source-edition-id",
    "00000000-0000-5000-8000-000000000002",
  );
  assert.match(expressionId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.ok(calls.some(x => x.sql.includes("INSERT INTO bibliotheque.expression_languages") && x.params[1] === "en"));
  assert.ok(calls.some(x => x.sql.includes("INSERT INTO bibliotheque.expression_titles") && x.params[3] === "Introduction to Physics"));
});

test("does not guess one language for multilingual Editions", async () => {
  const undeterminedExpressionId = "00000000-0000-5000-8000-000000000099";
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes("SELECT payload->>'title'")) {
        return { rowCount: 1, rows: [{ title: "Parallel text", languages: [{ key: "/languages/eng" }, { key: "/languages/fre" }] }] };
      }
      if (sql.includes("NOT EXISTS (SELECT 1 FROM bibliotheque.expression_languages")) {
        return { rowCount: 1, rows: [{ expression_id: undeterminedExpressionId }] };
      }
      if (sql.includes("SELECT DISTINCT srl.expression_id") && sql.includes("expression_languages")) {
        return { rowCount: 0, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  };
  const actual = await findExpressionForEdition(client, "work-source", "edition-source", "work-id");
  assert.equal(actual, undeterminedExpressionId);
  assert.equal(calls.some(x => x.includes("INSERT INTO bibliotheque.expression_languages")), false);
});

test("reads normalized language_codes emitted by the dump scanner", async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("SELECT payload->>'title'")) {
        return { rowCount: 1, rows: [{ title: "Physics foundations", languages: ["en"] }] };
      }
      if (sql.includes("SELECT 1 FROM bibliotheque.languages")) return { rowCount: 1, rows: [{ ok: 1 }] };
      if (sql.includes("SELECT 1 FROM bibliotheque.source_record_links")) return { rowCount: 1, rows: [{ ok: 1 }] };
      return { rowCount: 1, rows: [] };
    },
  };
  await findExpressionForEdition(
    client,
    "source-work-id",
    "source-edition-id",
    "00000000-0000-5000-8000-000000000004",
  );
  assert.ok(calls.some(x => x.sql.includes("INSERT INTO bibliotheque.expression_languages") && x.params[1] === "en"));
});

test("matches legacy Open Library authors by their source-array sequence", async () => {
  let captured;
  const client = {
    async query(sql, params) {
      captured = { sql, params };
      return { rowCount: 1, rows: [{ target_id: "legacy-agent-id" }] };
    },
  };
  const actual = await findLegacyAgentEvidence(client, "openlibrary-source-id", "OL123A");
  assert.equal(actual, "legacy-agent-id");
  assert.deepEqual(captured.params, ["openlibrary-source-id", "OL123A"]);
  assert.match(captured.sql, /WITH ORDINALITY/);
  assert.match(captured.sql, /wa\.sequence_no=author_ref\.ordinality/);
  assert.match(captured.sql, /srl\.work_id IS NOT NULL/);
  assert.match(captured.sql, /wa\.role_code='author'/);
  assert.match(captured.sql, /ss\.source_system_id=\$1/);
  assert.doesNotMatch(captured.sql, /ss\.source_code=\$1/);
});
