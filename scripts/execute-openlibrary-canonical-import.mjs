#!/usr/bin/env node
import { createReadStream } from "node:fs";
import { readFile, writeFile, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { verifyOpenLibraryPackage } from "./verify-openlibrary-package.mjs";
import { verifyOpenLibraryImportPlan } from "./verify-openlibrary-import-plan.mjs";
import { normalizeOpenLibraryLanguage } from "./openlibrary-science-classifier.mjs";

const { Pool } = pg;
export const EXPECTED_BRANCH = "br-lingering-mud-becn8dmd";
const SOURCE_CODE = "openlibrary";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function rawMd5Uuid(value) {
  const h = createHash("md5").update(value).digest("hex");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20,32);
}
function stableUuid(value) {
  const hex = createHash("md5").update(value).digest("hex").split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  const h = hex.join("");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20,32);
}

export function stableCanonicalId(kind, externalId) {
  const namespaces = { agent:"openlibrary-agent-v1:", work:"openlibrary-work-v1:", edition:"openlibrary-edition-v1:" };
  if (!namespaces[kind] || !/^(OL\d+[AWM])$/.test(String(externalId ?? ""))) {
    throw new Error("Identité Open Library invalide pour un identifiant canonique.");
  }
  return stableUuid(namespaces[kind] + externalId);
}

export function mapPhysicalFormat(value) {
  const format = String(value ?? "").toLowerCase();
  if (/braille/.test(format)) return "braille";
  if (/microform|microfilm|microfiche/.test(format)) return "microform";
  if (/audiobook|audio cassette|audio cd|sound recording/.test(format)) return "audiobook";
  if (/ebook|e-book|electronic|kindle|epub|pdf/.test(format)) return "ebook";
  if (/manuscript|(^|\W)ms($|\W)/.test(format)) return "manuscript";
  if (/paperback|hardcover|hardback|print|ring.bound|spiral.bound|library binding|textbook binding|loose.leaf/.test(format)) return "print";
  return "other";
}

export function canonicalAgentType(value) {
  const raw = value && typeof value === "object" ? (value.key ?? value.type ?? value.name ?? "") : value;
  const key = String(raw ?? "").trim().toLowerCase();
  if (["person", "family", "meeting", "jurisdiction", "other"].includes(key)) return key;
  if (["corporate", "corporate_body", "organization", "organisation", "/type/organization"].includes(key)) return "corporate_body";
  if (["", "/type/author", "/type/person"].includes(key)) return "person";
  return "other";
}

async function* jsonl(path) {
  const lines = createInterface({ input: createReadStream(path, { encoding: "utf8" }), crlfDelay: Infinity });
  let lineNo = 0;
  for await (const line of lines) {
    lineNo += 1;
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line);
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Objet JSON attendu");
      yield item;
    } catch (error) {
      throw new Error("JSONL invalide ligne " + lineNo + " (" + path + "): " + error.message);
    }
  }
}

async function atomicJson(path, value) {
  const temporary = path + ".tmp";
  await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", "utf8");
  await rename(temporary, path);
}

