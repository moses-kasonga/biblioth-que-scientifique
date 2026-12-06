#!/usr/bin/env node
import pg from "pg";
import { pathToFileURL } from "node:url";

const { Pool } = pg;
export const EXPECTED_BRANCH = "br-lingering-mud-becn8dmd";

export const SETUP_STATEMENTS = [
  "CREATE TEMP TABLE tmp_existing_source_work ON COMMIT DROP AS\nSELECT DISTINCT sr.source_record_id, sr.external_record_id, sr.payload, e.edition_id, ew.work_id\nFROM bibliotheque.source_records sr\nJOIN bibliotheque.source_systems ss\n  ON ss.source_system_id=sr.source_system_id AND ss.source_code='openlibrary'\nJOIN bibliotheque.source_record_links srl\n  ON srl.source_record_id=sr.source_record_id AND srl.edition_id IS NOT NULL\nJOIN bibliotheque.editions e ON e.edition_id=srl.edition_id\nJOIN bibliotheque.edition_works ew ON ew.edition_id=e.edition_id\nWHERE sr.record_status <> 'rejected'",
  "CREATE TEMP TABLE tmp_existing_language_map (\n  raw_code text PRIMARY KEY,\n  language_code text NOT NULL\n) ON COMMIT DROP",
  "INSERT INTO tmp_existing_language_map (raw_code, language_code) VALUES\n('eng','en'),('spa','es'),('cmn','zh'),('chi','zh'),('zho','zh'),\n('jpn','ja'),('ger','de'),('deu','de'),('fre','fr'),('fra','fr'),('rus','ru'),\n('por','pt'),('ita','it'),('ind','id'),('gre','el'),('ell','el'),\n('hun','hu'),('vie','vi'),('tha','th'),('pol','pl'),('afr','af'),('urd','ur'),\n('gle','ga'),('ara','ar'),('dut','nl'),('nld','nl'),('kor','ko'),\n('arm','hy'),('hye','hy'),('tam','ta'),('cze','cs'),('ces','cs'),\n('hrv','hr'),('cat','ca'),('guj','gu'),('wel','cy'),('cym','cy'),('tur','tr'),\n('swe','sv'),('dan','da'),('nor','no'),('fin','fi'),('ukr','uk'),('bul','bg'),\n('rum','ro'),('ron','ro'),('srp','sr'),('slv','sl'),('slk','sk'),('est','et'),\n('lav','lv'),('lit','lt'),('ice','is'),('isl','is'),('lat','la'),('grc','grc'),\n('san','sa'),('nep','ne'),('swa','sw'),('amh','am'),('som','so'),('mya','my'),\n('bur','my'),('khm','km'),('lao','lo'),('kan','kn'),('mal','ml'),('mar','mr'),\n('pan','pa'),('yid','yi')\nON CONFLICT (raw_code) DO NOTHING",
  "CREATE TEMP TABLE tmp_existing_record_languages ON COMMIT DROP AS\nWITH recognized AS (\n  SELECT DISTINCT s.source_record_id, s.work_id, lm.language_code\n  FROM tmp_existing_source_work s\n  CROSS JOIN LATERAL jsonb_array_elements(\n    CASE WHEN jsonb_typeof(s.payload->'languages')='array'\n      THEN s.payload->'languages' ELSE '[]'::jsonb END\n  ) lang\n  JOIN tmp_existing_language_map lm\n    ON lm.raw_code=lower(split_part(COALESCE(lang->>'key',''), '/', 3))\n)\nSELECT * FROM recognized\nUNION ALL\nSELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code\nFROM tmp_existing_source_work s\nWHERE NOT EXISTS (\n  SELECT 1 FROM recognized r WHERE r.source_record_id=s.source_record_id\n)",
  "CREATE TEMP TABLE tmp_existing_work_expressions ON COMMIT DROP AS\nWITH counts AS (\n  SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count\n  FROM tmp_existing_record_languages\n  GROUP BY work_id, language_code\n), ranked AS (\n  SELECT *, row_number() OVER (\n    PARTITION BY work_id\n    ORDER BY source_count DESC, language_code NULLS LAST\n  ) AS language_rank\n  FROM counts\n)\nSELECT work_id, language_code, language_rank,\n  (\n    substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' ||\n    substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' ||\n    substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' ||\n    substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' ||\n    substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12)\n  )::uuid AS expression_id\nFROM ranked",
  "CREATE TEMP TABLE tmp_existing_edition_expression_candidates ON COMMIT DROP AS\nSELECT DISTINCT s.edition_id, s.work_id, x.expression_id\nFROM tmp_existing_source_work s\nJOIN tmp_existing_record_languages rl\n  ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id\nJOIN tmp_existing_work_expressions x\n  ON x.work_id=rl.work_id AND x.language_code IS NOT DISTINCT FROM rl.language_code\nJOIN bibliotheque.work_expressions we\n  ON we.expression_id=x.expression_id AND we.work_id=x.work_id",
  "CREATE TEMP TABLE tmp_existing_edition_olid_candidates ON COMMIT DROP AS\nSELECT DISTINCT edition_id,\n  upper(regexp_replace(COALESCE(payload->>'key',external_record_id), '^/books/', '')) AS olid\nFROM tmp_existing_source_work\nWHERE upper(regexp_replace(COALESCE(payload->>'key',external_record_id), '^/books/', '')) ~ '^OL[0-9]+M$'",
  "CREATE TEMP TABLE tmp_existing_work_olid_candidates ON COMMIT DROP AS\nWITH source_work_keys AS (\n  SELECT s.work_id,\n    upper(regexp_replace(COALESCE(work_ref->>'key',''), '^/works/', '')) AS olid\n  FROM tmp_existing_source_work s\n  CROSS JOIN LATERAL jsonb_array_elements(\n    CASE WHEN jsonb_typeof(s.payload->'works')='array'\n      THEN s.payload->'works' ELSE '[]'::jsonb END\n  ) work_ref\n), unique_work_keys AS (\n  SELECT work_id, min(olid) AS olid\n  FROM source_work_keys\n  WHERE olid ~ '^OL[0-9]+W$'\n  GROUP BY work_id\n  HAVING count(DISTINCT olid)=1\n)\nSELECT work_id, olid FROM unique_work_keys"
];

