const LANGUAGE_ALIASES = {
  eng:"en", spa:"es", fre:"fr", fra:"fr", por:"pt", ger:"de", deu:"de", ita:"it", jpn:"ja", rus:"ru", cmn:"zh", chi:"zh", zho:"zh", kor:"ko", ara:"ar", heb:"he", dut:"nl", nld:"nl", swe:"sv", dan:"da", nor:"no", fin:"fi", pol:"pl", cze:"cs", ces:"cs", hun:"hu", gre:"el", ell:"el", tur:"tr", vie:"vi", tha:"th", ind:"id", may:"ms", msa:"ms", ben:"bn", tam:"ta", tel:"te", hin:"hi", urd:"ur", fas:"fa", per:"fa", ukr:"uk", bul:"bg", rum:"ro", ron:"ro", hrv:"hr", cat:"ca", wel:"cy", cym:"cy", gle:"ga", afr:"af", sqi:"sq", alb:"sq", srp:"sr", bos:"bs", slv:"sl", slk:"sk", slo:"sk", est:"et", lav:"lv", lit:"lt", ice:"is", isl:"is", lat:"la", grc:"grc", san:"sa", nep:"ne", swa:"sw", amh:"am", som:"so", mya:"my", bur:"my", khm:"km", lao:"lo", guj:"gu", kan:"kn", mal:"ml", mar:"mr", pan:"pa", yid:"yi", und:null
};

export function normalizeOpenLibraryLanguage(value) {
  const raw = String(value ?? "").trim().replace(/^\\/?languages\\//i, "").toLowerCase();
  if (!raw) return null;
  if (Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, raw)) return LANGUAGE_ALIASES[raw];
  return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(raw) ? raw : null;
}

const NORMALIZE = (value) => String(value ?? "")
  .normalize("NFKD")
  .replace(/\p{Diacritic}/gu, "")
  .toLowerCase()
  .replace(/[^a-z0-9.]+/g, " ")
  .trim()
  .replace(/\s+/g, " ");

const DISCIPLINE_RULES = [
  ["math", /\b(mathematics?|mathematical|algebra|geometry|calculus|statistics|probability|number theory|topology|trigonometry|linear algebra|differential equations?)\b/],
  ["physics", /\b(physics|quantum mechanics|quantum physics|thermodynamics|relativity|electromagnetism|optics|acoustics|astrophysics|atomic physics|nuclear physics)\b/],
  ["chemistry", /\b(chemistry|chemical sciences?|organic chemistry|inorganic chemistry|analytical chemistry|physical chemistry|electrochemistry)\b/],
  ["biology", /\b(biology|biological sciences?|botany|zoology|ecology|genetics|microbiology|evolutionary biology|cell biology|molecular biology|anatomy|physiology|biotechnology)\b/],
  ["medicine", /\b(medicine|medical sciences?|clinical medicine|surgery|nursing|pharmacy|public health|epidemiology|pathology|immunology|oncology|cardiology|neurology)\b/],
  ["computing", /\b(computer science|computing|informatics|programming|software engineering|information technology|artificial intelligence|algorithms?|data processing|computer networks?|databases?|cybersecurity)\b/],
  ["earth", /\b(geology|geosciences?|earth sciences?|meteorology|climatology|oceanography|hydrology|mineralogy|paleontology|seismology|soil science|geomorphology|petrology|stratigraphy)\b/],
  ["engineering", /\b(engineering|mechanical engineering|civil engineering|electrical engineering|aerospace engineering|robotics|materials engineering|industrial engineering)\b/],
  ["natural", /\b(natural sciences?|environmental sciences?|natural history|conservation biology|environmental studies)\b/],
  ["humanities", /\b(sociology|social psychology|psychology|economics|political science|anthropology|archaeology|linguistics|philology|education research|educational measurement|pedagogy|curriculum studies|demography|criminology|human geography)\b/],
];

const TITLE_RULES = [
  ["math", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(mathematics|mathematical|algebra|calculus|geometry|statistics|probability)\b/],
  ["physics", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(physics|quantum mechanics|quantum physics|thermodynamics|astrophysics)\b/],
  ["chemistry", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(chemistry|organic chemistry|analytical chemistry)\b/],
  ["biology", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(biology|genetics|microbiology|molecular biology|ecology)\b/],
  ["medicine", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(medicine|clinical medicine|epidemiology|pathology|anatomy|physiology)\b/],
  ["computing", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(computer science|programming|artificial intelligence|algorithms|software engineering)\b/],
  ["earth", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(geology|geoscience|earth science|oceanography|meteorology|climatology)\b/],
  ["engineering", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(engineering|robotics|mechanical engineering|electrical engineering|civil engineering)\b/],
  ["humanities", /\b(introduction to|principles of|fundamentals of|handbook of|textbook of)?\s*(sociology|psychology|economics|political science|linguistics|anthropology|education research)\b/],
];