function parseArgs(argv) {
  const args = {
    packageDir: "./openlibrary-import-package",
    planDir: "./openlibrary-import-plan",
    checkpoint: "./openlibrary-canonical-import-checkpoint.json",
    apply: false,
    branchId: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--package-dir") args.packageDir = argv[++i] ?? "";
    else if (arg === "--plan-dir") args.planDir = argv[++i] ?? "";
    else if (arg === "--checkpoint") args.checkpoint = argv[++i] ?? "";
    else if (arg === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (arg === "--apply") args.apply = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error("Argument inconnu : " + arg);
  }
  return args;
}

function verifyCheckpoint(value, planHash) {
  if (!value || value.format !== "nexus-openlibrary-canonical-checkpoint" ||
      value.formatVersion !== 1 || value.plan_sha256 !== planHash ||
      typeof value.import_job_id !== "string" ||
      !Array.isArray(value.completed_batches) ||
      !value.completed_batches.every(Number.isInteger)) {
    throw new Error("Checkpoint invalide ou associé à un autre plan.");
  }
}

function validateIdentity(identity) {
  if (!identity || identity.source_code !== SOURCE_CODE ||
      !["edition", "work", "author"].includes(identity.record_type) ||
      !/^(OL\d+M|OL\d+W|OL\d+A)$/.test(String(identity.external_record_id ?? "")) ||
      !String(identity.external_record_id).endsWith(({edition:"M",work:"W",author:"A"})[identity.record_type]) ||
      !identity.source_record_version) {
    throw new Error("Identité de notice source Open Library invalide.");
  }
  return identity;
}

async function getSourceRecordId(client, identity, sourceSystemId) {
  validateIdentity(identity);
  const r = await client.query(
    "SELECT source_record_id FROM bibliotheque.source_records WHERE source_system_id=$1 AND external_record_id=$2 AND source_record_version=$3",
    [sourceSystemId, identity.external_record_id, identity.source_record_version],
  );
  if (r.rowCount !== 1) throw new Error("Notice source absente: " + identity.external_record_id);
  return r.rows[0].source_record_id;
}

async function findLinkedTarget(client, sourceRecordId, targetColumn) {
  if (!["agent_id", "work_id", "edition_id", "expression_id"].includes(targetColumn)) {
    throw new Error("Colonne de cible de provenance non autorisée.");
  }
  const r = await client.query(
    "SELECT DISTINCT " + targetColumn + " AS target_id FROM bibliotheque.source_record_links WHERE source_record_id=$1 AND " + targetColumn + " IS NOT NULL LIMIT 2",
    [sourceRecordId],
  );
  if (r.rowCount > 1) throw new Error("Plusieurs cibles canoniques du même type pour une notice source.");
  return r.rows[0]?.target_id ?? null;
}

async function insertSourceLink(client, sourceRecordId, targetColumn, targetId, matchMethod="exact", confidence=1) {
  if (!["agent_id", "work_id", "edition_id", "expression_id"].includes(targetColumn) || !targetId) {
    throw new Error("Cible de provenance invalide.");
  }
  await client.query(
    "INSERT INTO bibliotheque.source_record_links (source_record_id," + targetColumn + ",link_type,match_method,confidence) VALUES ($1,$2,'describes',$3,$4) ON CONFLICT DO NOTHING",
    [sourceRecordId, targetId, matchMethod, confidence],
  );
  const check = await client.query(
    "SELECT 1 FROM bibliotheque.source_record_links WHERE source_record_id=$1 AND " + targetColumn + "=$2 AND link_type='describes'",
    [sourceRecordId, targetId],
  );
  if (check.rowCount !== 1) throw new Error("Le lien de provenance n'a pas pu être confirmé.");
}

async function findExistingTargetAcrossVersions(client, sourceSystemId, externalId, targetColumn) {
  if (!["agent_id", "work_id", "edition_id"].includes(targetColumn)) throw new Error("Cible de recherche non autorisée.");
  const aliases = [externalId, "/authors/"+externalId, "/works/"+externalId, "/books/"+externalId];
  const r = await client.query(
    "SELECT DISTINCT srl." + targetColumn + " AS target_id FROM bibliotheque.source_records sr JOIN bibliotheque.source_record_links srl USING(source_record_id) WHERE sr.source_system_id=$1 AND sr.external_record_id=ANY($2::text[]) AND srl." + targetColumn + " IS NOT NULL LIMIT 2",
    [sourceSystemId, aliases],
  );
  if (r.rowCount > 1) throw new Error("Correspondances historiques multiples pour " + externalId + "; revue manuelle requise.");
  return r.rows[0]?.target_id ?? null;
}

async function findLegacyWorkEvidence(client, sourceSystemId, externalId) {
  const r = await client.query(
    "SELECT DISTINCT srl.work_id AS target_id FROM bibliotheque.source_records sr JOIN bibliotheque.source_record_links srl USING(source_record_id) CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(sr.payload->'works')='array' THEN sr.payload->'works' ELSE '[]'::jsonb END) work_ref WHERE sr.source_system_id=$1 AND srl.work_id IS NOT NULL AND upper(regexp_replace(COALESCE(work_ref->>'key',''), '^.*/', ''))=$2 LIMIT 2",
    [sourceSystemId, externalId.toUpperCase()],
  );
  if (r.rowCount > 1) throw new Error("Plusieurs Works historiques correspondent à " + externalId + "; import bloqué pour revue manuelle.");
  return r.rows[0]?.target_id ?? null;
}

export async function findLegacyAgentEvidence(client, sourceSystemId, externalId) {
  // The legacy pilot stored authors in the Edition payload and ordered Work–Agent
  // links by the same author-array position. Match on that position; joining every
  // agent attached to the Work can falsely make a single author ID look ambiguous.
  const r = await client.query(
    `SELECT DISTINCT wa.agent_id AS target_id
     FROM bibliotheque.source_records sr
     JOIN bibliotheque.source_systems ss USING(source_system_id)
     JOIN bibliotheque.source_record_links srl
       ON srl.source_record_id=sr.source_record_id AND srl.work_id IS NOT NULL
     CROSS JOIN LATERAL jsonb_array_elements(
       CASE WHEN jsonb_typeof(sr.payload->'authors')='array'
         THEN sr.payload->'authors' ELSE '[]'::jsonb END
     ) WITH ORDINALITY AS author_ref(value, ordinality)
     JOIN bibliotheque.work_agents wa
       ON wa.work_id=srl.work_id
      AND wa.sequence_no=author_ref.ordinality
      AND wa.role_code='author'
     WHERE ss.source_system_id=$1
       AND upper(regexp_replace(
         COALESCE(author_ref.value->>'key',author_ref.value->'author'->>'key',''),
         '^.*/', ''
       ))=$2
     LIMIT 2`,
    [sourceSystemId, externalId.toUpperCase()],
  );
  if (r.rowCount > 1) throw new Error("Plusieurs Agents historiques correspondent à " + externalId + "; import bloqué pour revue manuelle.");
  return r.rows[0]?.target_id ?? null;
}

async function findIdentifierTarget(client, schemeCode, normalizedValue, targetColumn) {
  if (!["work_id", "edition_id"].includes(targetColumn)) throw new Error("Type de cible d'identifiant interdit.");
  const r = await client.query(
    "SELECT " + targetColumn + " AS target_id FROM bibliotheque.bibliographic_identifiers WHERE scheme_code=$1 AND normalized_value=$2 AND " + targetColumn + " IS NOT NULL LIMIT 2",
    [schemeCode, normalizedValue],
  );
  if (r.rowCount > 1) throw new Error("Identifiant bibliographique ambigu: " + normalizedValue);
  return r.rows[0]?.target_id ?? null;
}

async function insertOlid(client, identity, targetColumn, targetId) {
  if (!["work_id", "edition_id"].includes(targetColumn)) return;
  const value = identity.external_record_id.toUpperCase();
  await client.query(
    "INSERT INTO bibliotheque.bibliographic_identifiers (scheme_code,identifier_value,normalized_value," + targetColumn + ",is_preferred) VALUES ('olid',$1,$2,$3,FALSE) ON CONFLICT (scheme_code,normalized_value) DO NOTHING",
    [identity.external_record_id, value, targetId],
  );
  const existing = await findIdentifierTarget(client, "olid", value, targetColumn);
  if (existing && existing !== targetId) throw new Error("OLID déjà lié à une autre entité; fusion automatique refusée.");
}

async function ensureAgent(client, operation, sourceSystemId) {
  const identity = operation.identity;
  const sourceRecordId = await getSourceRecordId(client, identity, sourceSystemId);
  let agentId = await findLinkedTarget(client, sourceRecordId, "agent_id");
  if (!agentId) agentId = await findExistingTargetAcrossVersions(client, sourceSystemId, identity.external_record_id, "agent_id");
  if (!agentId) agentId = await findLegacyAgentEvidence(client, sourceSystemId, identity.external_record_id);
  if (!agentId) {
    agentId = stableCanonicalId("agent", identity.external_record_id);
    await client.query(
      "INSERT INTO bibliotheque.agents (agent_id,agent_type,record_status) VALUES ($1,$2,'provisional') ON CONFLICT (agent_id) DO NOTHING",
      [agentId, canonicalAgentType(operation.data.agent?.agent_type)],
    );
  }
  for (const name of Array.isArray(operation.data.names) ? operation.data.names : []) {
    const text = String(name.name_text ?? "").trim();
    const normalized = String(name.normalized_name ?? "").trim();
    if (!text || !normalized) continue;
    const type = ["preferred","variant","authorized","transliterated","other"].includes(name.name_type) ? name.name_type : "variant";
    const nameId = stableUuid("openlibrary-agent-name-v1:" + agentId + ":" + type + ":" + normalized);
    await client.query(
      "INSERT INTO bibliotheque.agent_names (agent_name_id,agent_id,name_type,name_text,normalized_name,is_preferred) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
      [nameId, agentId, type, text, normalized, name.is_preferred === true && type === "preferred"],
    );
  }
  await insertSourceLink(client, sourceRecordId, "agent_id", agentId);
  return agentId;
}

async function ensureWork(client, operation, sourceSystemId) {
  const identity = operation.identity;
  const sourceRecordId = await getSourceRecordId(client, identity, sourceSystemId);
  let workId = await findLinkedTarget(client, sourceRecordId, "work_id");
  if (!workId) workId = await findExistingTargetAcrossVersions(client, sourceSystemId, identity.external_record_id, "work_id");
  if (!workId) workId = await findIdentifierTarget(client, "olid", identity.external_record_id.toUpperCase(), "work_id");
  if (!workId) workId = await findLegacyWorkEvidence(client, sourceSystemId, identity.external_record_id);
  if (!workId) {
    workId = stableCanonicalId("work", identity.external_record_id);
    const work = operation.data.work ?? {};
    const workType = ["monograph","collective","reference","series","component","other"].includes(work.work_type) ? work.work_type : "other";
    await client.query(
      "INSERT INTO bibliotheque.works (work_id,work_type,description,record_status) VALUES ($1,$2,$3,'provisional') ON CONFLICT (work_id) DO NOTHING",
      [workId, workType, typeof work.description === "string" ? work.description : null],
    );
  }

  // Match the stable Expression ID used by reconcile-openlibrary-catalogue.mjs.
  const expressionId = rawMd5Uuid("openlibrary-expression-v1:" + workId + ":und");
  await client.query(
    "INSERT INTO bibliotheque.work_expressions (expression_id,work_id,expression_type,record_status) VALUES ($1,$2,'other','provisional') ON CONFLICT (expression_id) DO NOTHING",
    [expressionId, workId],
  );
  for (const title of Array.isArray(operation.data.titles) ? operation.data.titles : []) {
    const titleText = String(title.title_text ?? "").trim();
    const normalized = String(title.normalized_title ?? "").trim();
    if (!titleText || !normalized) continue;
    const titleId = rawMd5Uuid("openlibrary-title-v1:" + expressionId + ":" + normalized);
    await client.query(
      "INSERT INTO bibliotheque.expression_titles (expression_title_id,expression_id,language_code,title_type,title_text,normalized_title,is_preferred,sequence_no) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING",
      [titleId, expressionId, title.language_code ?? null,
        ["preferred","variant","parallel","translated","uniform","other"].includes(title.title_type) ? title.title_type : "preferred",
        titleText, normalized, title.is_preferred === true, Number.isInteger(title.sequence_no) && title.sequence_no > 0 ? title.sequence_no : 1],
    );
  }
  await insertOlid(client, identity, "work_id", workId);
  await insertSourceLink(client, sourceRecordId, "work_id", workId);
  await insertSourceLink(client, sourceRecordId, "expression_id", expressionId);
  return workId;
}

export async function ensureEditionExpressionAssociation(client, { editionId, workId, expressionId }) {
  if (!editionId || !workId || !expressionId) {
    throw new Error("Association Edition–Expression incomplète.");
  }
  await client.query(
    "INSERT INTO bibliotheque.edition_expressions (edition_id,work_id,expression_id) VALUES ($1,$2,$3) ON CONFLICT (edition_id,work_id,expression_id) DO NOTHING",
    [editionId, workId, expressionId],
  );
  const confirmed = await client.query(
    "SELECT 1 FROM bibliotheque.edition_expressions WHERE edition_id=$1 AND work_id=$2 AND expression_id=$3",
    [editionId, workId, expressionId],
  );
  if (confirmed.rowCount !== 1) {
    throw new Error("Association Edition–Expression non confirmée.");
  }
}

export async function findExpressionForEdition(client, workSourceRecordId, editionSourceRecordId, workId) {
  const edition = await client.query(
    "SELECT payload->>'title' AS title, COALESCE(payload->'language_codes',payload->'languages',payload->'raw_payload'->'languages') AS languages FROM bibliotheque.source_records WHERE source_record_id=$1",
    [editionSourceRecordId],
  );
  const rawLanguages = Array.isArray(edition.rows[0]?.languages) ? edition.rows[0].languages : [];
  const languageCodes = [...new Set(rawLanguages
    .map((item) => normalizeOpenLibraryLanguage(typeof item === "string" ? item : String(item?.key ?? "").split("/").pop()))
    .filter(Boolean))];

  // Create a language-specific Expression only when one unambiguous language exists
  // and the language is already present in the controlled reference table.
  if (languageCodes.length === 1) {
    const languageCode = languageCodes[0];
    const available = await client.query(
      "SELECT 1 FROM bibliotheque.languages WHERE code=$1 AND is_active=true",
      [languageCode],
    );
    if (available.rowCount === 1) {
      const expressionId = rawMd5Uuid("openlibrary-expression-v1:" + workId + ":" + languageCode);
      await client.query(
        "INSERT INTO bibliotheque.work_expressions (expression_id,work_id,expression_type,record_status) VALUES ($1,$2,'other','provisional') ON CONFLICT (expression_id) DO NOTHING",
        [expressionId, workId],
      );
      await client.query(
        "INSERT INTO bibliotheque.expression_languages (expression_id,language_code,is_primary,language_role) VALUES ($1,$2,true,'content') ON CONFLICT (expression_id,language_code) DO NOTHING",
        [expressionId, languageCode],
      );
      const title = String(edition.rows[0]?.title ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
      const normalized = title.toLocaleLowerCase("en");
      if (title && normalized) {
        const titleId = rawMd5Uuid("openlibrary-title-v1:" + expressionId + ":" + normalized);
        await client.query(
          "INSERT INTO bibliotheque.expression_titles (expression_title_id,expression_id,language_code,title_type,title_text,normalized_title,is_preferred,sequence_no) VALUES ($1,$2,$3,'preferred',$4,$5,true,1) ON CONFLICT DO NOTHING",
          [titleId, expressionId, languageCode, title, normalized],
        );
      }
      await insertSourceLink(client, workSourceRecordId, "expression_id", expressionId);
      return expressionId;
    }
  }

  if (languageCodes.length) {
    const matching = await client.query(
      "SELECT DISTINCT srl.expression_id FROM bibliotheque.source_record_links srl JOIN bibliotheque.expression_languages el USING(expression_id) JOIN bibliotheque.work_expressions we ON we.expression_id=srl.expression_id AND we.work_id=$2 WHERE srl.source_record_id=$1 AND el.language_code=ANY($3::text[])",
      [workSourceRecordId, workId, languageCodes],
    );
    if (matching.rowCount === 1) return matching.rows[0].expression_id;
    if (matching.rowCount > 1) {
      throw new Error("Plusieurs expressions correspondent aux langues de cette Edition; revue requise.");
    }
  }

  const undetermined = await client.query(
    "SELECT DISTINCT srl.expression_id FROM bibliotheque.source_record_links srl JOIN bibliotheque.work_expressions we ON we.expression_id=srl.expression_id AND we.work_id=$2 WHERE srl.source_record_id=$1 AND NOT EXISTS (SELECT 1 FROM bibliotheque.expression_languages el WHERE el.expression_id=srl.expression_id)",
    [workSourceRecordId, workId],
  );
  if (undetermined.rowCount === 1) return undetermined.rows[0].expression_id;
  if (undetermined.rowCount > 1) {
    throw new Error("Plusieurs expressions sans langue sont liées à ce Work; revue requise.");
  }

  const all = await client.query(
    "SELECT DISTINCT srl.expression_id FROM bibliotheque.source_record_links srl JOIN bibliotheque.work_expressions we ON we.expression_id=srl.expression_id AND we.work_id=$2 WHERE srl.source_record_id=$1",
    [workSourceRecordId, workId],
  );
  if (all.rowCount === 1) return all.rows[0].expression_id;
  throw new Error("Expression canonique introuvable ou ambiguë pour l'Edition.");
}

async function ensureEdition(client, operation, sourceSystemId) {
  const identity = operation.identity;
  const sourceRecordId = await getSourceRecordId(client, identity, sourceSystemId);
  let editionId = await findLinkedTarget(client, sourceRecordId, "edition_id");
  if (!editionId) editionId = await findExistingTargetAcrossVersions(client, sourceSystemId, identity.external_record_id, "edition_id");
  if (!editionId) editionId = await findIdentifierTarget(client, "olid", identity.external_record_id.toUpperCase(), "edition_id");
  if (!editionId) {
    editionId = stableCanonicalId("edition", identity.external_record_id);
    const edition = operation.data.edition ?? {};
    const editionType = ["print","ebook","audiobook","braille","microform","manuscript","other"].includes(edition.edition_type) ? edition.edition_type : "other";
    await client.query(
      "INSERT INTO bibliotheque.editions (edition_id,edition_type,title_statement,edition_statement,publication_place_text,publication_year_from,publication_year_to,publication_date_display,extent_text,physical_details,format_note,record_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'provisional') ON CONFLICT (edition_id) DO NOTHING",
      [editionId, editionType, edition.title_statement ?? null, edition.edition_statement ?? null,
        edition.publication_place_text ?? null,
        Number.isInteger(edition.publication_year_from) ? edition.publication_year_from : null,
        Number.isInteger(edition.publication_year_to) ? edition.publication_year_to : null,
        edition.publication_date_display ?? null, edition.extent_text ?? null,
        edition.physical_details ?? null, edition.format_note ?? null],
    );
  }

  for (const identifier of Array.isArray(operation.data.identifiers) ? operation.data.identifiers : []) {
    const scheme = String(identifier.scheme_code ?? "");
    const value = String(identifier.identifier_value ?? "").trim();
    const normalized = String(identifier.normalized_value ?? "").trim().toUpperCase();
    if (!["olid","isbn"].includes(scheme) || !value || !normalized) continue;
    if (scheme === "olid" && normalized !== identity.external_record_id.toUpperCase()) continue;
    await client.query(
      "INSERT INTO bibliotheque.bibliographic_identifiers (scheme_code,identifier_value,normalized_value,edition_id,is_preferred) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (scheme_code,normalized_value) DO NOTHING",
      [scheme, value, normalized, editionId, identifier.is_preferred === true],
    );
    if (scheme === "isbn") {
      const linked = await client.query(
        "SELECT edition_id,work_id FROM bibliotheque.bibliographic_identifiers WHERE scheme_code=$1 AND normalized_value=$2",
        [scheme, normalized],
      );
      if (linked.rowCount !== 1 || linked.rows[0].edition_id !== editionId || linked.rows[0].work_id !== null) {
        throw new Error("ISBN déjà associé à une autre entité; import interrompu pour revue manuelle: " + normalized);
      }
    }
  }
  await insertOlid(client, identity, "edition_id", editionId);
  await insertSourceLink(client, sourceRecordId, "edition_id", editionId);
  return editionId;
}

async function processSourceUpsert(client, operation, sourceSystemId, jobId, totals) {
  const identity = operation.identity;
  validateIdentity(identity);
  const data = operation.data;
  if (!data || data.canonical_write_allowed !== false ||
      !data.payload || typeof data.payload !== "object" ||
      sha256(JSON.stringify(data.payload)) !== data.payload_sha256 ||
      !["new","review_required"].includes(data.source_status)) {
    throw new Error("Opération source invalide ou empreinte SHA-256 incorrecte.");
  }
  const existing = await client.query(
    "SELECT source_record_id,payload_sha256,record_status FROM bibliotheque.source_records WHERE source_system_id=$1 AND external_record_id=$2 AND source_record_version=$3",
    [sourceSystemId, identity.external_record_id, identity.source_record_version],
  );
  let sourceRecordId, outcome;
  if (existing.rowCount) {
    if (existing.rows[0].payload_sha256 !== data.payload_sha256) {
      throw new Error("Même version Open Library avec deux payloads différents: " + identity.external_record_id);
    }
    sourceRecordId = existing.rows[0].source_record_id;
    outcome = data.source_status === "review_required" || existing.rows[0].record_status === "review_required" ? "review_required" : "skipped";
    totals.source_records_unchanged += 1;
  } else {
    const inserted = await client.query(
      "INSERT INTO bibliotheque.source_records (source_system_id,external_record_id,source_record_version,payload,payload_sha256,record_status) VALUES ($1,$2,$3,$4::jsonb,$5,$6) RETURNING source_record_id",
      [sourceSystemId, identity.external_record_id, identity.source_record_version, JSON.stringify(data.payload), data.payload_sha256,
        data.source_status === "review_required" ? "review_required" : "new"],
    );
    sourceRecordId = inserted.rows[0].source_record_id;
    outcome = data.source_status === "review_required" ? "review_required" : "created";
    if (outcome === "created") totals.source_records_created += 1;
    else totals.review_required += 1;
  }
  await client.query(
    "INSERT INTO bibliotheque.import_records (import_job_id,source_record_id,outcome,processed_at) VALUES ($1,$2,$3,now()) ON CONFLICT (import_job_id,source_record_id) DO UPDATE SET outcome=EXCLUDED.outcome,attempt_count=bibliotheque.import_records.attempt_count+1,processed_at=now()",
    [jobId, sourceRecordId, outcome],
  );
}

async function processOperation(client, operation, sourceSystemId, jobId, totals) {
  switch (operation.operation_type) {
    case "upsert_source_record":
      await processSourceUpsert(client, operation, sourceSystemId, jobId, totals);
      break;
    case "propose_agent":
      await ensureAgent(client, operation, sourceSystemId);
      totals.agents_processed += 1;
      break;
    case "propose_work":
      await ensureWork(client, operation, sourceSystemId);
      totals.works_processed += 1;
      break;
    case "propose_edition":
      await ensureEdition(client, operation, sourceSystemId);
      totals.editions_processed += 1;
      break;
    case "propose_source_record_link": {
      const identity = operation.identity.source;
      const sourceRecordId = await getSourceRecordId(client, identity, sourceSystemId);
      const targetColumn = operation.data.target_kind === "agent" ? "agent_id"
        : operation.data.target_kind === "work" ? "work_id"
        : operation.data.target_kind === "edition" ? "edition_id" : null;
      const targetId = targetColumn ? await findLinkedTarget(client, sourceRecordId, targetColumn) : null;
      if (!targetId) throw new Error("Entité canonique absente pour le lien de provenance.");
      await insertSourceLink(client, sourceRecordId, targetColumn, targetId, operation.data.match_method, operation.data.confidence);
      totals.source_links_processed += 1;
      break;
    }
    case "propose_edition_work_link":
    case "propose_work_agent_link": {
      if (operation.data.sequence_review_required === true) {
        totals.relationships_deferred_for_review += 1;
        break;
      }
      const fromIdentity = operation.identity.from;
      const toIdentity = operation.identity.to;
      const fromSourceId = await getSourceRecordId(client, fromIdentity, sourceSystemId);
      const toSourceId = await getSourceRecordId(client, toIdentity, sourceSystemId);
      if (operation.operation_type === "propose_edition_work_link") {
        const editionId = await findLinkedTarget(client, fromSourceId, "edition_id");
        const workId = await findLinkedTarget(client, toSourceId, "work_id");
        if (!editionId || !workId) throw new Error("Relation Edition–Work sans cibles canoniques.");
        await client.query(
          "INSERT INTO bibliotheque.edition_works (edition_id,work_id,content_role,sequence_no) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [editionId, workId, operation.data.content_role, operation.data.sequence_no],
        );
        const expressionId = await findExpressionForEdition(client, toSourceId, fromSourceId, workId);
        if (!expressionId) throw new Error("Expression canonique absente pour le Work lié à cette Edition.");
        await ensureEditionExpressionAssociation(client, { editionId, workId, expressionId });
        await insertSourceLink(client, fromSourceId, "expression_id", expressionId);
        totals.edition_work_links += 1;
        totals.edition_expression_links += 1;
      } else {
        const workId = await findLinkedTarget(client, fromSourceId, "work_id");
        const agentId = await findLinkedTarget(client, toSourceId, "agent_id");
        if (!workId || !agentId) throw new Error("Relation Work–Auteur sans cibles canoniques.");
        await client.query(
          "INSERT INTO bibliotheque.work_agents (work_id,agent_id,role_code,sequence_no) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [workId, agentId, operation.data.role_code, operation.data.sequence_no],
        );
        totals.work_agent_links += 1;
      }
      break;
    }
    default:
      throw new Error("Opération non prise en charge: " + operation.operation_type);
  }
}

export async function runOpenLibraryCanonicalImport(args) {
  const pkg = await verifyOpenLibraryPackage(args.packageDir);
  const plan = await verifyOpenLibraryImportPlan(args.planDir);
  if (!pkg.valid || !plan.valid) throw new Error("Paquet ou plan non vérifié.");
  const manifestPath = resolve(args.planDir, "plan-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (manifest.schema_mapping?.schema !== "bibliotheque" ||
      manifest.safety?.canonical_write_allowed_in_plan !== false ||
      manifest.transaction_policy?.writes_enabled !== false ||
      manifest.transaction_policy?.requires_separate_approved_executor !== true) {
    throw new Error("Le plan ne respecte pas les garanties de sécurité attendues.");
  }
  const planHash = sha256(await readFile(manifestPath));
  const checkpointPath = resolve(args.checkpoint);
  let checkpoint = null;
  try {
    checkpoint = JSON.parse(await readFile(checkpointPath, "utf8"));
    verifyCheckpoint(checkpoint, planHash);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  if (!args.apply) {
    return {
      mode: "dry-run", verified: true, package_counts: pkg.counts, plan_counts: plan.counts,
      batches: manifest.batches.length,
      source_record_operations: manifest.counts.source_record_upserts,
      canonical_operations: manifest.counts.canonical_candidates,
      provenance_operations: manifest.counts.source_record_link_candidates,
      relationship_operations: manifest.counts.relationship_link_candidates,
      relationship_review_deferred_by_plan: manifest.counts.deferred_relationships,
      database_accessed: false,
    };
  }
  if (args.branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH) {
    throw new Error("Écriture refusée: --target-branch-id et NEXUS_IMPORT_ALLOWED_BRANCH_ID doivent correspondre à la branche Neon de validation autorisée.");
  }
  const connectionString = process.env.DATABASE_IMPORT_URL || process.env.DATABASE_URL_UNPOOLED;
  if (!connectionString) throw new Error("DATABASE_IMPORT_URL (ou DATABASE_URL_UNPOOLED) est requis.");
  const pool = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true }, application_name: "nexus-openlibrary-canonical-importer" });
  const completed = new Set(checkpoint?.completed_batches ?? []);
  let jobId = checkpoint?.import_job_id ?? null;
  const totals = {
    source_records_created: 0, source_records_unchanged: 0, review_required: 0,
    agents_processed: 0, works_processed: 0, editions_processed: 0,
    source_links_processed: 0, edition_work_links: 0, work_agent_links: 0, edition_expression_links: 0,
    relationships_deferred_for_review: 0, batches_committed: 0,
  };
  try {
    const identity = await pool.query(
      "SELECT current_database() AS database_name,current_setting('neon.branch_id',true) AS neon_branch_id,current_user AS role_name,r.rolsuper,r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user",
    );
    const live = identity.rows[0];
    if (live?.database_name !== "neondb" || live?.neon_branch_id !== EXPECTED_BRANCH ||
        live?.role_name !== "bibliotheque_importer" || live?.rolsuper !== false || live?.rolbypassrls !== false) {
      throw new Error("Rôle ou cible refusé: il faut neondb, la branche de validation et bibliotheque_importer sans superuser/BYPASSRLS.");
    }
    const source = await pool.query(
      "SELECT source_system_id FROM bibliotheque.source_systems WHERE source_code=$1 AND is_active=true",
      [SOURCE_CODE],
    );
    if (source.rowCount !== 1) throw new Error("Source Open Library absente ou inactive.");
    const sourceSystemId = source.rows[0].source_system_id;

    if (!jobId) {
      const created = await pool.query(
        "INSERT INTO bibliotheque.import_jobs (source_system_id,job_type,status,parameters,started_at) VALUES ($1,'bulk_dump','running',$2::jsonb,now()) RETURNING import_job_id",
        [sourceSystemId, JSON.stringify({ source:SOURCE_CODE, mode:"canonical-source-and-catalogue-import", plan_sha256:planHash, target_branch_id:EXPECTED_BRANCH })],
      );
      jobId = created.rows[0].import_job_id;
      checkpoint = { format:"nexus-openlibrary-canonical-checkpoint", formatVersion:1, plan_sha256:planHash, import_job_id:jobId, completed_batches:[] };
      await atomicJson(checkpointPath, checkpoint);
    } else {
      const existing = await pool.query(
        "SELECT status FROM bibliotheque.import_jobs WHERE import_job_id=$1 AND source_system_id=$2",
        [jobId, sourceSystemId],
      );
      if (existing.rowCount !== 1 || ["completed","cancelled"].includes(existing.rows[0].status)) {
        throw new Error("Job de reprise absent, terminé ou non compatible.");
      }
      await pool.query("UPDATE bibliotheque.import_jobs SET status='running',completed_at=NULL WHERE import_job_id=$1", [jobId]);
    }

    for (const batch of manifest.batches) {
      if (completed.has(batch.sequence)) continue;
      const operations = [];
      for await (const operation of jsonl(resolve(args.planDir, batch.file))) operations.push(operation);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const operation of operations) await processOperation(client, operation, sourceSystemId, jobId, totals);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
      completed.add(batch.sequence);
      checkpoint.completed_batches = [...completed].sort((a,b) => a-b);
      await atomicJson(checkpointPath, checkpoint);
      totals.batches_committed += 1;
    }

    const counts = await pool.query(
      "SELECT count(*)::bigint AS seen,count(*) FILTER (WHERE outcome='created')::bigint AS created,count(*) FILTER (WHERE outcome='updated')::bigint AS updated,count(*) FILTER (WHERE outcome='skipped')::bigint AS skipped,count(*) FILTER (WHERE outcome='failed')::bigint AS failed FROM bibliotheque.import_records WHERE import_job_id=$1",
      [jobId],
    );
    const row = counts.rows[0];
    await pool.query(
      "UPDATE bibliotheque.import_jobs SET status='completed',completed_at=now(),records_seen=$2,records_created=$3,records_updated=$4,records_skipped=$5,records_failed=$6 WHERE import_job_id=$1",
      [jobId, row.seen, row.created, row.updated, row.skipped, row.failed],
    );
    return { mode:"applied", import_job_id:jobId, database:"neondb", target_branch_id:EXPECTED_BRANCH, role:"bibliotheque_importer", ...totals, resumable:true };
  } catch (error) {
    if (jobId) {
      await pool.query("UPDATE bibliotheque.import_jobs SET status='failed',completed_at=now() WHERE import_job_id=$1", [jobId]).catch(() => {});
    }
    throw error;
  } finally {
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      "Open Library canonical importer (dry-run by default).\n" +
      "Dry-run: node scripts/execute-openlibrary-canonical-import.mjs\n" +
      "Apply: DATABASE_IMPORT_URL=... NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/execute-openlibrary-canonical-import.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "Apply requires the role bibliotheque_importer, checks the live Neon branch and commits one idempotent transaction per batch.\n",
    );
    return;
  }
  const result = await runOpenLibraryCanonicalImport(args);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