export const PREVIEW_SQL = "SELECT\n  (SELECT count(DISTINCT work_id) FROM tmp_existing_source_work)::bigint AS works_seen,\n  (SELECT count(DISTINCT edition_id) FROM tmp_existing_source_work)::bigint AS editions_seen,\n  (SELECT count(*) FROM tmp_existing_edition_expression_candidates)::bigint AS edition_expression_candidates,\n  (SELECT count(DISTINCT edition_id) FROM tmp_existing_edition_expression_candidates)::bigint AS editions_with_expression_candidates,\n  (SELECT count(*) FROM tmp_existing_edition_olid_candidates)::bigint AS edition_olid_candidates,\n  (SELECT count(*) FROM tmp_existing_work_olid_candidates)::bigint AS work_olid_candidates";

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.edition_expressions (edition_id, work_id, expression_id)\nSELECT edition_id, work_id, expression_id\nFROM tmp_existing_edition_expression_candidates\nON CONFLICT (edition_id, work_id, expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.bibliographic_identifiers\n  (scheme_code, identifier_value, normalized_value, edition_id, is_preferred)\nSELECT 'olid', olid, olid, edition_id, FALSE\nFROM tmp_existing_edition_olid_candidates\nON CONFLICT (scheme_code, normalized_value) DO NOTHING",
  "INSERT INTO bibliotheque.bibliographic_identifiers\n  (scheme_code, identifier_value, normalized_value, work_id, is_preferred)\nSELECT 'olid', olid, olid, work_id, FALSE\nFROM tmp_existing_work_olid_candidates\nON CONFLICT (scheme_code, normalized_value) DO NOTHING"
];

export const AFTER_SQL = "SELECT\n  (SELECT count(*) FROM bibliotheque.edition_expressions ee\n   WHERE ee.edition_id IN (SELECT edition_id FROM tmp_existing_source_work))::bigint AS edition_expression_links_after,\n  (SELECT count(*) FROM bibliotheque.bibliographic_identifiers bi\n   WHERE bi.scheme_code='olid' AND bi.edition_id IN (SELECT edition_id FROM tmp_existing_source_work))::bigint AS edition_olid_identifiers_after,\n  (SELECT count(*) FROM bibliotheque.bibliographic_identifiers bi\n   WHERE bi.scheme_code='olid' AND bi.work_id IN (SELECT work_id FROM tmp_existing_source_work))::bigint AS work_olid_identifiers_after";

export async function reconcileOpenLibraryEditionLinks({
  apply = false,
  branchId = "",
  connectionString = process.env.DATABASE_IMPORT_URL || process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL,
} = {}) {
  if (!connectionString) throw new Error("DATABASE_IMPORT_URL, DATABASE_URL_UNPOOLED ou DATABASE_URL est requis.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Écriture refusée : cible non autorisée. La branche de validation exacte est obligatoire.");
  }
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true },
    application_name: "nexus-openlibrary-edition-link-backfill",
  });
  const client = await pool.connect();
  try {
    const identity = await client.query(
      "SELECT current_database() AS database_name, current_setting('neon.branch_id',true) AS neon_branch_id, current_user AS role_name, r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user"
    );
    const live = identity.rows[0];
    if (live?.database_name !== "neondb" || live?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Base ou branche Neon incorrecte. Aucune opération effectuée.");
    }
    if (apply && (live?.role_name !== "bibliotheque_importer" || live?.rolsuper !== false || live?.rolbypassrls !== false)) {
      throw new Error("Le mode apply exige le rôle bibliotheque_importer sans privilèges superuser ni BYPASSRLS.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (!apply) {
        await client.query("ROLLBACK");
        return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
      }
      for (const statement of APPLY_STATEMENTS) await client.query(statement);
      const after = (await client.query(AFTER_SQL)).rows[0];
      await client.query("COMMIT");
      return { mode: "applied", target_branch_id: EXPECTED_BRANCH, preview, after, insert_only: true };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Argument inconnu : " + argv[i]);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(
      "Rattrapage insert-only des liens Edition–Expression et OLID sur la branche de validation.\n" +
      "Dry-run : node scripts/reconcile-openlibrary-edition-links.mjs\n" +
      "Apply : NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-edition-links.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n"
    );
    return;
  }
  const result = await reconcileOpenLibraryEditionLinks(args);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
