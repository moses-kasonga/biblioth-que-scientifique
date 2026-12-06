#!/usr/bin/env node
import pg from "pg";
import { pathToFileURL } from "node:url";

const { Pool } = pg;
export const EXPECTED_BRANCH = "br-lingering-mud-becn8dmd";

export const SETUP_STATEMENTS = [
  "CREATE TEMP TABLE tmp_ol_language_map (raw_code text PRIMARY KEY, code text NOT NULL, name_native text NOT NULL, name_english text NOT NULL) ON COMMIT DROP",
  "INSERT INTO tmp_ol_language_map (raw_code, code, name_native, name_english) VALUES " +
    "('eng','en','English','English'),('spa','es','Español','Spanish')," +
    "('cmn','zh','中文','Chinese'),('chi','zh','中文','Chinese')," +
    "('jpn','ja','日本語','Japanese'),('ger','de','Deutsch','German')," +
    "('fre','fr','Français','French'),('rus','ru','Русский','Russian')," +
    "('por','pt','Português','Portuguese'),('ita','it','Italiano','Italian')," +
    "('ind','id','Bahasa Indonesia','Indonesian'),('gre','el','Ελληνικά','Greek')," +
    "('hun','hu','Magyar','Hungarian'),('vie','vi','Tiếng Việt','Vietnamese')," +
    "('tha','th','ไทย','Thai'),('pol','pl','Polski','Polish')," +
    "('afr','af','Afrikaans','Afrikaans'),('urd','ur','اردو','Urdu')," +
    "('gle','ga','Gaeilge','Irish'),('ara','ar','العربية','Arabic')," +
    "('dut','nl','Nederlands','Dutch'),('kor','ko','한국어','Korean')," +
    "('arm','hy','Հայերեն','Armenian'),('tam','ta','தமிழ்','Tamil')," +
    "('cze','cs','Čeština','Czech'),('hrv','hr','Hrvatski','Croatian')," +
    "('cat','ca','Català','Catalan'),('guj','gu','ગુજરાતી','Gujarati')," +
    "('wel','cy','Cymraeg','Welsh'),('tur','tr','Türkçe','Turkish')",
  "CREATE TEMP TABLE tmp_ol_source_work ON COMMIT DROP AS " +
    "SELECT DISTINCT sr.source_record_id, sr.external_record_id, sr.payload, e.edition_id, ew.work_id, " +
    "NULLIF(BTRIM(e.title_statement), '') AS title_text, e.publication_year_from " +
    "FROM bibliotheque.source_records sr " +
    "JOIN bibliotheque.source_systems ss ON ss.source_system_id = sr.source_system_id AND ss.source_code = 'openlibrary' " +
    "JOIN bibliotheque.source_record_links srl ON srl.source_record_id = sr.source_record_id AND srl.edition_id IS NOT NULL " +
    "JOIN bibliotheque.editions e ON e.edition_id = srl.edition_id " +
    "JOIN bibliotheque.edition_works ew ON ew.edition_id = e.edition_id " +
    "WHERE sr.record_status <> 'rejected' AND NULLIF(BTRIM(e.title_statement), '') IS NOT NULL",
  "INSERT INTO tmp_ol_language_map (raw_code, code, name_native, name_english) " +
    "SELECT DISTINCT raw_code, raw_code, raw_code, raw_code FROM (" +
    " SELECT lower(split_part(COALESCE(l->>'key',''), '/', 3)) AS raw_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages')='array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l" +
    ") language_keys WHERE raw_code ~ '^[a-z]{2,3}
    " SELECT DISTINCT s.source_record_id, s.work_id, lm.code AS language_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages') = 'array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l " +
    " JOIN tmp_ol_language_map lm ON lm.raw_code = lower(split_part(COALESCE(l->>'key',''), '/', 3))" +
    ") " +
    "SELECT * FROM recognized " +
    "UNION ALL " +
    "SELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code " +
    "FROM tmp_ol_source_work s WHERE NOT EXISTS (SELECT 1 FROM recognized r WHERE r.source_record_id = s.source_record_id)",
  "CREATE TEMP TABLE tmp_ol_work_langs ON COMMIT DROP AS " +
    "WITH counts AS (" +
    " SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count " +
    " FROM tmp_ol_record_langs GROUP BY work_id, language_code" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY source_count DESC, language_code NULLS LAST) AS lang_rank " +
    " FROM counts" +
    ") " +
    "SELECT work_id, language_code, source_count, lang_rank, " +
    "(substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12))::uuid AS expression_id " +
    "FROM ranked",
  "CREATE TEMP TABLE tmp_ol_subjects ON COMMIT DROP AS " +
    "WITH raw_terms AS (" +
    " SELECT s.source_record_id, s.work_id, term.value AS label, term.ordinality::integer AS sequence_no, " +
    " lower(regexp_replace(BTRIM(term.value), '\\s+', ' ', 'g')) AS normalized_label " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.payload->'subjects') = 'array' THEN s.payload->'subjects' ELSE '[]'::jsonb END) WITH ORDINALITY AS term(value, ordinality)" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (source_record_id, work_id, normalized_label) source_record_id, work_id, label, sequence_no, normalized_label " +
    " FROM raw_terms WHERE normalized_label <> '' " +
    " ORDER BY source_record_id, work_id, normalized_label, sequence_no" +
    ") " +
    "SELECT *, " +
    "(substr(md5('openlibrary-subject-v1:' || normalized_label),1,8) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),9,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),13,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),17,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),21,12))::uuid AS subject_id " +
    "FROM deduped",
  "CREATE TEMP TABLE tmp_ol_work_classification ON COMMIT DROP AS " +
    "SELECT s.work_id, string_agg(DISTINCT lower(BTRIM(term.value)), ' | ') AS subject_text " +
    "FROM tmp_ol_source_work s " +
    "CROSS JOIN LATERAL jsonb_array_elements_text(" +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'subjects')='array' THEN s.payload->'subjects' END,'[]'::jsonb) || " +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'lc_classifications')='array' THEN s.payload->'lc_classifications' END,'[]'::jsonb)" +
    ") AS term(value) " +
    "GROUP BY s.work_id",
  "CREATE TEMP TABLE tmp_ol_work_disciplines ON COMMIT DROP AS " +
    "WITH rules(discipline_code, priority, pattern) AS (VALUES " +
    "('math',1,'(mathematics|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|differential equation|linear algebra)')," +
    "('physics',2,'(physics|quantum|thermodynamic|relativity|electromagnet|optics|acoustics|astrophysics)')," +
    "('chemistry',3,'(chemistry|chemical science|organic chemistry|inorganic chemistry|analytical chemistry|biochemistry)')," +
    "('biology',4,'(biology|biological|botany|zoology|ecology|genetics|microbiology|evolution|cell biology|molecular biology|anatomy|physiology|biotechnology)')," +
    "('medicine',5,'(medicine|medical science|health sciences|clinical|surgery|nursing|pharmacy|public health|epidemiology|pathology|health care)')," +
    "('computing',6,'(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithm|data processing|computer network|database|cybersecurity)')," +
    "('earth',7,'(geology|geoscience|earth science|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)')," +
    "('engineering',8,'(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace|robotics|materials science|industrial engineering)')," +
    "('humanities',9,'(social science|sociology|psychology|economics|political science|education|linguistics|philosophy|history|anthropology|archaeology|demography|pedagogy)')," +
    "('natural',10,'(natural sciences|natural science|environmental science|natural history)')" +
    "), matches AS (" +
    " SELECT DISTINCT c.work_id, r.discipline_code, r.priority FROM tmp_ol_work_classification c JOIN rules r ON c.subject_text ~* r.pattern" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY priority, discipline_code) AS rank_no FROM matches" +
    ") SELECT work_id, discipline_code, (rank_no=1) AS is_primary FROM ranked",
  "CREATE TEMP TABLE tmp_ol_work_publication_types ON COMMIT DROP AS " +
    "WITH text_by_work AS (" +
    " SELECT work_id, string_agg(lower(COALESCE(title_text,'') || ' ' || COALESCE(payload->>'notes','')), ' | ') AS text " +
    " FROM tmp_ol_source_work GROUP BY work_id" +
    "), typed AS (" +
    " SELECT work_id, CASE " +
    " WHEN text ~* '(thesis|dissertation)' THEN 'thesis' " +
    " WHEN text ~* '(conference proceedings|proceedings|congresses|conference papers)' THEN 'proceedings' " +
    " WHEN text ~* '(^|[^a-z])report([^a-z]|$)' THEN 'report' " +
    " WHEN text ~* '(journal article|research article)' THEN 'article' " +
    " ELSE 'book' END AS publication_type_code FROM text_by_work" +
    ") SELECT DISTINCT ON (work_id) work_id, publication_type_code FROM typed ORDER BY work_id"
];

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.languages (code, name_native, name_english) " +
    "SELECT DISTINCT ON (code) code, name_native, name_english FROM tmp_ol_language_map ORDER BY code, raw_code " +
    "ON CONFLICT (code) DO NOTHING",
  "INSERT INTO bibliotheque.work_expressions (expression_id, work_id, expression_type, record_status) " +
    "SELECT expression_id, work_id, 'other', 'provisional' FROM tmp_ol_work_langs " +
    "ON CONFLICT (expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.expression_languages (expression_id, language_code, is_primary, language_role) " +
    "SELECT expression_id, language_code, TRUE, 'content' FROM tmp_ol_work_langs WHERE language_code IS NOT NULL " +
    "ON CONFLICT (expression_id, language_code) DO NOTHING",
  "WITH candidates AS (" +
    " SELECT w.expression_id, rl.language_code, s.source_record_id, s.title_text, s.publication_year_from, " +
    " lower(regexp_replace(BTRIM(s.title_text), '\\s+', ' ', 'g')) AS normalized_title " +
    " FROM tmp_ol_source_work s JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    " JOIN tmp_ol_work_langs w ON w.work_id=rl.work_id AND w.language_code IS NOT DISTINCT FROM rl.language_code " +
    " WHERE NULLIF(BTRIM(s.title_text),'') IS NOT NULL" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (expression_id, normalized_title) * FROM candidates " +
    " ORDER BY expression_id, normalized_title, publication_year_from NULLS LAST, source_record_id" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY expression_id ORDER BY publication_year_from NULLS LAST, normalized_title, source_record_id) AS seq " +
    " FROM deduped" +
    ") " +
    "INSERT INTO bibliotheque.expression_titles " +
    "(expression_title_id, expression_id, language_code, title_type, title_text, normalized_title, is_preferred, sequence_no) " +
    "SELECT (substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),1,8) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),9,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),13,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),17,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),21,12))::uuid, " +
    "expression_id, language_code, CASE WHEN seq=1 THEN 'preferred' ELSE 'variant' END, title_text, normalized_title, (seq=1), seq::integer FROM ranked " +
    "ON CONFLICT (expression_title_id) DO NOTHING",
  "INSERT INTO bibliotheque.edition_expressions (edition_id, work_id, expression_id) " +
    "SELECT DISTINCT s.edition_id, s.work_id, wl.expression_id " +
    "FROM tmp_ol_source_work s " +
    "JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    "JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "WITH edition_ids AS (" +
    " SELECT DISTINCT edition_id, upper(regexp_replace(COALESCE(payload->>'key', external_record_id), '^/books/', '')) AS olid " +
    " FROM tmp_ol_source_work" +
    ") INSERT INTO bibliotheque.bibliographic_identifiers (scheme_code, identifier_value, normalized_value, edition_id, is_preferred) " +
    "SELECT 'olid', olid, olid, edition_id, FALSE FROM edition_ids WHERE olid ~ '^OL[0-9]+M
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments, " +
  "(SELECT count(DISTINCT edition_id) FROM bibliotheque.edition_expressions WHERE edition_id IN (SELECT edition_id FROM tmp_ol_source_work))::bigint AS edition_expression_links, " +
  "(SELECT count(*) FROM bibliotheque.bibliographic_identifiers WHERE scheme_code='olid' AND edition_id IN (SELECT edition_id FROM tmp_ol_source_work))::bigint AS edition_olid_identifiers, " +
  "(SELECT count(*) FROM bibliotheque.bibliographic_identifiers WHERE scheme_code='olid' AND work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_olid_identifiers";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links, " +
  "(SELECT count(*) FROM bibliotheque.edition_expressions WHERE edition_id IN (SELECT edition_id FROM tmp_ol_source_work))::bigint AS edition_expression_links, " +
  "(SELECT count(*) FROM bibliotheque.bibliographic_identifiers WHERE scheme_code='olid' AND edition_id IN (SELECT edition_id FROM tmp_ol_source_work))::bigint AS edition_olid_identifiers, " +
  "(SELECT count(*) FROM bibliotheque.bibliographic_identifiers WHERE scheme_code='olid' AND work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_olid_identifiers";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 AND raw_code <> 'und' " +
    "ON CONFLICT (raw_code) DO NOTHING",
  "CREATE TEMP TABLE tmp_ol_record_langs ON COMMIT DROP AS " +
    "WITH recognized AS (" +
    " SELECT DISTINCT s.source_record_id, s.work_id, lm.code AS language_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages') = 'array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l " +
    " JOIN tmp_ol_language_map lm ON lm.raw_code = lower(split_part(COALESCE(l->>'key',''), '/', 3))" +
    ") " +
    "SELECT * FROM recognized " +
    "UNION ALL " +
    "SELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code " +
    "FROM tmp_ol_source_work s WHERE NOT EXISTS (SELECT 1 FROM recognized r WHERE r.source_record_id = s.source_record_id)",
  "CREATE TEMP TABLE tmp_ol_work_langs ON COMMIT DROP AS " +
    "WITH counts AS (" +
    " SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count " +
    " FROM tmp_ol_record_langs GROUP BY work_id, language_code" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY source_count DESC, language_code NULLS LAST) AS lang_rank " +
    " FROM counts" +
    ") " +
    "SELECT work_id, language_code, source_count, lang_rank, " +
    "(substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12))::uuid AS expression_id " +
    "FROM ranked",
  "CREATE TEMP TABLE tmp_ol_subjects ON COMMIT DROP AS " +
    "WITH raw_terms AS (" +
    " SELECT s.source_record_id, s.work_id, term.value AS label, term.ordinality::integer AS sequence_no, " +
    " lower(regexp_replace(BTRIM(term.value), '\\s+', ' ', 'g')) AS normalized_label " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.payload->'subjects') = 'array' THEN s.payload->'subjects' ELSE '[]'::jsonb END) WITH ORDINALITY AS term(value, ordinality)" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (source_record_id, work_id, normalized_label) source_record_id, work_id, label, sequence_no, normalized_label " +
    " FROM raw_terms WHERE normalized_label <> '' " +
    " ORDER BY source_record_id, work_id, normalized_label, sequence_no" +
    ") " +
    "SELECT *, " +
    "(substr(md5('openlibrary-subject-v1:' || normalized_label),1,8) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),9,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),13,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),17,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),21,12))::uuid AS subject_id " +
    "FROM deduped",
  "CREATE TEMP TABLE tmp_ol_work_classification ON COMMIT DROP AS " +
    "SELECT s.work_id, string_agg(DISTINCT lower(BTRIM(term.value)), ' | ') AS subject_text " +
    "FROM tmp_ol_source_work s " +
    "CROSS JOIN LATERAL jsonb_array_elements_text(" +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'subjects')='array' THEN s.payload->'subjects' END,'[]'::jsonb) || " +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'lc_classifications')='array' THEN s.payload->'lc_classifications' END,'[]'::jsonb)" +
    ") AS term(value) " +
    "GROUP BY s.work_id",
  "CREATE TEMP TABLE tmp_ol_work_disciplines ON COMMIT DROP AS " +
    "WITH rules(discipline_code, priority, pattern) AS (VALUES " +
    "('math',1,'(mathematics|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|differential equation|linear algebra)')," +
    "('physics',2,'(physics|quantum|thermodynamic|relativity|electromagnet|optics|acoustics|astrophysics)')," +
    "('chemistry',3,'(chemistry|chemical science|organic chemistry|inorganic chemistry|analytical chemistry|biochemistry)')," +
    "('biology',4,'(biology|biological|botany|zoology|ecology|genetics|microbiology|evolution|cell biology|molecular biology|anatomy|physiology|biotechnology)')," +
    "('medicine',5,'(medicine|medical science|health sciences|clinical|surgery|nursing|pharmacy|public health|epidemiology|pathology|health care)')," +
    "('computing',6,'(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithm|data processing|computer network|database|cybersecurity)')," +
    "('earth',7,'(geology|geoscience|earth science|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)')," +
    "('engineering',8,'(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace|robotics|materials science|industrial engineering)')," +
    "('humanities',9,'(social science|sociology|psychology|economics|political science|education|linguistics|philosophy|history|anthropology|archaeology|demography|pedagogy)')," +
    "('natural',10,'(natural sciences|natural science|environmental science|natural history)')" +
    "), matches AS (" +
    " SELECT DISTINCT c.work_id, r.discipline_code, r.priority FROM tmp_ol_work_classification c JOIN rules r ON c.subject_text ~* r.pattern" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY priority, discipline_code) AS rank_no FROM matches" +
    ") SELECT work_id, discipline_code, (rank_no=1) AS is_primary FROM ranked",
  "CREATE TEMP TABLE tmp_ol_work_publication_types ON COMMIT DROP AS " +
    "WITH text_by_work AS (" +
    " SELECT work_id, string_agg(lower(COALESCE(title_text,'') || ' ' || COALESCE(payload->>'notes','')), ' | ') AS text " +
    " FROM tmp_ol_source_work GROUP BY work_id" +
    "), typed AS (" +
    " SELECT work_id, CASE " +
    " WHEN text ~* '(thesis|dissertation)' THEN 'thesis' " +
    " WHEN text ~* '(conference proceedings|proceedings|congresses|conference papers)' THEN 'proceedings' " +
    " WHEN text ~* '(^|[^a-z])report([^a-z]|$)' THEN 'report' " +
    " WHEN text ~* '(journal article|research article)' THEN 'article' " +
    " ELSE 'book' END AS publication_type_code FROM text_by_work" +
    ") SELECT DISTINCT ON (work_id) work_id, publication_type_code FROM typed ORDER BY work_id"
];

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.languages (code, name_native, name_english) " +
    "SELECT DISTINCT ON (code) code, name_native, name_english FROM tmp_ol_language_map ORDER BY code, raw_code " +
    "ON CONFLICT (code) DO NOTHING",
  "INSERT INTO bibliotheque.work_expressions (expression_id, work_id, expression_type, record_status) " +
    "SELECT expression_id, work_id, 'other', 'provisional' FROM tmp_ol_work_langs " +
    "ON CONFLICT (expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.expression_languages (expression_id, language_code, is_primary, language_role) " +
    "SELECT expression_id, language_code, TRUE, 'content' FROM tmp_ol_work_langs WHERE language_code IS NOT NULL " +
    "ON CONFLICT (expression_id, language_code) DO NOTHING",
  "WITH candidates AS (" +
    " SELECT w.expression_id, rl.language_code, s.source_record_id, s.title_text, s.publication_year_from, " +
    " lower(regexp_replace(BTRIM(s.title_text), '\\s+', ' ', 'g')) AS normalized_title " +
    " FROM tmp_ol_source_work s JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    " JOIN tmp_ol_work_langs w ON w.work_id=rl.work_id AND w.language_code IS NOT DISTINCT FROM rl.language_code " +
    " WHERE NULLIF(BTRIM(s.title_text),'') IS NOT NULL" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (expression_id, normalized_title) * FROM candidates " +
    " ORDER BY expression_id, normalized_title, publication_year_from NULLS LAST, source_record_id" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY expression_id ORDER BY publication_year_from NULLS LAST, normalized_title, source_record_id) AS seq " +
    " FROM deduped" +
    ") " +
    "INSERT INTO bibliotheque.expression_titles " +
    "(expression_title_id, expression_id, language_code, title_type, title_text, normalized_title, is_preferred, sequence_no) " +
    "SELECT (substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),1,8) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),9,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),13,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),17,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),21,12))::uuid, " +
    "expression_id, language_code, CASE WHEN seq=1 THEN 'preferred' ELSE 'variant' END, title_text, normalized_title, (seq=1), seq::integer FROM ranked " +
    "ON CONFLICT (expression_title_id) DO NOTHING",
  "INSERT INTO bibliotheque.subjects (subject_id, subject_type, record_status) " +
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 " +
    "ON CONFLICT (scheme_code, normalized_value) DO NOTHING",
  "WITH unique_edition_work AS (" +
    " SELECT edition_id, min(work_id::text)::uuid AS work_id FROM tmp_ol_source_work " +
    " GROUP BY edition_id HAVING count(DISTINCT work_id)=1" +
    "), unique_payload_work AS (" +
    " SELECT s.edition_id, min(upper(regexp_replace(w->>'key', '^/works/', ''))) AS work_olid " +
    " FROM (SELECT DISTINCT edition_id, payload FROM tmp_ol_source_work) s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'works')='array' THEN s.payload->'works' ELSE '[]'::jsonb END) w " +
    " GROUP BY s.edition_id HAVING count(DISTINCT upper(regexp_replace(w->>'key', '^/works/', '')))=1" +
    ") INSERT INTO bibliotheque.bibliographic_identifiers (scheme_code, identifier_value, normalized_value, work_id, is_preferred) " +
    "SELECT 'olid', p.work_olid, p.work_olid, u.work_id, FALSE FROM unique_payload_work p " +
    "JOIN unique_edition_work u USING (edition_id) WHERE p.work_olid ~ '^OL[0-9]+W
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 AND raw_code <> 'und' " +
    "ON CONFLICT (raw_code) DO NOTHING",
  "CREATE TEMP TABLE tmp_ol_record_langs ON COMMIT DROP AS " +
    "WITH recognized AS (" +
    " SELECT DISTINCT s.source_record_id, s.work_id, lm.code AS language_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages') = 'array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l " +
    " JOIN tmp_ol_language_map lm ON lm.raw_code = lower(split_part(COALESCE(l->>'key',''), '/', 3))" +
    ") " +
    "SELECT * FROM recognized " +
    "UNION ALL " +
    "SELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code " +
    "FROM tmp_ol_source_work s WHERE NOT EXISTS (SELECT 1 FROM recognized r WHERE r.source_record_id = s.source_record_id)",
  "CREATE TEMP TABLE tmp_ol_work_langs ON COMMIT DROP AS " +
    "WITH counts AS (" +
    " SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count " +
    " FROM tmp_ol_record_langs GROUP BY work_id, language_code" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY source_count DESC, language_code NULLS LAST) AS lang_rank " +
    " FROM counts" +
    ") " +
    "SELECT work_id, language_code, source_count, lang_rank, " +
    "(substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12))::uuid AS expression_id " +
    "FROM ranked",
  "CREATE TEMP TABLE tmp_ol_subjects ON COMMIT DROP AS " +
    "WITH raw_terms AS (" +
    " SELECT s.source_record_id, s.work_id, term.value AS label, term.ordinality::integer AS sequence_no, " +
    " lower(regexp_replace(BTRIM(term.value), '\\s+', ' ', 'g')) AS normalized_label " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.payload->'subjects') = 'array' THEN s.payload->'subjects' ELSE '[]'::jsonb END) WITH ORDINALITY AS term(value, ordinality)" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (source_record_id, work_id, normalized_label) source_record_id, work_id, label, sequence_no, normalized_label " +
    " FROM raw_terms WHERE normalized_label <> '' " +
    " ORDER BY source_record_id, work_id, normalized_label, sequence_no" +
    ") " +
    "SELECT *, " +
    "(substr(md5('openlibrary-subject-v1:' || normalized_label),1,8) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),9,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),13,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),17,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),21,12))::uuid AS subject_id " +
    "FROM deduped",
  "CREATE TEMP TABLE tmp_ol_work_classification ON COMMIT DROP AS " +
    "SELECT s.work_id, string_agg(DISTINCT lower(BTRIM(term.value)), ' | ') AS subject_text " +
    "FROM tmp_ol_source_work s " +
    "CROSS JOIN LATERAL jsonb_array_elements_text(" +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'subjects')='array' THEN s.payload->'subjects' END,'[]'::jsonb) || " +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'lc_classifications')='array' THEN s.payload->'lc_classifications' END,'[]'::jsonb)" +
    ") AS term(value) " +
    "GROUP BY s.work_id",
  "CREATE TEMP TABLE tmp_ol_work_disciplines ON COMMIT DROP AS " +
    "WITH rules(discipline_code, priority, pattern) AS (VALUES " +
    "('math',1,'(mathematics|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|differential equation|linear algebra)')," +
    "('physics',2,'(physics|quantum|thermodynamic|relativity|electromagnet|optics|acoustics|astrophysics)')," +
    "('chemistry',3,'(chemistry|chemical science|organic chemistry|inorganic chemistry|analytical chemistry|biochemistry)')," +
    "('biology',4,'(biology|biological|botany|zoology|ecology|genetics|microbiology|evolution|cell biology|molecular biology|anatomy|physiology|biotechnology)')," +
    "('medicine',5,'(medicine|medical science|health sciences|clinical|surgery|nursing|pharmacy|public health|epidemiology|pathology|health care)')," +
    "('computing',6,'(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithm|data processing|computer network|database|cybersecurity)')," +
    "('earth',7,'(geology|geoscience|earth science|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)')," +
    "('engineering',8,'(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace|robotics|materials science|industrial engineering)')," +
    "('humanities',9,'(social science|sociology|psychology|economics|political science|education|linguistics|philosophy|history|anthropology|archaeology|demography|pedagogy)')," +
    "('natural',10,'(natural sciences|natural science|environmental science|natural history)')" +
    "), matches AS (" +
    " SELECT DISTINCT c.work_id, r.discipline_code, r.priority FROM tmp_ol_work_classification c JOIN rules r ON c.subject_text ~* r.pattern" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY priority, discipline_code) AS rank_no FROM matches" +
    ") SELECT work_id, discipline_code, (rank_no=1) AS is_primary FROM ranked",
  "CREATE TEMP TABLE tmp_ol_work_publication_types ON COMMIT DROP AS " +
    "WITH text_by_work AS (" +
    " SELECT work_id, string_agg(lower(COALESCE(title_text,'') || ' ' || COALESCE(payload->>'notes','')), ' | ') AS text " +
    " FROM tmp_ol_source_work GROUP BY work_id" +
    "), typed AS (" +
    " SELECT work_id, CASE " +
    " WHEN text ~* '(thesis|dissertation)' THEN 'thesis' " +
    " WHEN text ~* '(conference proceedings|proceedings|congresses|conference papers)' THEN 'proceedings' " +
    " WHEN text ~* '(^|[^a-z])report([^a-z]|$)' THEN 'report' " +
    " WHEN text ~* '(journal article|research article)' THEN 'article' " +
    " ELSE 'book' END AS publication_type_code FROM text_by_work" +
    ") SELECT DISTINCT ON (work_id) work_id, publication_type_code FROM typed ORDER BY work_id"
];

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.languages (code, name_native, name_english) " +
    "SELECT DISTINCT ON (code) code, name_native, name_english FROM tmp_ol_language_map ORDER BY code, raw_code " +
    "ON CONFLICT (code) DO NOTHING",
  "INSERT INTO bibliotheque.work_expressions (expression_id, work_id, expression_type, record_status) " +
    "SELECT expression_id, work_id, 'other', 'provisional' FROM tmp_ol_work_langs " +
    "ON CONFLICT (expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.expression_languages (expression_id, language_code, is_primary, language_role) " +
    "SELECT expression_id, language_code, TRUE, 'content' FROM tmp_ol_work_langs WHERE language_code IS NOT NULL " +
    "ON CONFLICT (expression_id, language_code) DO NOTHING",
  "WITH candidates AS (" +
    " SELECT w.expression_id, rl.language_code, s.source_record_id, s.title_text, s.publication_year_from, " +
    " lower(regexp_replace(BTRIM(s.title_text), '\\s+', ' ', 'g')) AS normalized_title " +
    " FROM tmp_ol_source_work s JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    " JOIN tmp_ol_work_langs w ON w.work_id=rl.work_id AND w.language_code IS NOT DISTINCT FROM rl.language_code " +
    " WHERE NULLIF(BTRIM(s.title_text),'') IS NOT NULL" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (expression_id, normalized_title) * FROM candidates " +
    " ORDER BY expression_id, normalized_title, publication_year_from NULLS LAST, source_record_id" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY expression_id ORDER BY publication_year_from NULLS LAST, normalized_title, source_record_id) AS seq " +
    " FROM deduped" +
    ") " +
    "INSERT INTO bibliotheque.expression_titles " +
    "(expression_title_id, expression_id, language_code, title_type, title_text, normalized_title, is_preferred, sequence_no) " +
    "SELECT (substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),1,8) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),9,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),13,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),17,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),21,12))::uuid, " +
    "expression_id, language_code, CASE WHEN seq=1 THEN 'preferred' ELSE 'variant' END, title_text, normalized_title, (seq=1), seq::integer FROM ranked " +
    "ON CONFLICT (expression_title_id) DO NOTHING",
  "INSERT INTO bibliotheque.subjects (subject_id, subject_type, record_status) " +
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 " +
    "ON CONFLICT (scheme_code, normalized_value) DO NOTHING",
  "INSERT INTO bibliotheque.subjects (subject_id, subject_type, record_status) " +
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 AND raw_code <> 'und' " +
    "ON CONFLICT (raw_code) DO NOTHING",
  "CREATE TEMP TABLE tmp_ol_record_langs ON COMMIT DROP AS " +
    "WITH recognized AS (" +
    " SELECT DISTINCT s.source_record_id, s.work_id, lm.code AS language_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages') = 'array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l " +
    " JOIN tmp_ol_language_map lm ON lm.raw_code = lower(split_part(COALESCE(l->>'key',''), '/', 3))" +
    ") " +
    "SELECT * FROM recognized " +
    "UNION ALL " +
    "SELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code " +
    "FROM tmp_ol_source_work s WHERE NOT EXISTS (SELECT 1 FROM recognized r WHERE r.source_record_id = s.source_record_id)",
  "CREATE TEMP TABLE tmp_ol_work_langs ON COMMIT DROP AS " +
    "WITH counts AS (" +
    " SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count " +
    " FROM tmp_ol_record_langs GROUP BY work_id, language_code" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY source_count DESC, language_code NULLS LAST) AS lang_rank " +
    " FROM counts" +
    ") " +
    "SELECT work_id, language_code, source_count, lang_rank, " +
    "(substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12))::uuid AS expression_id " +
    "FROM ranked",
  "CREATE TEMP TABLE tmp_ol_subjects ON COMMIT DROP AS " +
    "WITH raw_terms AS (" +
    " SELECT s.source_record_id, s.work_id, term.value AS label, term.ordinality::integer AS sequence_no, " +
    " lower(regexp_replace(BTRIM(term.value), '\\s+', ' ', 'g')) AS normalized_label " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.payload->'subjects') = 'array' THEN s.payload->'subjects' ELSE '[]'::jsonb END) WITH ORDINALITY AS term(value, ordinality)" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (source_record_id, work_id, normalized_label) source_record_id, work_id, label, sequence_no, normalized_label " +
    " FROM raw_terms WHERE normalized_label <> '' " +
    " ORDER BY source_record_id, work_id, normalized_label, sequence_no" +
    ") " +
    "SELECT *, " +
    "(substr(md5('openlibrary-subject-v1:' || normalized_label),1,8) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),9,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),13,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),17,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),21,12))::uuid AS subject_id " +
    "FROM deduped",
  "CREATE TEMP TABLE tmp_ol_work_classification ON COMMIT DROP AS " +
    "SELECT s.work_id, string_agg(DISTINCT lower(BTRIM(term.value)), ' | ') AS subject_text " +
    "FROM tmp_ol_source_work s " +
    "CROSS JOIN LATERAL jsonb_array_elements_text(" +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'subjects')='array' THEN s.payload->'subjects' END,'[]'::jsonb) || " +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'lc_classifications')='array' THEN s.payload->'lc_classifications' END,'[]'::jsonb)" +
    ") AS term(value) " +
    "GROUP BY s.work_id",
  "CREATE TEMP TABLE tmp_ol_work_disciplines ON COMMIT DROP AS " +
    "WITH rules(discipline_code, priority, pattern) AS (VALUES " +
    "('math',1,'(mathematics|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|differential equation|linear algebra)')," +
    "('physics',2,'(physics|quantum|thermodynamic|relativity|electromagnet|optics|acoustics|astrophysics)')," +
    "('chemistry',3,'(chemistry|chemical science|organic chemistry|inorganic chemistry|analytical chemistry|biochemistry)')," +
    "('biology',4,'(biology|biological|botany|zoology|ecology|genetics|microbiology|evolution|cell biology|molecular biology|anatomy|physiology|biotechnology)')," +
    "('medicine',5,'(medicine|medical science|health sciences|clinical|surgery|nursing|pharmacy|public health|epidemiology|pathology|health care)')," +
    "('computing',6,'(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithm|data processing|computer network|database|cybersecurity)')," +
    "('earth',7,'(geology|geoscience|earth science|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)')," +
    "('engineering',8,'(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace|robotics|materials science|industrial engineering)')," +
    "('humanities',9,'(social science|sociology|psychology|economics|political science|education|linguistics|philosophy|history|anthropology|archaeology|demography|pedagogy)')," +
    "('natural',10,'(natural sciences|natural science|environmental science|natural history)')" +
    "), matches AS (" +
    " SELECT DISTINCT c.work_id, r.discipline_code, r.priority FROM tmp_ol_work_classification c JOIN rules r ON c.subject_text ~* r.pattern" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY priority, discipline_code) AS rank_no FROM matches" +
    ") SELECT work_id, discipline_code, (rank_no=1) AS is_primary FROM ranked",
  "CREATE TEMP TABLE tmp_ol_work_publication_types ON COMMIT DROP AS " +
    "WITH text_by_work AS (" +
    " SELECT work_id, string_agg(lower(COALESCE(title_text,'') || ' ' || COALESCE(payload->>'notes','')), ' | ') AS text " +
    " FROM tmp_ol_source_work GROUP BY work_id" +
    "), typed AS (" +
    " SELECT work_id, CASE " +
    " WHEN text ~* '(thesis|dissertation)' THEN 'thesis' " +
    " WHEN text ~* '(conference proceedings|proceedings|congresses|conference papers)' THEN 'proceedings' " +
    " WHEN text ~* '(^|[^a-z])report([^a-z]|$)' THEN 'report' " +
    " WHEN text ~* '(journal article|research article)' THEN 'article' " +
    " ELSE 'book' END AS publication_type_code FROM text_by_work" +
    ") SELECT DISTINCT ON (work_id) work_id, publication_type_code FROM typed ORDER BY work_id"
];

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.languages (code, name_native, name_english) " +
    "SELECT DISTINCT ON (code) code, name_native, name_english FROM tmp_ol_language_map ORDER BY code, raw_code " +
    "ON CONFLICT (code) DO NOTHING",
  "INSERT INTO bibliotheque.work_expressions (expression_id, work_id, expression_type, record_status) " +
    "SELECT expression_id, work_id, 'other', 'provisional' FROM tmp_ol_work_langs " +
    "ON CONFLICT (expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.expression_languages (expression_id, language_code, is_primary, language_role) " +
    "SELECT expression_id, language_code, TRUE, 'content' FROM tmp_ol_work_langs WHERE language_code IS NOT NULL " +
    "ON CONFLICT (expression_id, language_code) DO NOTHING",
  "WITH candidates AS (" +
    " SELECT w.expression_id, rl.language_code, s.source_record_id, s.title_text, s.publication_year_from, " +
    " lower(regexp_replace(BTRIM(s.title_text), '\\s+', ' ', 'g')) AS normalized_title " +
    " FROM tmp_ol_source_work s JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    " JOIN tmp_ol_work_langs w ON w.work_id=rl.work_id AND w.language_code IS NOT DISTINCT FROM rl.language_code " +
    " WHERE NULLIF(BTRIM(s.title_text),'') IS NOT NULL" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (expression_id, normalized_title) * FROM candidates " +
    " ORDER BY expression_id, normalized_title, publication_year_from NULLS LAST, source_record_id" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY expression_id ORDER BY publication_year_from NULLS LAST, normalized_title, source_record_id) AS seq " +
    " FROM deduped" +
    ") " +
    "INSERT INTO bibliotheque.expression_titles " +
    "(expression_title_id, expression_id, language_code, title_type, title_text, normalized_title, is_preferred, sequence_no) " +
    "SELECT (substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),1,8) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),9,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),13,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),17,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),21,12))::uuid, " +
    "expression_id, language_code, CASE WHEN seq=1 THEN 'preferred' ELSE 'variant' END, title_text, normalized_title, (seq=1), seq::integer FROM ranked " +
    "ON CONFLICT (expression_title_id) DO NOTHING",
  "INSERT INTO bibliotheque.subjects (subject_id, subject_type, record_status) " +
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 AND raw_code <> 'und' " +
    "ON CONFLICT (raw_code) DO NOTHING",
  "CREATE TEMP TABLE tmp_ol_record_langs ON COMMIT DROP AS " +
    "WITH recognized AS (" +
    " SELECT DISTINCT s.source_record_id, s.work_id, lm.code AS language_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages') = 'array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l " +
    " JOIN tmp_ol_language_map lm ON lm.raw_code = lower(split_part(COALESCE(l->>'key',''), '/', 3))" +
    ") " +
    "SELECT * FROM recognized " +
    "UNION ALL " +
    "SELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code " +
    "FROM tmp_ol_source_work s WHERE NOT EXISTS (SELECT 1 FROM recognized r WHERE r.source_record_id = s.source_record_id)",
  "CREATE TEMP TABLE tmp_ol_work_langs ON COMMIT DROP AS " +
    "WITH counts AS (" +
    " SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count " +
    " FROM tmp_ol_record_langs GROUP BY work_id, language_code" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY source_count DESC, language_code NULLS LAST) AS lang_rank " +
    " FROM counts" +
    ") " +
    "SELECT work_id, language_code, source_count, lang_rank, " +
    "(substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12))::uuid AS expression_id " +
    "FROM ranked",
  "CREATE TEMP TABLE tmp_ol_subjects ON COMMIT DROP AS " +
    "WITH raw_terms AS (" +
    " SELECT s.source_record_id, s.work_id, term.value AS label, term.ordinality::integer AS sequence_no, " +
    " lower(regexp_replace(BTRIM(term.value), '\\s+', ' ', 'g')) AS normalized_label " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.payload->'subjects') = 'array' THEN s.payload->'subjects' ELSE '[]'::jsonb END) WITH ORDINALITY AS term(value, ordinality)" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (source_record_id, work_id, normalized_label) source_record_id, work_id, label, sequence_no, normalized_label " +
    " FROM raw_terms WHERE normalized_label <> '' " +
    " ORDER BY source_record_id, work_id, normalized_label, sequence_no" +
    ") " +
    "SELECT *, " +
    "(substr(md5('openlibrary-subject-v1:' || normalized_label),1,8) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),9,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),13,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),17,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),21,12))::uuid AS subject_id " +
    "FROM deduped",
  "CREATE TEMP TABLE tmp_ol_work_classification ON COMMIT DROP AS " +
    "SELECT s.work_id, string_agg(DISTINCT lower(BTRIM(term.value)), ' | ') AS subject_text " +
    "FROM tmp_ol_source_work s " +
    "CROSS JOIN LATERAL jsonb_array_elements_text(" +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'subjects')='array' THEN s.payload->'subjects' END,'[]'::jsonb) || " +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'lc_classifications')='array' THEN s.payload->'lc_classifications' END,'[]'::jsonb)" +
    ") AS term(value) " +
    "GROUP BY s.work_id",
  "CREATE TEMP TABLE tmp_ol_work_disciplines ON COMMIT DROP AS " +
    "WITH rules(discipline_code, priority, pattern) AS (VALUES " +
    "('math',1,'(mathematics|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|differential equation|linear algebra)')," +
    "('physics',2,'(physics|quantum|thermodynamic|relativity|electromagnet|optics|acoustics|astrophysics)')," +
    "('chemistry',3,'(chemistry|chemical science|organic chemistry|inorganic chemistry|analytical chemistry|biochemistry)')," +
    "('biology',4,'(biology|biological|botany|zoology|ecology|genetics|microbiology|evolution|cell biology|molecular biology|anatomy|physiology|biotechnology)')," +
    "('medicine',5,'(medicine|medical science|health sciences|clinical|surgery|nursing|pharmacy|public health|epidemiology|pathology|health care)')," +
    "('computing',6,'(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithm|data processing|computer network|database|cybersecurity)')," +
    "('earth',7,'(geology|geoscience|earth science|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)')," +
    "('engineering',8,'(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace|robotics|materials science|industrial engineering)')," +
    "('humanities',9,'(social science|sociology|psychology|economics|political science|education|linguistics|philosophy|history|anthropology|archaeology|demography|pedagogy)')," +
    "('natural',10,'(natural sciences|natural science|environmental science|natural history)')" +
    "), matches AS (" +
    " SELECT DISTINCT c.work_id, r.discipline_code, r.priority FROM tmp_ol_work_classification c JOIN rules r ON c.subject_text ~* r.pattern" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY priority, discipline_code) AS rank_no FROM matches" +
    ") SELECT work_id, discipline_code, (rank_no=1) AS is_primary FROM ranked",
  "CREATE TEMP TABLE tmp_ol_work_publication_types ON COMMIT DROP AS " +
    "WITH text_by_work AS (" +
    " SELECT work_id, string_agg(lower(COALESCE(title_text,'') || ' ' || COALESCE(payload->>'notes','')), ' | ') AS text " +
    " FROM tmp_ol_source_work GROUP BY work_id" +
    "), typed AS (" +
    " SELECT work_id, CASE " +
    " WHEN text ~* '(thesis|dissertation)' THEN 'thesis' " +
    " WHEN text ~* '(conference proceedings|proceedings|congresses|conference papers)' THEN 'proceedings' " +
    " WHEN text ~* '(^|[^a-z])report([^a-z]|$)' THEN 'report' " +
    " WHEN text ~* '(journal article|research article)' THEN 'article' " +
    " ELSE 'book' END AS publication_type_code FROM text_by_work" +
    ") SELECT DISTINCT ON (work_id) work_id, publication_type_code FROM typed ORDER BY work_id"
];

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.languages (code, name_native, name_english) " +
    "SELECT DISTINCT ON (code) code, name_native, name_english FROM tmp_ol_language_map ORDER BY code, raw_code " +
    "ON CONFLICT (code) DO NOTHING",
  "INSERT INTO bibliotheque.work_expressions (expression_id, work_id, expression_type, record_status) " +
    "SELECT expression_id, work_id, 'other', 'provisional' FROM tmp_ol_work_langs " +
    "ON CONFLICT (expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.expression_languages (expression_id, language_code, is_primary, language_role) " +
    "SELECT expression_id, language_code, TRUE, 'content' FROM tmp_ol_work_langs WHERE language_code IS NOT NULL " +
    "ON CONFLICT (expression_id, language_code) DO NOTHING",
  "WITH candidates AS (" +
    " SELECT w.expression_id, rl.language_code, s.source_record_id, s.title_text, s.publication_year_from, " +
    " lower(regexp_replace(BTRIM(s.title_text), '\\s+', ' ', 'g')) AS normalized_title " +
    " FROM tmp_ol_source_work s JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    " JOIN tmp_ol_work_langs w ON w.work_id=rl.work_id AND w.language_code IS NOT DISTINCT FROM rl.language_code " +
    " WHERE NULLIF(BTRIM(s.title_text),'') IS NOT NULL" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (expression_id, normalized_title) * FROM candidates " +
    " ORDER BY expression_id, normalized_title, publication_year_from NULLS LAST, source_record_id" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY expression_id ORDER BY publication_year_from NULLS LAST, normalized_title, source_record_id) AS seq " +
    " FROM deduped" +
    ") " +
    "INSERT INTO bibliotheque.expression_titles " +
    "(expression_title_id, expression_id, language_code, title_type, title_text, normalized_title, is_preferred, sequence_no) " +
    "SELECT (substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),1,8) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),9,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),13,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),17,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),21,12))::uuid, " +
    "expression_id, language_code, CASE WHEN seq=1 THEN 'preferred' ELSE 'variant' END, title_text, normalized_title, (seq=1), seq::integer FROM ranked " +
    "ON CONFLICT (expression_title_id) DO NOTHING",
  "INSERT INTO bibliotheque.edition_expressions (edition_id, work_id, expression_id) " +
    "SELECT DISTINCT s.edition_id, s.work_id, wl.expression_id " +
    "FROM tmp_ol_source_work s " +
    "JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    "JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "WITH edition_ids AS (" +
    " SELECT DISTINCT edition_id, upper(regexp_replace(COALESCE(payload->>'key', external_record_id), '^/books/', '')) AS olid " +
    " FROM tmp_ol_source_work" +
    ") INSERT INTO bibliotheque.bibliographic_identifiers (scheme_code, identifier_value, normalized_value, edition_id, is_preferred) " +
    "SELECT 'olid', olid, olid, edition_id, FALSE FROM edition_ids WHERE olid ~ '^OL[0-9]+M
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments, " +
  "(SELECT count(DISTINCT edition_id) FROM bibliotheque.edition_expressions WHERE edition_id IN (SELECT edition_id FROM tmp_ol_source_work))::bigint AS edition_expression_links, " +
  "(SELECT count(*) FROM bibliotheque.bibliographic_identifiers WHERE scheme_code='olid' AND edition_id IN (SELECT edition_id FROM tmp_ol_source_work))::bigint AS edition_olid_identifiers, " +
  "(SELECT count(*) FROM bibliotheque.bibliographic_identifiers WHERE scheme_code='olid' AND work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_olid_identifiers";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links, " +
  "(SELECT count(*) FROM bibliotheque.edition_expressions WHERE edition_id IN (SELECT edition_id FROM tmp_ol_source_work))::bigint AS edition_expression_links, " +
  "(SELECT count(*) FROM bibliotheque.bibliographic_identifiers WHERE scheme_code='olid' AND edition_id IN (SELECT edition_id FROM tmp_ol_source_work))::bigint AS edition_olid_identifiers, " +
  "(SELECT count(*) FROM bibliotheque.bibliographic_identifiers WHERE scheme_code='olid' AND work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_olid_identifiers";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 AND raw_code <> 'und' " +
    "ON CONFLICT (raw_code) DO NOTHING",
  "CREATE TEMP TABLE tmp_ol_record_langs ON COMMIT DROP AS " +
    "WITH recognized AS (" +
    " SELECT DISTINCT s.source_record_id, s.work_id, lm.code AS language_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages') = 'array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l " +
    " JOIN tmp_ol_language_map lm ON lm.raw_code = lower(split_part(COALESCE(l->>'key',''), '/', 3))" +
    ") " +
    "SELECT * FROM recognized " +
    "UNION ALL " +
    "SELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code " +
    "FROM tmp_ol_source_work s WHERE NOT EXISTS (SELECT 1 FROM recognized r WHERE r.source_record_id = s.source_record_id)",
  "CREATE TEMP TABLE tmp_ol_work_langs ON COMMIT DROP AS " +
    "WITH counts AS (" +
    " SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count " +
    " FROM tmp_ol_record_langs GROUP BY work_id, language_code" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY source_count DESC, language_code NULLS LAST) AS lang_rank " +
    " FROM counts" +
    ") " +
    "SELECT work_id, language_code, source_count, lang_rank, " +
    "(substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12))::uuid AS expression_id " +
    "FROM ranked",
  "CREATE TEMP TABLE tmp_ol_subjects ON COMMIT DROP AS " +
    "WITH raw_terms AS (" +
    " SELECT s.source_record_id, s.work_id, term.value AS label, term.ordinality::integer AS sequence_no, " +
    " lower(regexp_replace(BTRIM(term.value), '\\s+', ' ', 'g')) AS normalized_label " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.payload->'subjects') = 'array' THEN s.payload->'subjects' ELSE '[]'::jsonb END) WITH ORDINALITY AS term(value, ordinality)" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (source_record_id, work_id, normalized_label) source_record_id, work_id, label, sequence_no, normalized_label " +
    " FROM raw_terms WHERE normalized_label <> '' " +
    " ORDER BY source_record_id, work_id, normalized_label, sequence_no" +
    ") " +
    "SELECT *, " +
    "(substr(md5('openlibrary-subject-v1:' || normalized_label),1,8) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),9,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),13,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),17,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),21,12))::uuid AS subject_id " +
    "FROM deduped",
  "CREATE TEMP TABLE tmp_ol_work_classification ON COMMIT DROP AS " +
    "SELECT s.work_id, string_agg(DISTINCT lower(BTRIM(term.value)), ' | ') AS subject_text " +
    "FROM tmp_ol_source_work s " +
    "CROSS JOIN LATERAL jsonb_array_elements_text(" +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'subjects')='array' THEN s.payload->'subjects' END,'[]'::jsonb) || " +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'lc_classifications')='array' THEN s.payload->'lc_classifications' END,'[]'::jsonb)" +
    ") AS term(value) " +
    "GROUP BY s.work_id",
  "CREATE TEMP TABLE tmp_ol_work_disciplines ON COMMIT DROP AS " +
    "WITH rules(discipline_code, priority, pattern) AS (VALUES " +
    "('math',1,'(mathematics|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|differential equation|linear algebra)')," +
    "('physics',2,'(physics|quantum|thermodynamic|relativity|electromagnet|optics|acoustics|astrophysics)')," +
    "('chemistry',3,'(chemistry|chemical science|organic chemistry|inorganic chemistry|analytical chemistry|biochemistry)')," +
    "('biology',4,'(biology|biological|botany|zoology|ecology|genetics|microbiology|evolution|cell biology|molecular biology|anatomy|physiology|biotechnology)')," +
    "('medicine',5,'(medicine|medical science|health sciences|clinical|surgery|nursing|pharmacy|public health|epidemiology|pathology|health care)')," +
    "('computing',6,'(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithm|data processing|computer network|database|cybersecurity)')," +
    "('earth',7,'(geology|geoscience|earth science|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)')," +
    "('engineering',8,'(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace|robotics|materials science|industrial engineering)')," +
    "('humanities',9,'(social science|sociology|psychology|economics|political science|education|linguistics|philosophy|history|anthropology|archaeology|demography|pedagogy)')," +
    "('natural',10,'(natural sciences|natural science|environmental science|natural history)')" +
    "), matches AS (" +
    " SELECT DISTINCT c.work_id, r.discipline_code, r.priority FROM tmp_ol_work_classification c JOIN rules r ON c.subject_text ~* r.pattern" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY priority, discipline_code) AS rank_no FROM matches" +
    ") SELECT work_id, discipline_code, (rank_no=1) AS is_primary FROM ranked",
  "CREATE TEMP TABLE tmp_ol_work_publication_types ON COMMIT DROP AS " +
    "WITH text_by_work AS (" +
    " SELECT work_id, string_agg(lower(COALESCE(title_text,'') || ' ' || COALESCE(payload->>'notes','')), ' | ') AS text " +
    " FROM tmp_ol_source_work GROUP BY work_id" +
    "), typed AS (" +
    " SELECT work_id, CASE " +
    " WHEN text ~* '(thesis|dissertation)' THEN 'thesis' " +
    " WHEN text ~* '(conference proceedings|proceedings|congresses|conference papers)' THEN 'proceedings' " +
    " WHEN text ~* '(^|[^a-z])report([^a-z]|$)' THEN 'report' " +
    " WHEN text ~* '(journal article|research article)' THEN 'article' " +
    " ELSE 'book' END AS publication_type_code FROM text_by_work" +
    ") SELECT DISTINCT ON (work_id) work_id, publication_type_code FROM typed ORDER BY work_id"
];

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.languages (code, name_native, name_english) " +
    "SELECT DISTINCT ON (code) code, name_native, name_english FROM tmp_ol_language_map ORDER BY code, raw_code " +
    "ON CONFLICT (code) DO NOTHING",
  "INSERT INTO bibliotheque.work_expressions (expression_id, work_id, expression_type, record_status) " +
    "SELECT expression_id, work_id, 'other', 'provisional' FROM tmp_ol_work_langs " +
    "ON CONFLICT (expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.expression_languages (expression_id, language_code, is_primary, language_role) " +
    "SELECT expression_id, language_code, TRUE, 'content' FROM tmp_ol_work_langs WHERE language_code IS NOT NULL " +
    "ON CONFLICT (expression_id, language_code) DO NOTHING",
  "WITH candidates AS (" +
    " SELECT w.expression_id, rl.language_code, s.source_record_id, s.title_text, s.publication_year_from, " +
    " lower(regexp_replace(BTRIM(s.title_text), '\\s+', ' ', 'g')) AS normalized_title " +
    " FROM tmp_ol_source_work s JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    " JOIN tmp_ol_work_langs w ON w.work_id=rl.work_id AND w.language_code IS NOT DISTINCT FROM rl.language_code " +
    " WHERE NULLIF(BTRIM(s.title_text),'') IS NOT NULL" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (expression_id, normalized_title) * FROM candidates " +
    " ORDER BY expression_id, normalized_title, publication_year_from NULLS LAST, source_record_id" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY expression_id ORDER BY publication_year_from NULLS LAST, normalized_title, source_record_id) AS seq " +
    " FROM deduped" +
    ") " +
    "INSERT INTO bibliotheque.expression_titles " +
    "(expression_title_id, expression_id, language_code, title_type, title_text, normalized_title, is_preferred, sequence_no) " +
    "SELECT (substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),1,8) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),9,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),13,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),17,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),21,12))::uuid, " +
    "expression_id, language_code, CASE WHEN seq=1 THEN 'preferred' ELSE 'variant' END, title_text, normalized_title, (seq=1), seq::integer FROM ranked " +
    "ON CONFLICT (expression_title_id) DO NOTHING",
  "INSERT INTO bibliotheque.subjects (subject_id, subject_type, record_status) " +
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 " +
    "ON CONFLICT (scheme_code, normalized_value) DO NOTHING",
  "WITH unique_edition_work AS (" +
    " SELECT edition_id, min(work_id::text)::uuid AS work_id FROM tmp_ol_source_work " +
    " GROUP BY edition_id HAVING count(DISTINCT work_id)=1" +
    "), unique_payload_work AS (" +
    " SELECT s.edition_id, min(upper(regexp_replace(w->>'key', '^/works/', ''))) AS work_olid " +
    " FROM (SELECT DISTINCT edition_id, payload FROM tmp_ol_source_work) s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'works')='array' THEN s.payload->'works' ELSE '[]'::jsonb END) w " +
    " GROUP BY s.edition_id HAVING count(DISTINCT upper(regexp_replace(w->>'key', '^/works/', '')))=1" +
    ") INSERT INTO bibliotheque.bibliographic_identifiers (scheme_code, identifier_value, normalized_value, work_id, is_preferred) " +
    "SELECT 'olid', p.work_olid, p.work_olid, u.work_id, FALSE FROM unique_payload_work p " +
    "JOIN unique_edition_work u USING (edition_id) WHERE p.work_olid ~ '^OL[0-9]+W
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 AND raw_code <> 'und' " +
    "ON CONFLICT (raw_code) DO NOTHING",
  "CREATE TEMP TABLE tmp_ol_record_langs ON COMMIT DROP AS " +
    "WITH recognized AS (" +
    " SELECT DISTINCT s.source_record_id, s.work_id, lm.code AS language_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages') = 'array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l " +
    " JOIN tmp_ol_language_map lm ON lm.raw_code = lower(split_part(COALESCE(l->>'key',''), '/', 3))" +
    ") " +
    "SELECT * FROM recognized " +
    "UNION ALL " +
    "SELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code " +
    "FROM tmp_ol_source_work s WHERE NOT EXISTS (SELECT 1 FROM recognized r WHERE r.source_record_id = s.source_record_id)",
  "CREATE TEMP TABLE tmp_ol_work_langs ON COMMIT DROP AS " +
    "WITH counts AS (" +
    " SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count " +
    " FROM tmp_ol_record_langs GROUP BY work_id, language_code" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY source_count DESC, language_code NULLS LAST) AS lang_rank " +
    " FROM counts" +
    ") " +
    "SELECT work_id, language_code, source_count, lang_rank, " +
    "(substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12))::uuid AS expression_id " +
    "FROM ranked",
  "CREATE TEMP TABLE tmp_ol_subjects ON COMMIT DROP AS " +
    "WITH raw_terms AS (" +
    " SELECT s.source_record_id, s.work_id, term.value AS label, term.ordinality::integer AS sequence_no, " +
    " lower(regexp_replace(BTRIM(term.value), '\\s+', ' ', 'g')) AS normalized_label " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.payload->'subjects') = 'array' THEN s.payload->'subjects' ELSE '[]'::jsonb END) WITH ORDINALITY AS term(value, ordinality)" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (source_record_id, work_id, normalized_label) source_record_id, work_id, label, sequence_no, normalized_label " +
    " FROM raw_terms WHERE normalized_label <> '' " +
    " ORDER BY source_record_id, work_id, normalized_label, sequence_no" +
    ") " +
    "SELECT *, " +
    "(substr(md5('openlibrary-subject-v1:' || normalized_label),1,8) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),9,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),13,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),17,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),21,12))::uuid AS subject_id " +
    "FROM deduped",
  "CREATE TEMP TABLE tmp_ol_work_classification ON COMMIT DROP AS " +
    "SELECT s.work_id, string_agg(DISTINCT lower(BTRIM(term.value)), ' | ') AS subject_text " +
    "FROM tmp_ol_source_work s " +
    "CROSS JOIN LATERAL jsonb_array_elements_text(" +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'subjects')='array' THEN s.payload->'subjects' END,'[]'::jsonb) || " +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'lc_classifications')='array' THEN s.payload->'lc_classifications' END,'[]'::jsonb)" +
    ") AS term(value) " +
    "GROUP BY s.work_id",
  "CREATE TEMP TABLE tmp_ol_work_disciplines ON COMMIT DROP AS " +
    "WITH rules(discipline_code, priority, pattern) AS (VALUES " +
    "('math',1,'(mathematics|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|differential equation|linear algebra)')," +
    "('physics',2,'(physics|quantum|thermodynamic|relativity|electromagnet|optics|acoustics|astrophysics)')," +
    "('chemistry',3,'(chemistry|chemical science|organic chemistry|inorganic chemistry|analytical chemistry|biochemistry)')," +
    "('biology',4,'(biology|biological|botany|zoology|ecology|genetics|microbiology|evolution|cell biology|molecular biology|anatomy|physiology|biotechnology)')," +
    "('medicine',5,'(medicine|medical science|health sciences|clinical|surgery|nursing|pharmacy|public health|epidemiology|pathology|health care)')," +
    "('computing',6,'(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithm|data processing|computer network|database|cybersecurity)')," +
    "('earth',7,'(geology|geoscience|earth science|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)')," +
    "('engineering',8,'(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace|robotics|materials science|industrial engineering)')," +
    "('humanities',9,'(social science|sociology|psychology|economics|political science|education|linguistics|philosophy|history|anthropology|archaeology|demography|pedagogy)')," +
    "('natural',10,'(natural sciences|natural science|environmental science|natural history)')" +
    "), matches AS (" +
    " SELECT DISTINCT c.work_id, r.discipline_code, r.priority FROM tmp_ol_work_classification c JOIN rules r ON c.subject_text ~* r.pattern" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY priority, discipline_code) AS rank_no FROM matches" +
    ") SELECT work_id, discipline_code, (rank_no=1) AS is_primary FROM ranked",
  "CREATE TEMP TABLE tmp_ol_work_publication_types ON COMMIT DROP AS " +
    "WITH text_by_work AS (" +
    " SELECT work_id, string_agg(lower(COALESCE(title_text,'') || ' ' || COALESCE(payload->>'notes','')), ' | ') AS text " +
    " FROM tmp_ol_source_work GROUP BY work_id" +
    "), typed AS (" +
    " SELECT work_id, CASE " +
    " WHEN text ~* '(thesis|dissertation)' THEN 'thesis' " +
    " WHEN text ~* '(conference proceedings|proceedings|congresses|conference papers)' THEN 'proceedings' " +
    " WHEN text ~* '(^|[^a-z])report([^a-z]|$)' THEN 'report' " +
    " WHEN text ~* '(journal article|research article)' THEN 'article' " +
    " ELSE 'book' END AS publication_type_code FROM text_by_work" +
    ") SELECT DISTINCT ON (work_id) work_id, publication_type_code FROM typed ORDER BY work_id"
];

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.languages (code, name_native, name_english) " +
    "SELECT DISTINCT ON (code) code, name_native, name_english FROM tmp_ol_language_map ORDER BY code, raw_code " +
    "ON CONFLICT (code) DO NOTHING",
  "INSERT INTO bibliotheque.work_expressions (expression_id, work_id, expression_type, record_status) " +
    "SELECT expression_id, work_id, 'other', 'provisional' FROM tmp_ol_work_langs " +
    "ON CONFLICT (expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.expression_languages (expression_id, language_code, is_primary, language_role) " +
    "SELECT expression_id, language_code, TRUE, 'content' FROM tmp_ol_work_langs WHERE language_code IS NOT NULL " +
    "ON CONFLICT (expression_id, language_code) DO NOTHING",
  "WITH candidates AS (" +
    " SELECT w.expression_id, rl.language_code, s.source_record_id, s.title_text, s.publication_year_from, " +
    " lower(regexp_replace(BTRIM(s.title_text), '\\s+', ' ', 'g')) AS normalized_title " +
    " FROM tmp_ol_source_work s JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    " JOIN tmp_ol_work_langs w ON w.work_id=rl.work_id AND w.language_code IS NOT DISTINCT FROM rl.language_code " +
    " WHERE NULLIF(BTRIM(s.title_text),'') IS NOT NULL" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (expression_id, normalized_title) * FROM candidates " +
    " ORDER BY expression_id, normalized_title, publication_year_from NULLS LAST, source_record_id" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY expression_id ORDER BY publication_year_from NULLS LAST, normalized_title, source_record_id) AS seq " +
    " FROM deduped" +
    ") " +
    "INSERT INTO bibliotheque.expression_titles " +
    "(expression_title_id, expression_id, language_code, title_type, title_text, normalized_title, is_preferred, sequence_no) " +
    "SELECT (substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),1,8) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),9,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),13,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),17,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),21,12))::uuid, " +
    "expression_id, language_code, CASE WHEN seq=1 THEN 'preferred' ELSE 'variant' END, title_text, normalized_title, (seq=1), seq::integer FROM ranked " +
    "ON CONFLICT (expression_title_id) DO NOTHING",
  "INSERT INTO bibliotheque.subjects (subject_id, subject_type, record_status) " +
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 " +
    "ON CONFLICT (scheme_code, normalized_value) DO NOTHING",
  "INSERT INTO bibliotheque.subjects (subject_id, subject_type, record_status) " +
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
 AND raw_code <> 'und' " +
    "ON CONFLICT (raw_code) DO NOTHING",
  "CREATE TEMP TABLE tmp_ol_record_langs ON COMMIT DROP AS " +
    "WITH recognized AS (" +
    " SELECT DISTINCT s.source_record_id, s.work_id, lm.code AS language_code " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'languages') = 'array' THEN s.payload->'languages' ELSE '[]'::jsonb END) l " +
    " JOIN tmp_ol_language_map lm ON lm.raw_code = lower(split_part(COALESCE(l->>'key',''), '/', 3))" +
    ") " +
    "SELECT * FROM recognized " +
    "UNION ALL " +
    "SELECT DISTINCT s.source_record_id, s.work_id, NULL::text AS language_code " +
    "FROM tmp_ol_source_work s WHERE NOT EXISTS (SELECT 1 FROM recognized r WHERE r.source_record_id = s.source_record_id)",
  "CREATE TEMP TABLE tmp_ol_work_langs ON COMMIT DROP AS " +
    "WITH counts AS (" +
    " SELECT work_id, language_code, count(DISTINCT source_record_id)::integer AS source_count " +
    " FROM tmp_ol_record_langs GROUP BY work_id, language_code" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY source_count DESC, language_code NULLS LAST) AS lang_rank " +
    " FROM counts" +
    ") " +
    "SELECT work_id, language_code, source_count, lang_rank, " +
    "(substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),1,8) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),9,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),13,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),17,4) || '-' || " +
    " substr(md5('openlibrary-expression-v1:' || work_id::text || ':' || COALESCE(language_code,'und')),21,12))::uuid AS expression_id " +
    "FROM ranked",
  "CREATE TEMP TABLE tmp_ol_subjects ON COMMIT DROP AS " +
    "WITH raw_terms AS (" +
    " SELECT s.source_record_id, s.work_id, term.value AS label, term.ordinality::integer AS sequence_no, " +
    " lower(regexp_replace(BTRIM(term.value), '\\s+', ' ', 'g')) AS normalized_label " +
    " FROM tmp_ol_source_work s " +
    " CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.payload->'subjects') = 'array' THEN s.payload->'subjects' ELSE '[]'::jsonb END) WITH ORDINALITY AS term(value, ordinality)" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (source_record_id, work_id, normalized_label) source_record_id, work_id, label, sequence_no, normalized_label " +
    " FROM raw_terms WHERE normalized_label <> '' " +
    " ORDER BY source_record_id, work_id, normalized_label, sequence_no" +
    ") " +
    "SELECT *, " +
    "(substr(md5('openlibrary-subject-v1:' || normalized_label),1,8) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),9,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),13,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),17,4) || '-' || " +
    " substr(md5('openlibrary-subject-v1:' || normalized_label),21,12))::uuid AS subject_id " +
    "FROM deduped",
  "CREATE TEMP TABLE tmp_ol_work_classification ON COMMIT DROP AS " +
    "SELECT s.work_id, string_agg(DISTINCT lower(BTRIM(term.value)), ' | ') AS subject_text " +
    "FROM tmp_ol_source_work s " +
    "CROSS JOIN LATERAL jsonb_array_elements_text(" +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'subjects')='array' THEN s.payload->'subjects' END,'[]'::jsonb) || " +
    "COALESCE(CASE WHEN jsonb_typeof(s.payload->'lc_classifications')='array' THEN s.payload->'lc_classifications' END,'[]'::jsonb)" +
    ") AS term(value) " +
    "GROUP BY s.work_id",
  "CREATE TEMP TABLE tmp_ol_work_disciplines ON COMMIT DROP AS " +
    "WITH rules(discipline_code, priority, pattern) AS (VALUES " +
    "('math',1,'(mathematics|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|differential equation|linear algebra)')," +
    "('physics',2,'(physics|quantum|thermodynamic|relativity|electromagnet|optics|acoustics|astrophysics)')," +
    "('chemistry',3,'(chemistry|chemical science|organic chemistry|inorganic chemistry|analytical chemistry|biochemistry)')," +
    "('biology',4,'(biology|biological|botany|zoology|ecology|genetics|microbiology|evolution|cell biology|molecular biology|anatomy|physiology|biotechnology)')," +
    "('medicine',5,'(medicine|medical science|health sciences|clinical|surgery|nursing|pharmacy|public health|epidemiology|pathology|health care)')," +
    "('computing',6,'(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithm|data processing|computer network|database|cybersecurity)')," +
    "('earth',7,'(geology|geoscience|earth science|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)')," +
    "('engineering',8,'(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace|robotics|materials science|industrial engineering)')," +
    "('humanities',9,'(social science|sociology|psychology|economics|political science|education|linguistics|philosophy|history|anthropology|archaeology|demography|pedagogy)')," +
    "('natural',10,'(natural sciences|natural science|environmental science|natural history)')" +
    "), matches AS (" +
    " SELECT DISTINCT c.work_id, r.discipline_code, r.priority FROM tmp_ol_work_classification c JOIN rules r ON c.subject_text ~* r.pattern" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY work_id ORDER BY priority, discipline_code) AS rank_no FROM matches" +
    ") SELECT work_id, discipline_code, (rank_no=1) AS is_primary FROM ranked",
  "CREATE TEMP TABLE tmp_ol_work_publication_types ON COMMIT DROP AS " +
    "WITH text_by_work AS (" +
    " SELECT work_id, string_agg(lower(COALESCE(title_text,'') || ' ' || COALESCE(payload->>'notes','')), ' | ') AS text " +
    " FROM tmp_ol_source_work GROUP BY work_id" +
    "), typed AS (" +
    " SELECT work_id, CASE " +
    " WHEN text ~* '(thesis|dissertation)' THEN 'thesis' " +
    " WHEN text ~* '(conference proceedings|proceedings|congresses|conference papers)' THEN 'proceedings' " +
    " WHEN text ~* '(^|[^a-z])report([^a-z]|$)' THEN 'report' " +
    " WHEN text ~* '(journal article|research article)' THEN 'article' " +
    " ELSE 'book' END AS publication_type_code FROM text_by_work" +
    ") SELECT DISTINCT ON (work_id) work_id, publication_type_code FROM typed ORDER BY work_id"
];

