import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyOpenLibraryRecord,
  normalizeOpenLibraryLanguage,
} from "./openlibrary-science-classifier.mjs";

test("recognizes specific scientific subject evidence", () => {
  assert.equal(classifyOpenLibraryRecord({ title: "A handbook", subjects: ["Quantum physics"] }).qualified, true);
  assert.deepEqual(
    classifyOpenLibraryRecord({ title: "A handbook", subjects: ["Quantum physics"] }).disciplines,
    ["physics"],
  );
  assert.equal(classifyOpenLibraryRecord({ subjects: ["Geology -- Congresses"] }).qualified, true);
  assert.equal(classifyOpenLibraryRecord({ dewey_decimal_class: ["530.1"] }).disciplines.includes("physics"), true);
  assert.equal(classifyOpenLibraryRecord({ lc_classifications: ["QA76.73"] }).disciplines.includes("math"), true);
});

test("uses a strict discipline-specific title fallback rather than generic science wording", () => {
  assert.equal(classifyOpenLibraryRecord({ title: "Introduction to quantum physics" }).qualified, true);
  assert.equal(classifyOpenLibraryRecord({ title: "A general introduction to science" }).qualified, false);
  assert.equal(classifyOpenLibraryRecord({ title: "Science fair projects for children" }).qualified, false);
});

test("rejects administrative ephemera even when a scientific subject is present", () => {
  const result = classifyOpenLibraryRecord({
    title: "Provisional list of registrants",
    subjects: ["Geology -- Congresses"],
  });
  assert.equal(result.qualified, false);
  assert.equal(result.exclusion_reason, "administrative_ephemera_title");
});

test("does not treat folklore and myth/legend titles as research without a specific research subject", () => {
  const result = classifyOpenLibraryRecord({
    title: "Myths and Legends of California and the Old Southwest",
    subjects: ["Folklore", "Myths & mythology", "Social Science", "Sociology"],
  });
  assert.equal(result.qualified, false);
  assert.equal(result.exclusion_reason, "fiction_or_folklore_title_without_research_subject");
});

test("rejects alternative and consumer health material without biomedical evidence", () => {
  const result = classifyOpenLibraryRecord({
    title: "Vanish Varicose Veins with Horse Chestnut Seed Extract",
    subjects: ["Medical / Alternative Medicine", "Medical / Naturopathy", "Supplements", "Therapeutic use"],
  });
  assert.equal(result.qualified, false);
  assert.equal(result.exclusion_reason, "alternative_or_consumer_health_subjects");
});

test("does not admit broad Business & Economics labels on their own", () => {
  assert.equal(classifyOpenLibraryRecord({
    title: "The outlook for new registrations of motorcycles",
    subjects: ["General", "Business & Economics", "Business / Economics / Finance"],
  }).qualified, false);
});

test("maps common ISO 639-2 Open Library keys to normalized BCP 47 language codes", () => {
  assert.equal(normalizeOpenLibraryLanguage("/languages/eng"), "en");
  assert.equal(normalizeOpenLibraryLanguage("/languages/fre"), "fr");
  assert.equal(normalizeOpenLibraryLanguage("/languages/spa"), "es");
  assert.equal(normalizeOpenLibraryLanguage("/languages/cmn"), "zh");
  assert.equal(normalizeOpenLibraryLanguage("/languages/jpn"), "ja");
  assert.equal(normalizeOpenLibraryLanguage("/languages/gre"), "el");
});

test("preserves valid three-letter language tags and omits undetermined language", () => {
  assert.equal(normalizeOpenLibraryLanguage("ceb"), "ceb");
  assert.equal(normalizeOpenLibraryLanguage("und"), null);
  assert.equal(normalizeOpenLibraryLanguage("not a language"), null);
});