const DDC_RULES = [
  ["computing", /^(000|001|002|003|004|005|006)(?:\b|[.])/],
  ["math", /^51\d(?:\b|[.])/],
  ["physics", /^53\d(?:\b|[.])/],
  ["chemistry", /^54\d(?:\b|[.])/],
  ["earth", /^55\d(?:\b|[.])/],
  ["biology", /^57\d(?:\b|[.])/],
  ["medicine", /^61\d(?:\b|[.])/],
  ["engineering", /^62\d(?:\b|[.])/],
  ["humanities", /^(30\d|31\d|32\d|33\d|34\d|35\d|36\d|37\d|38\d|39\d|40\d)(?:\b|[.])/],
];

const LC_RULES = [
  ["math", /\bqa\d/],
  ["physics", /\bqc\d/],
  ["chemistry", /\bqd\d/],
  ["earth", /\bqe\d/],
  ["biology", /\bqh\d|\bqk\d|\bql\d|\bqm\d|\bqp\d|\bqr\d/],
  ["medicine", /\br[abce-hj-z]\d/],
  ["engineering", /\bt[a-z]\d/],
  ["natural", /\bqf\d|\bqg\d|\bqs\d/],
  ["humanities", /\bh[a-z]\d/],
];

const ADMIN_TITLE = /\b(provisional list of registrants|list of registrants|list of participants|registration list|attendance list|membership list|mailing list|directory of members|conference registration|programme only)\b/;
const LOW_VALUE_ONLY = /\b(folklore|myths? and legends?|legendary tales|fiction|juvenile fiction|children'?s stories?)\b/;
const ALTERNATIVE_HEALTH_ONLY = /\b(alternative medicine|naturopath(y|ic)|herbal supplements?|dietary supplements?|consumer health|health and fitness|therapeutic use)\b/;
const NON_ACADEMIC_BUSINESS = /\b(business\s*(?:&|and)\s*economics|business economics|motorcycle registrations?|market outlook)\b/;

function flattenStrings(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.flatMap(flattenStrings);
  if (typeof value === "object") {
    return flattenStrings(value.value ?? value.text ?? value.name ?? value.label ?? value.classification ?? "");
  }
  return [String(value).trim()].filter(Boolean);
}

function classifyOpenLibraryRecordImpl(record = {}) {
  const title = NORMALIZE([record.title, record.subtitle].filter(Boolean).join(" "));
  const subjectTexts = flattenStrings(record.subjects ?? record.subject).map(NORMALIZE);
  const ddcTexts = flattenStrings(record.dewey_decimal_class ?? record.dewey_number).map(NORMALIZE);
  const lcTexts = flattenStrings(record.lc_classifications ?? record.lc_classification ?? record.LC_classification).map(NORMALIZE);
  const descriptionTexts = flattenStrings(record.description).map(NORMALIZE);
  const noteTexts = flattenStrings(record.notes).map(NORMALIZE);
  const subjectText = subjectTexts.join(" | ");
  const businessCleanedSubjects = subjectText.replace(NON_ACADEMIC_BUSINESS, " ");
  const matches = new Set();
  const evidence = [];

  for (const [code, pattern] of DISCIPLINE_RULES) {
    if (pattern.test(businessCleanedSubjects)) {
      matches.add(code);
      evidence.push({ code, source: "subjects" });
    }
  }
  for (const [code, pattern] of DDC_RULES) {
    if (ddcTexts.some((value) => pattern.test(value))) {
      matches.add(code);
      evidence.push({ code, source: "dewey" });
    }
  }
  for (const [code, pattern] of LC_RULES) {
    if (lcTexts.some((value) => pattern.test(value))) {
      matches.add(code);
      evidence.push({ code, source: "library_of_congress" });
    }
  }

  const administrative = ADMIN_TITLE.test(title);
  const lowValueOnly = LOW_VALUE_ONLY.test(title) &&
    !/\b(anthropology|ethnography|folklore studies|folklore research|myth criticism)\b/.test(subjectText);
  const alternativeHealthOnly = ALTERNATIVE_HEALTH_ONLY.test(subjectText) &&
    !/\b(clinical trial|randomized trial|evidence based medicine|clinical medicine|epidemiology|pathology)\b/.test(subjectText);

  if (!administrative && !lowValueOnly && !alternativeHealthOnly) {
    for (const [code, pattern] of TITLE_RULES) {
      if (pattern.test(title)) {
        matches.add(code);
        evidence.push({ code, source: "title" });
      }
    }
  }

  const qualified = matches.size > 0 && !administrative && !lowValueOnly && !alternativeHealthOnly;
  return {
    qualified,
    disciplines: [...matches],
    evidence,
    exclusion_reason: administrative ? "administrative_ephemera_title"
      : lowValueOnly ? "fiction_or_folklore_title_without_research_subject"
      : alternativeHealthOnly ? "alternative_or_consumer_health_subjects"
      : null,
    confidence: !qualified ? "none"
      : evidence.some((item) => item.source === "dewey" || item.source === "library_of_congress") ? "high"
      : evidence.some((item) => item.source === "subjects") ? "high"
      : "medium",
  };
}

export function classifyOpenLibraryRecord(record = {}) {
  return classifyOpenLibraryRecordImpl(record);
}