export const APPLY_STATEMENTS = [
  "INSERT INTO bibliotheque.languages (code, name_native, name_english) " +
    "SELECT DISTINCT ON (code) code, name_native, name_english FROM tmp_ol_language_map ORDER BY code, raw_code " +
    "ON CONFLICT (code) DO NOTHING",
  "INSERT INTO bibliotheque.work_expressions (expression_id, work_id, expression_type, record_status) " +
    "SELECT expression_id, work_id, 'other', 'provisional' FROM tmp_ol_work_langs " +
    "ON CONFLICT (expression_id) DO NOTHING",
  "INSERT INTO bibliotheque.expression_languages (expression_id, language_code, is_primary, language_role) " +
    "SELECT expression_id, language_code, TRUE, 'content' FROM tmp_ol_work_langs WHERE language_code IS NOT NULL " +
    "ON CONFLICT (expression_id, language_code) DO NOTHING",
  "WITH candidates AS (" +
    " SELECT w.expression_id, rl.language_code, s.source_record_id, s.title_text, s.publication_year_from, " +
    " lower(regexp_replace(BTRIM(s.title_text), '\\s+', ' ', 'g')) AS normalized_title " +
    " FROM tmp_ol_source_work s JOIN tmp_ol_record_langs rl ON rl.source_record_id=s.source_record_id AND rl.work_id=s.work_id " +
    " JOIN tmp_ol_work_langs w ON w.work_id=rl.work_id AND w.language_code IS NOT DISTINCT FROM rl.language_code " +
    " WHERE NULLIF(BTRIM(s.title_text),'') IS NOT NULL" +
    "), deduped AS (" +
    " SELECT DISTINCT ON (expression_id, normalized_title) * FROM candidates " +
    " ORDER BY expression_id, normalized_title, publication_year_from NULLS LAST, source_record_id" +
    "), ranked AS (" +
    " SELECT *, row_number() OVER (PARTITION BY expression_id ORDER BY publication_year_from NULLS LAST, normalized_title, source_record_id) AS seq " +
    " FROM deduped" +
    ") " +
    "INSERT INTO bibliotheque.expression_titles " +
    "(expression_title_id, expression_id, language_code, title_type, title_text, normalized_title, is_preferred, sequence_no) " +
    "SELECT (substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),1,8) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),9,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),13,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),17,4) || '-' || " +
    "substr(md5('openlibrary-title-v1:' || expression_id::text || ':' || normalized_title),21,12))::uuid, " +
    "expression_id, language_code, CASE WHEN seq=1 THEN 'preferred' ELSE 'variant' END, title_text, normalized_title, (seq=1), seq::integer FROM ranked " +
    "ON CONFLICT (expression_title_id) DO NOTHING",
  "INSERT INTO bibliotheque.subjects (subject_id, subject_type, record_status) " +
    "SELECT DISTINCT subject_id, 'concept', 'provisional' FROM tmp_ol_subjects " +
    "ON CONFLICT (subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.subject_labels (subject_label_id, subject_id, language_code, label_type, label_text, normalized_label, is_preferred) " +
    "SELECT DISTINCT ON (subject_id) " +
    "(substr(md5('openlibrary-subject-label-v1:' || subject_id::text),1,8) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),9,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),13,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),17,4) || '-' || " +
    "substr(md5('openlibrary-subject-label-v1:' || subject_id::text),21,12))::uuid, " +
    "subject_id, NULL, 'preferred', label, normalized_label, TRUE FROM tmp_ol_subjects ORDER BY subject_id, label " +
    "ON CONFLICT (subject_label_id) DO NOTHING",
  "INSERT INTO bibliotheque.work_subjects (work_id, subject_id, relevance_code, sequence_no) " +
    "SELECT DISTINCT ON (work_id, subject_id) work_id, subject_id, 'source_subject', sequence_no FROM tmp_ol_subjects " +
    "ORDER BY work_id, subject_id, sequence_no ON CONFLICT (work_id, subject_id) DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, work_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, work_id, 'describes', 'exact', 0.990 FROM tmp_ol_source_work " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, expression_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT rl.source_record_id, wl.expression_id, 'describes', 'exact', 0.990 " +
    "FROM tmp_ol_record_langs rl JOIN tmp_ol_work_langs wl ON wl.work_id=rl.work_id AND wl.language_code IS NOT DISTINCT FROM rl.language_code " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.source_record_links (source_record_id, subject_id, link_type, match_method, confidence) " +
    "SELECT DISTINCT source_record_id, subject_id, 'describes', 'exact', 0.950 FROM tmp_ol_subjects " +
    "ON CONFLICT DO NOTHING",
  "INSERT INTO bibliotheque.work_disciplines (work_id, discipline_code, is_primary) " +
    "SELECT work_id, discipline_code, is_primary FROM tmp_ol_work_disciplines " +
    "ON CONFLICT (work_id, discipline_code) DO NOTHING",
  "INSERT INTO bibliotheque.work_publication_types (work_id, publication_type_code, is_primary) " +
    "SELECT work_id, publication_type_code, TRUE FROM tmp_ol_work_publication_types " +
    "ON CONFLICT (work_id, publication_type_code) DO NOTHING"
];

