import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanOpenLibraryDumps } from "./scan-openlibrary-dump.mjs";

function row(type, key, revision, modified, record) {
  return [type, key, String(revision), modified, JSON.stringify(record)].join("\t");
}

test("streams edition and work dumps into separate JSONL files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openlibrary-dump-"));
  try {
    const editionsPath = join(dir, "editions.txt.gz");
    const worksPath = join(dir, "works.txt.gz");
    const authorsPath = join(dir, "authors.txt.gz");
    const scientificEdition = row("/type/edition", "/books/OL100M", 7, "2026-11-01T00:00:00.000000", {
      title: "A book about physics",
      publish_date: "1901",
      publishers: ["Science Press"],
      languages: [{ key: "/languages/eng" }],
      lc_classifications: ["QC23.2"],
      dewey_decimal_class: ["530"],
      notes: "Includes references.",
      physical_format: "Paperback",
      pagination: "100 p.",
      isbn_10: ["0306406152"],
      isbn_13: ["9780306406157"],
      subjects: ["Physics", "Science"],
      works: [{ key: "/works/OL10W" }],
    });
    const nonScientificEdition = row("/type/edition", "/books/OL101M", 2, "2026-11-02T00:00:00.000000", {
      title: "A poetry book",
      publish_date: "1902",
      subjects: ["Poetry"],
      works: [{ key: "/works/OL11W" }],
    });
    const historicalEdition = row("/type/edition", "/books/OL102M", 3, "2026-11-03T00:00:00.000000", {
      title: "Older mathematics",
      publish_date: "1790",
      languages: [{ key: "/languages/fre" }],
      isbn_10: ["0306406152"],
      subjects: ["Mathematics"],
      works: [{ key: "/works/OL12W" }],
    });
    const undatedScientificEdition = row("/type/edition", "/books/OL103M", 1, "2026-11-03T00:00:00.000000", {
      title: "Introduction to quantum physics",
      publishers: ["Research Press"],
      works: [{ key: "/works/OL13W" }],
    });
    await writeFile(editionsPath, gzipSync([scientificEdition, nonScientificEdition, historicalEdition, undatedScientificEdition].join("\n") + "\n"));

    const work10 = row("/type/work", "/works/OL10W", 9, "2026-11-03T00:00:00.000000", {
      title: "A book about physics",
      first_publish_date: "1901",
      subjects: ["Physics"],
      authors: [{ author: { key: "/authors/OL1A" } }],
    });
    const work12 = row("/type/work", "/works/OL12W", 4, "2026-11-03T00:00:00.000000", {
      title: "Older mathematics",
      first_publish_date: "1790",
      subjects: ["Mathematics"],
    });
    const work13 = row("/type/work", "/works/OL13W", 1, "2026-11-03T00:00:00.000000", {
      title: "",
      authors: [{ author: { key: "/authors/OL2A" } }],
    });
    const unrelatedWork = row("/type/work", "/works/OL99W", 1, "2026-11-03T00:00:00.000000", {
      title: "Unrelated work",
      subjects: ["Poetry"],
    });
    await writeFile(worksPath, gzipSync([work10, work12, work13, unrelatedWork].join("\n") + "\n"));
    const author1 = row("/type/author", "/authors/OL1A", 5, "2026-11-04T00:00:00.000000", {
      name: "Ada Author",
      alternate_names: ["A. Author"],
      birth_date: "1970",
      remote_ids: { viaf: "12345" },
    });
    const author2 = row("/type/author", "/authors/OL2A", 2, "2026-11-04T00:00:00.000000", {
      alternate_names: ["Unknown author"],
    });
    const unrelatedAuthor = row("/type/author", "/authors/OL99A", 1, "2026-11-04T00:00:00.000000", {
      name: "Unrelated Person",
    });
    await writeFile(authorsPath, gzipSync([author1, author2, unrelatedAuthor].join("\n") + "\n"));

    const report = await scanOpenLibraryDumps({
      editions: editionsPath,
      works: worksPath,
      authors: authorsPath,
      fromYear: 1720,
      toYear: 2026,
      maxEditions: 100,
      skipMatching: 0,
      outDir: join(dir, "out"),
    });

    assert.equal(report.editions.scanned, 4);
    assert.equal(report.editions.selected, 3);
    assert.equal(report.editions.nonScientific, 1);
    assert.equal(report.editions.reviewMissingYear, 1);
    assert.equal(report.editions.missingYear, 1);
    assert.equal(report.editions.validIsbnValues, 3);
    assert.equal(report.linkedWorks.selected, 3);
    assert.equal(report.linkedWorks.missingTitle, 1);
    assert.equal(report.linkedWorks.unresolvedWorkKeys, 0);
    assert.equal(report.linkedAuthors.selected, 2);
    assert.equal(report.linkedAuthors.missingName, 1);
    assert.equal(report.linkedAuthors.unresolvedAuthorKeys, 0);

    const editions = (await readFile(report.output.editionsPath, "utf8")).trim().split("\n").map(JSON.parse);
    const works = (await readFile(report.output.worksPath, "utf8")).trim().split("\n").map(JSON.parse);
    const authors = (await readFile(report.output.authorsPath, "utf8")).trim().split("\n").map(JSON.parse);
    assert.deepEqual(editions.map((record) => record.external_record_id), ["OL100M", "OL102M", "OL103M"]);
    assert.deepEqual(editions[0].work_keys, ["OL10W"]);
    assert.deepEqual(editions[0].language_codes, ["en"]);
    assert.deepEqual(editions[0].languages, [{ key: "/languages/eng" }]);
    assert.deepEqual(editions[0].lc_classifications, ["QC23.2"]);
    assert.deepEqual(editions[0].dewey_decimal_class, ["530"]);
    assert.equal(editions[0].notes, "Includes references.");
    assert.equal(editions[0].physical_format, "Paperback");
    assert.equal(editions[0].extent_text, "100 p.");
    assert.deepEqual(editions[0].isbn_identifiers.map((item) => item.normalizedValue), ["0306406152", "9780306406157"]);
    assert.deepEqual(works.map((record) => record.external_record_id), ["OL10W", "OL12W", "OL13W"]);
    assert.deepEqual(works[0].author_keys, ["OL1A"]);
    assert.deepEqual(authors.map((record) => record.external_record_id), ["OL1A", "OL2A"]);
    assert.equal(authors[0].preferred_name, "Ada Author");
    assert.equal(authors[1].preferred_name, "");
    assert.deepEqual(authors[0].alternate_names, ["A. Author"]);

    // Simulate an interrupted run that left durable partial JSONL outputs.
    const inputFingerprints = {};
    for (const [label, path] of Object.entries({ editions: editionsPath, works: worksPath, authors: authorsPath })) {
      const info = await stat(path);
      inputFingerprints[label] = { path, size: info.size, mtimeMs: info.mtimeMs };
    }
    await writeFile(join(dir, "out", "openlibrary-dump-scan-resume.json"), JSON.stringify({
      inputFingerprints, fromYear: 1720, toYear: 2026, maxEditions: 100, skipMatching: 0,
    }));
    await writeFile(report.output.editionsPath + ".partial", await readFile(report.output.editionsPath));
    await writeFile(report.output.worksPath + ".partial", await readFile(report.output.worksPath));
    await writeFile(report.output.authorsPath + ".partial", await readFile(report.output.authorsPath));
    const resumed = await scanOpenLibraryDumps({
      editions: editionsPath,
      works: worksPath,
      authors: authorsPath,
      fromYear: 1720,
      toYear: 2026,
      maxEditions: 100,
      skipMatching: 0,
      outDir: join(dir, "out"),
    });
    assert.equal(resumed.editions.selected, 3);
    assert.equal(resumed.editions.resumed, 3);
    assert.equal(resumed.linkedWorks.selected, 3);
    assert.equal(resumed.linkedWorks.missingTitle, 1);
    assert.equal(resumed.linkedWorks.unresolvedWorkKeys, 0);
    assert.equal(resumed.linkedAuthors.selected, 2);
    assert.equal(resumed.linkedAuthors.missingName, 1);
    assert.equal(resumed.linkedAuthors.unresolvedAuthorKeys, 0);
    const resumedEditions = (await readFile(resumed.output.editionsPath, "utf8")).trim().split("\n").map(JSON.parse);
    assert.equal(new Set(resumedEditions.map((record) => record.external_record_id)).size, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test("resumes partial records without re-counting already persisted works or authors as unresolved", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openlibrary-partial-resume-"));
  try {
    const editionsPath = join(dir, "editions.txt.gz");
    const worksPath = join(dir, "works.txt.gz");
    const authorsPath = join(dir, "authors.txt.gz");
    const outDir = join(dir, "out");

    const editions = [
      row("/type/edition", "/books/OL100M", 1, "2026-11-01T00:00:00.000000", {
        title: "Physics primer", publish_date: "1901", subjects: ["Physics"],
        works: [{ key: "/works/OL10W" }],
      }),
      row("/type/edition", "/books/OL104M", 1, "2026-11-02T00:00:00.000000", {
        title: "Quantum physics", publish_date: "1902", subjects: ["Physics"],
        works: [{ key: "/works/OL14W" }],
      }),
      row("/type/edition", "/books/OL105M", 1, "2026-11-03T00:00:00.000000", {
        title: "Physics reference", publish_date: "1903", subjects: ["Physics"],
        works: [{ key: "/works/OL10W" }],
      }),
    ];
    const works = [
      row("/type/work", "/works/OL10W", 1, "2026-11-04T00:00:00.000000", {
        title: "Existing physics work",
        authors: [{ author: { key: "/authors/OL1A" } }],
      }),
      row("/type/work", "/works/OL14W", 1, "2026-11-05T00:00:00.000000", {
        title: "Quantum physics work",
        authors: [{ author: { key: "/authors/OL1A" } }],
      }),
    ];
    const authors = [
      row("/type/author", "/authors/OL1A", 1, "2026-11-06T00:00:00.000000", {
        name: "Existing author",
      }),
    ];
    await writeFile(editionsPath, gzipSync(editions.join("\n") + "\n"));
    await writeFile(worksPath, gzipSync(works.join("\n") + "\n"));
    await writeFile(authorsPath, gzipSync(authors.join("\n") + "\n"));

    await mkdir(outDir, { recursive: true });
    const inputFingerprints = {};
    for (const [label, path] of Object.entries({ editions: editionsPath, works: worksPath, authors: authorsPath })) {
      const info = await stat(path);
      inputFingerprints[label] = { path, size: info.size, mtimeMs: info.mtimeMs };
    }
    await writeFile(join(outDir, "openlibrary-dump-scan-resume.json"), JSON.stringify({
      inputFingerprints, fromYear: 1720, toYear: 2026, maxEditions: 100, skipMatching: 0,
    }));
    await writeFile(join(outDir, "openlibrary-editions.jsonl.partial"), JSON.stringify({
      external_record_id: "OL100M",
      work_keys: ["OL10W"],
      isbn_identifiers: [],
      language_codes: [],
      selection_status: "selected",
    }) + "\n");
    await writeFile(join(outDir, "openlibrary-works.jsonl.partial"), JSON.stringify({
      external_record_id: "OL10W",
      author_keys: ["OL1A"],
      title: "Existing physics work",
    }) + "\n");
    await writeFile(join(outDir, "openlibrary-authors.jsonl.partial"), JSON.stringify({
      external_record_id: "OL1A",
      preferred_name: "Existing author",
    }) + "\n");

    const report = await scanOpenLibraryDumps({
      editions: editionsPath,
      works: worksPath,
      authors: authorsPath,
      fromYear: 1720,
      toYear: 2026,
      maxEditions: 100,
      skipMatching: 0,
      outDir,
    });

    assert.equal(report.editions.selected, 3);
    assert.equal(report.editions.resumed, 1);
    assert.equal(report.linkedWorks.selected, 2);
    assert.equal(report.linkedWorks.unresolvedWorkKeys, 0);
    assert.equal(report.linkedAuthors.selected, 1);
    assert.equal(report.linkedAuthors.unresolvedAuthorKeys, 0);

    const resumedEditions = (await readFile(report.output.editionsPath, "utf8")).trim().split("\n").map(JSON.parse);
    const resumedWorks = (await readFile(report.output.worksPath, "utf8")).trim().split("\n").map(JSON.parse);
    const resumedAuthors = (await readFile(report.output.authorsPath, "utf8")).trim().split("\n").map(JSON.parse);
    assert.deepEqual(resumedEditions.map((record) => record.external_record_id), ["OL100M", "OL104M", "OL105M"]);
    assert.deepEqual(resumedWorks.map((record) => record.external_record_id), ["OL10W", "OL14W"]);
    assert.deepEqual(resumedAuthors.map((record) => record.external_record_id), ["OL1A"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
