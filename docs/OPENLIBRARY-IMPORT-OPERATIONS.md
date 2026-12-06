# Open Library bulk-ingestion runbook

This workflow prepares and validates a reviewable import plan for the Bibliotheque Scientifique catalogue. It does not write to Neon.

## Scope and source policy

- Use the official monthly Open Library dumps for bulk extraction. The public Search API is for low-volume discovery, not mass harvesting.
- Keep Edition, Work and Author records separate. Preserve the source identifier, source revision and original JSON payload.
- Restrict selection to scientific/research evidence and publication years 1720–2026. The first planned lot targets at least 100,000 qualified Edition candidates; 100,000 Editions do not imply 100,000 distinct Works.
- Import bibliographic metadata only. Do not download, copy, proxy or redistribute book files as part of this workflow.
- Rights for metadata and rights for full-text assets are separate questions. Any later asset-ingestion flow requires item-level rights evidence.

## Commands

Run from the repository root with Node.js 22+:

    node scripts/scan-openlibrary-dump.mjs --editions ./dumps/ol_dump_editions_latest.txt.gz --works ./dumps/ol_dump_works_latest.txt.gz --authors ./dumps/ol_dump_authors_latest.txt.gz --from-year 1720 --to-year 2026 --max-editions 100000 --out-dir ./openlibrary-dump-scan

    node scripts/prepare-openlibrary-import.mjs --input-dir ./openlibrary-dump-scan --out-dir ./openlibrary-import-package --max-editions 100000

    node scripts/verify-openlibrary-package.mjs --package-dir ./openlibrary-import-package

    node scripts/plan-openlibrary-import.mjs --package-dir ./openlibrary-import-package --out-dir ./openlibrary-import-plan --batch-size 500

    node scripts/verify-openlibrary-import-plan.mjs --plan-dir ./openlibrary-import-plan

The scanner, package builder, package verifier, planner and plan verifier are offline tools. They do not read environment variables, connect to Neon, or mutate catalogue records. The scanner now uses `scripts/openlibrary-science-classifier.mjs`: specific controlled subjects, Dewey or Library of Congress evidence, and a strict discipline-specific title fallback. Administrative ephemera, folklore/fiction-only titles, consumer/alternative-health-only material and generic Business & Economics labels do not qualify by themselves. Records without a publication year are marked review-required, not assigned an invented date.

## Actual catalogue mapping

The plan targets the bibliotheque schema and mirrors its normalized model:

- Authors become provisional Agent proposals with preferred and alternate names. Remote identifiers and biographical fields remain review candidates.
- Works become provisional Work + Expression proposals. The title is stored under expression_titles, not on works.
- Editions become provisional Edition proposals with the Edition title statement, publication year, Open Library ID and ISBN candidates.
- Edition-to-Work and Work-to-Agent associations are emitted as relationship proposals.
- Source-to-catalogue links are emitted as provenance proposals.
- Publisher names, free-text subject labels, language observations, inferred sequence order and unsupported identifiers remain visible for human review. They are not silently inserted into controlled reference tables.

Works are proposed as provisional monographs unless the source establishes another Work type; descriptions are preserved. Physical formats are mapped to the controlled Edition type vocabulary. Publication years remain Edition-level. Titles, agents and relationship links are proposed separately, with deterministic IDs and ambiguity checks.

## Batch integrity and canonical execution

Each JSONL file is one transaction boundary. Each operation carries a SHA-256-derived stable operation ID and idempotency key. Dependencies point only to earlier operations. The manifest records each batch checksum, sequence, operation count and boundary IDs.

The canonical executor `scripts/execute-openlibrary-canonical-import.mjs` is dry-run by default:

    node scripts/execute-openlibrary-canonical-import.mjs --package-dir ./openlibrary-import-package --plan-dir ./openlibrary-import-plan

The apply path is restricted to the Neon validation branch and dedicated importer role. It requires both `--target-branch-id br-lingering-mud-becn8dmd` and `NEXUS_IMPORT_ALLOWED_BRANCH_ID=br-lingering-mud-becn8dmd`, plus `DATABASE_IMPORT_URL` (or `DATABASE_URL_UNPOOLED`) for `bibliotheque_importer`. The executor checks the live database, branch and role attributes (`rolsuper=false`, `rolbypassrls=false`) before writing. It creates an import job, commits each batch in a transaction, checkpoints committed batches for resume, validates source payload hashes, records outcomes in `import_records`, uses deterministic IDs and `ON CONFLICT DO NOTHING`, and refuses ambiguous automatic merges. When an Edition is linked to a Work, it also creates the matching `edition_expressions` association. A single language is attached only when recognized and present in the controlled language table; multilingual, unknown or ambiguous language evidence is preserved in the raw source record and is not guessed.

Do not use the web app's `DATABASE_URL` for bulk import. Do not use the Neon `production` branch or a Vercel Production variable. A successful dry-run is not permission to start the 100,000-record lot.

## Existing pilot link backfill

The already-imported pilot has a separate, narrowly scoped Edition–Expression and OLID backfill:

    node scripts/reconcile-openlibrary-edition-links.mjs

This command is dry-run by default. It creates temporary staging tables, reports Edition–Expression and OLID candidate counts, and rolls back its transaction. The apply path requires `bibliotheque_importer`, `--target-branch-id br-lingering-mud-becn8dmd` and the matching `NEXUS_IMPORT_ALLOWED_BRANCH_ID`. It performs only three idempotent inserts: Edition–Expression links, Edition OLIDs and unambiguous Work OLIDs. It does not rewrite Works, Editions, Expressions, titles or source payloads, and never touches Production.

The earlier `scripts/reconcile-openlibrary-catalogue.mjs` remains the insert-only pilot enrichment step for provisional expressions, titles, recognized language links, subject labels, disciplines, publication types and provenance. Its scope is existing records already linked to canonical Editions and Works; it is not a replacement for the bulk canonical executor.

## 100,000-record readiness gate

Do not start the full lot until all checks pass against the actual dump snapshot and manifest:

- scanner `selected` count meets the agreed target; report Edition count, distinct Works, distinct Authors, missing-year review count, exclusions and scientific evidence separately;
- a reviewed sample confirms the selected notices are scientific/research material and catches false positives such as registrant lists, folklore and consumer/alternative-health items;
- package and plan verifiers pass with no missing/conflicting Work–Edition or Work–Author edges;
- canonical-executor dry-run counts are reviewed and a small real-dump pilot on the validation branch confirms schema mapping, rollback/resume and idempotence;
- post-import checks confirm no orphaned relationships, duplicate IDs, ambiguous merges, accidental digital assets or unsupported rights claims.

The preparation branch adds code, tests and operational instructions only. **No new 100,000-record dump scan, import package or bulk import has been executed in this preparation step.** The current database population remains the existing 3,137-Work pilot.