export const PREVIEW_SQL =
  "SELECT " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_source_work)::bigint AS works_seen, " +
  "(SELECT count(*) FROM tmp_ol_source_work)::bigint AS edition_work_source_rows, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs)::bigint AS works_with_expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_work_langs)::bigint AS expression_candidates, " +
  "(SELECT count(*) FROM tmp_ol_record_langs WHERE language_code IS NOT NULL)::bigint AS language_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_langs WHERE language_code IS NOT NULL)::bigint AS works_with_known_language, " +
  "(SELECT count(*) FROM tmp_ol_subjects)::bigint AS subject_observations, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_subjects)::bigint AS works_with_subjects, " +
  "(SELECT count(DISTINCT work_id) FROM tmp_ol_work_disciplines)::bigint AS scientifically_classified_works, " +
  "(SELECT count(*) FROM tmp_ol_work_disciplines)::bigint AS discipline_assignments, " +
  "(SELECT count(*) FROM tmp_ol_work_publication_types)::bigint AS publication_type_assignments";

const AFTER_SQL =
  "SELECT " +
  "(SELECT count(*) FROM bibliotheque.work_expressions we JOIN bibliotheque.works w USING(work_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=w.work_id))::bigint AS expressions_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_titles et JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS titles_for_pilot, " +
  "(SELECT count(*) FROM bibliotheque.expression_languages el JOIN bibliotheque.work_expressions we USING(expression_id) WHERE EXISTS (SELECT 1 FROM tmp_ol_source_work s WHERE s.work_id=we.work_id))::bigint AS languages_for_pilot, " +
  "(SELECT count(DISTINCT work_id) FROM bibliotheque.work_disciplines WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS classified_works, " +
  "(SELECT count(*) FROM bibliotheque.work_subjects WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS work_subject_links, " +
  "(SELECT count(*) FROM bibliotheque.work_publication_types WHERE work_id IN (SELECT work_id FROM tmp_ol_source_work))::bigint AS publication_type_links";

function parseArgs(argv) {
  const args = { apply: false, branchId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--target-branch-id") args.branchId = argv[++i] ?? "";
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

export async function reconcileOpenLibraryCatalogue({ apply = false, branchId = "", connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required.");
  if (apply && (branchId !== EXPECTED_BRANCH || process.env.NEXUS_IMPORT_ALLOWED_BRANCH_ID !== EXPECTED_BRANCH)) {
    throw new Error("Write refused: both --target-branch-id and NEXUS_IMPORT_ALLOWED_BRANCH_ID must match the approved validation branch.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, ssl: { rejectUnauthorized: true } });
  const client = await pool.connect();
  try {
    const identity = await client.query("SELECT current_database() AS database_name, current_setting('neon.branch_id', true) AS neon_branch_id");
    if (identity.rows[0]?.database_name !== "neondb" || identity.rows[0]?.neon_branch_id !== EXPECTED_BRANCH) {
      throw new Error("Target refused: live Neon database/branch identity does not match the pinned validation branch.");
    }
    await client.query("BEGIN");
    try {
      for (const statement of SETUP_STATEMENTS) await client.query(statement);
      const preview = (await client.query(PREVIEW_SQL)).rows[0];
      if (apply) {
        for (const statement of APPLY_STATEMENTS) await client.query(statement);
        const after = (await client.query(AFTER_SQL)).rows[0];
        await client.query("COMMIT");
        return { mode: "applied", target_branch_id: EXPECTED_BRANCH, before: preview, after };
      }
      await client.query("ROLLBACK");
      return { mode: "dry-run", target_branch_id: EXPECTED_BRANCH, preview, database_mutated: false };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write("Open Library canonical reconciliation for the validation branch.\n" +
      "Dry-run: node scripts/reconcile-openlibrary-catalogue.mjs\n" +
      "Apply: NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd node scripts/reconcile-openlibrary-catalogue.mjs --apply --target-branch-id br-lingering-mud-becn8dmd\n" +
      "The reconciliation is insert-only and idempotent; it never deletes or rewrites existing catalogue rows.\n");
    return;
  }
  const result = await reconcileOpenLibraryCatalogue({ apply: args.apply, branchId: args.branchId });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
