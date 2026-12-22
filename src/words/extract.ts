/**
 * Finds English-learning lookups in a Google history (ChatGPT chats are read by chat.ts): "ubiquitous meaning",
 * "что значит leverage", "как будет одолжить по английски", dictionary pages,
 * short Google Translate requests. Everything else is only counted.
 *
 * Results come in two piles. `sure` lookups say in their own words that they
 * are about language. The others only might be, so the person decides.
 */
import { classify, type RawActivity } from "../core/parse/classify";
import { isGenericQuery, normalizeText } from "../core/normalize";

export type LookupType =
  | "meaning"
  | "translation"
  | "say in English"
  | "synonym"
  | "pronunciation"
  | "word choice"
  | "grammar"
  | "dictionary page"
  | "single word"
  | "usage"
  /** A text of their own that they asked ChatGPT to correct. */
  | "my writing";

export interface Found {
  term: string;
  type: LookupType;
  sure: boolean;
}

export interface Lookup {
  /** What was typed, or the dictionary page that was opened. */
  text: string;
  time?: number;
  source: "search" | "youtube" | "dictionary" | "translate" | "chatgpt";
  type: LookupType;
}

export interface WordEntry {
  key: string;
  term: string;
  type: LookupType;
  sure: boolean;
  lookups: Lookup[];
}

const LATIN = /[a-z]/i;
const CYRILLIC = /[\u0400-\u04ff]/;

const MAX_WORDS = 9;

/** Lookups that use the same wording but are usually not about English. Shown as "not sure". */
const OTHER_TOPIC = new RegExp(
  "\\b(dreams?|dreaming|tarot|runes?|zodiac|horoscope|spiritual(ly)?|angel number|numerology|tattoos?|emojis?|" +
    "surname|last name|first name|baby name|lyrics?|songs?|album|movie|film|ending|episode|anime|" +
    "blood|test results?|symptoms?|diagnosis|disease|syndrome|pain|ecg|mri|pills?|" +
    "error|warning light|dashboard|flag|logo|crypto|coin|stock|western union|paypal|swift|iban|payoneer|resume|cv)\\b" +
    "|книг|сериал|серіал|игр[аы]|гра|резюме|паспорт|сон|сн[аы]|приснил|таро|руны|песн|пісн|текст|фильм|фільм|тату|имен|імен|карт[аы]",
  "i",
);
const OTHER_LANGUAGE =
  /\b(in|to|into|from) (french|spanish|german|italian|latin|polish|turkish|arabic|chinese|japanese|korean|hindi|urdu|portuguese|czech|dutch|hebrew|greek)\b|латын|латин|немецк|німецьк|французск|французьк|испанск|іспанськ|польск|польськ|итальянск|італійськ/i;

const TO_ENGLISH = "(?:(?:по|на) ?-?английск(?:и|ом|ий)|англійською|по ?-?англійськи|на англійськ(?:у|ій)|in english)";
const FROM_ENGLISH = "(?:(?:на|по) ?-?(?:русск(?:ий|ом|и)|украинск(?:ий|ом|и))|українською|російською|(?:с|з) англ[а-яії]*)";
const IN_LANG = "(?: in (?:english|slang|russian|ukrainian|a sentence|text(?:ing)?|business|british|american)(?: english| slang)?)?";

/** Order matters: the first pattern that matches wins. Group 1 is the word or phrase. */
const PATTERNS: [LookupType, RegExp][] = [
  ["say in English", new RegExp(`^(?:how (?:to|do you|do i|can i) (?:say|write|call) )(.+?) in english$`, "i")],
  ["say in English", new RegExp(`^(?:как (?:будет|сказать|написать|пишется|называется|перевести)|як (?:буде|сказати|написати|пишеться|називається|перекласти)) (.+?) ${TO_ENGLISH}$`, "i")],
  ["say in English", new RegExp(`^(?:как|як) ${TO_ENGLISH} (?:(?:будет|сказать|написать|называется|буде|сказати|написати|називається) )?(.+)$`, "i")],
  ["say in English", new RegExp(`^(.*[\\u0400-\\u04ff].*?) (?:перевод |переклад )?${TO_ENGLISH}(?: перевод| переклад)?$`, "i")],

  ["synonym", /^(?:what (?:is|are) )?(?:the |a |an |another )?(?:synonyms?|antonyms?|opposites?|(?:another|other) words?) (?:of|for|to) (.+)$/i],
  ["synonym", /^(?:синонимы?|антонимы?|синоніми?|антоніми?) (?:к слову |до слова |слова )?(.+)$/i],
  ["synonym", /^(.+?) (?:synonyms?|antonyms?|opposite|other words?|another word|thesaurus|синонимы?|антонимы?|синоніми?|антоніми?)(?: in english)?$/i],

  ["pronunciation", /^(?:how (?:to|do you|do i) (?:pronounce|spell)|(?:the )?pronunciation of|pronounce) (.+?)(?: in (?:english|british|american)(?: english| accent)?)?$/i],
  ["pronunciation", /^(?:как (?:произносится|читается|произносить|читать)|як (?:вимовляється|читається|вимовляти)|произношение|вимова|транскрипция|транскрипція) (?:слова? )?(.+)$/i],
  ["pronunciation", /^(.+?) (?:pronunciation|pronounce|pronounced|how to pronounce|произношение|вимова|транскрипция|транскрипція|как читается|как произносится|як читається|як вимовляється)$/i],

  ["meaning", /^what(?: is|'s|s)? (?:the )?(?:meaning|definition) (?:of|for) (.+?)$/i],
  ["meaning", new RegExp(`^(?:what|wat) (?:does|do|is|did|dose) (?:the word |the phrase |a |an )?(.+?) means?${IN_LANG}$`, "i")],
  ["meaning", /^(?:(?:the )?(?:meaning|definition) of|define:?|definition:?|meaning:?) (.+)$/i],
  ["meaning", new RegExp(`^(.+?) (?:slang |idiom |word |phrase |phrasal verb |urban )?(?:meaning|meanings|definition|define|means|mean|etymology|urban dictionary|cambridge dictionary|dictionary|idiom|slang)${IN_LANG}$`, "i")],
  ["meaning", /^(?:что|шо|що) (?:значит|означает|обозначает|значить|означає)(?: слово| фраза| вираз| выражение)? (.+)$/i],
  ["meaning", /^(?:значение|значення)(?: слова| фразы| фрази| выражения)? (.+)$/i],
  ["meaning", /^(.+?) (?:что (?:это )?(?:значит|означает)|що (?:це )?(?:значить|означає)|это что|значение(?: слова)?|значення(?: слова)?)$/i],

  ["translation", /^(?:как (?:переводится|перевести)|як (?:перекладається|перекласти)|перевод(?: слова)?|переклад(?: слова)?|перевести|перекласти|translate|translation(?: of)?) (.+)$/i],
  ["translation", new RegExp(`^(.+?) (?:(?:перевод|переклад|перевести|как переводится|як перекладається|translation|translate)(?: (?:to|into|in) (?:russian|ukrainian))?)(?: ${FROM_ENGLISH})*$`, "i")],

  ["meaning", /^(.+?) (?:in a sentence|example sentences?)$/i],
];

/** Wording that is only sometimes a word lookup ("photoshop на русском", "what is a mortgage"). */
const WEAK_PATTERNS: [LookupType, RegExp][] = [
  ["translation", new RegExp(`^(.+?)(?: ${FROM_ENGLISH})+$`, "i")],
  ["translation", /^(.+?) in (?:russian|ukrainian)$/i],
  ["meaning", /^(?:what (?:is|are)|что такое|що таке) (?:an? |the )?(.+)$/i],
];

/** Names of tools and languages left over from "google translate", "urban dictionary", "translate english to russian". */
const NOT_A_WORD =
  /^(?:it|this|that|these|he|she|they|you|the|a|what|high|life|(?:(?:google|online|free|urban|oxford|cambridge|collins|longman|macmillan|merriam|webster|english|russian|ukrainian|en|ru|uk|ua|to|from|-)\s*)+)$/i;

const WORD_CHOICE = [
  /^(?:what(?:'s| is) the )?difference between (.+? (?:and|or|vs\.?) .+)$/i,
  /^(.+? (?:vs\.?|versus|or) .+?) (?:difference|grammar|meaning|usage)$/i,
  /^(?:when to use|when do (?:you|we) use) (.+)$/i,
  /^(?:разница между|різниця між) (.+)$/i,
];

const GRAMMAR = new RegExp(
  "\\b(phrasal verbs?|irregular verbs?|modal verbs?|(?:past|present|future) (?:simple|perfect|continuous|tense|participle)|" +
    "(?:english|esl) (?:grammar|tenses|idioms|vocabulary|words|phrases|lessons?|articles|prepositions|speaking|pronunciation|exercises)|" +
    "(?:grammar|idioms|vocabulary|tenses) (?:in |of )?english|learn(?:ing)? english|reported speech|passive voice|conditionals?|gerund|" +
    "past tense of|plural of|ielts|toefl)\\b" +
    "|(?:английск|англійськ)[а-яії]* (?:язык|мов|грамматик|граматик|слов|времен|час|глагол|дієсл|идиом|ідіом|фраз)" +
    "|(?:уч|вивч|изуч|выуч)[а-яії]* англ",
  "i",
);

export function tidy(s: string): string {
  return s
    .replace(/[“”«»"„]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:the )?(?:word|phrase|idiom|слов[оа]|фраза)\s+/i, "")
    .replace(/^[\s'‘’.,:;!?()-]+|[\s'‘’.,:;!?()-]+$/g, "")
    .trim();
}

/** Reads one typed search. Returns undefined when it has nothing to do with English. */
export function findInQuery(query: string, isUncommonWord: (w: string) => boolean = () => false): Found | undefined {
  const q = query
    .replace(/[“”«»"„?]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[\s.!,]+$/, "")
    .trim();
  if (!q || q.length > 200) return undefined;
  if (OTHER_LANGUAGE.test(q)) return undefined;

  const clean = (term: string) => !OTHER_TOPIC.test(q) && !/\d/.test(term) && term.split(" ").length <= MAX_WORDS;

  // Topics such as "past perfect" name the grammar itself, so keep the whole search.
  if (GRAMMAR.test(q)) return { term: tidy(q), type: "grammar", sure: clean(q) };

  for (const re of WORD_CHOICE) {
    const m = q.match(re);
    // "difference between X and Y" may as well be about phones or banks.
    if (m && LATIN.test(m[1])) return { term: tidy(m[1]), type: "word choice", sure: false };
  }

  for (const [type, re] of PATTERNS) {
    const m = q.match(re);
    if (!m) continue;
    const term = tidy(m[1]);
    if (!term) continue;
    if (type === "say in English") return { term, type, sure: clean(term) };
    // A Russian or Ukrainian word looked up in its own language isn't English study.
    if (!LATIN.test(term) || CYRILLIC.test(term)) return undefined;
    if (NOT_A_WORD.test(term)) return undefined;
    return { term, type, sure: clean(term) };
  }

  for (const [type, re] of WEAK_PATTERNS) {
    const term = tidy(q.match(re)?.[1] ?? "");
    if (!LATIN.test(term) || CYRILLIC.test(term) || NOT_A_WORD.test(term)) continue;
    const realWord = isUncommonWord(term.toLowerCase());
    if (type === "translation") return { term, type, sure: realWord && clean(term) };
    if (realWord) return { term, type, sure: false };
  }

  if (/^[a-z][a-z'-]{3,}$/i.test(q) && !isGenericQuery(normalizeText(q)) && isUncommonWord(q.toLowerCase())) {
    return { term: q.toLowerCase(), type: "single word", sure: false };
  }
  return undefined;
}

/** Pulls the word out of a dictionary page address. Each pattern captures it in group 1. */
const DICTIONARIES: [host: RegExp, path: RegExp][] = [
  [/(^|\.)merriam-webster\.com$/, /^\/(?:dictionary|thesaurus|slang|wordplay)\/([^/]+)\/?$/],
  [/(^|\.)dictionary\.cambridge\.org$/, /\/(?:dictionary|thesaurus|pronunciation|grammar)\/(?:english|english-(?:russian|ukrainian)|essential-american-english|learner-english|british-grammar)\/([^/]+)\/?$/],
  [/(^|\.)collinsdictionary\.com$/, /\/dictionary\/(?:english|english-thesaurus|english-(?:russian|ukrainian))\/([^/]+)\/?$/],
  [/(^|\.)oxfordlearnersdictionaries\.com$/, /\/definition\/(?:english|american_english)\/([^/]+?)(?:_\d+)?\/?$/],
  [/(^|\.)ldoceonline\.com$/, /^\/dictionary\/([^/]+)\/?$/],
  [/(^|\.)macmillandictionary\.com$/, /\/dictionary\/(?:british|american)\/([^/]+?)(?:_\d+)?\/?$/],
  [/(^|\.)dictionary\.com$/, /^\/browse\/([^/]+)\/?$/],
  [/(^|\.)thesaurus\.com$/, /^\/browse\/([^/]+)\/?$/],
  [/(^|\.)vocabulary\.com$/, /^\/dictionary\/([^/]+)\/?$/],
  [/^(?:www\.|idioms\.)?thefreedictionary\.com$/, /^\/([^/]+)$/],
  [/(^|\.)wordreference\.com$/, /^\/(?:enru|definition|synonyms)\/([^/]+)\/?$/],
  [/(^|\.)wooordhunt\.ru$/, /^\/word\/([^/]+)\/?$/],
  [/^context\.reverso\.net$/, /\/(?:english-(?:russian|ukrainian)|(?:russian|ukrainian)-english)\/([^/]+)\/?$/],
  [/(^|\.)linguee\.(?:com|ru)$/, /\/(?:english-russian|russian-english)\/translation\/([^/]+?)(?:\.html)?$/],
  [/(^|\.)youglish\.com$/, /^\/pronounce\/([^/]+)\/english/],
];
const DICTIONARY_QUERY: [host: RegExp, param: string][] = [
  [/(^|\.)urbandictionary\.com$/, "term"],
  [/(^|\.)multitran\.(?:com|ru)$/, "s"],
];

function decode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

export function findInAddress(address: string): (Found & { source: "dictionary" | "translate" }) | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  const host = url.hostname.toLowerCase();
  const word = (raw: string | null | undefined) => {
    const term = tidy(decode(raw ?? "").replace(/[_]/g, " ").replace(/-/g, host.includes("youglish") ? " " : "-"));
    return term && term.length <= 80 && !/\.(html?|php|aspx)$/i.test(term) ? term : undefined;
  };

  if (/^translate\.google\./.test(host)) {
    const hash = url.hash.match(/^#(?:view=\w+&op=\w+&)?(\w+)[/|](\w+)[/|](.+)$/);
    const from = url.searchParams.get("sl") ?? hash?.[1] ?? "auto";
    const to = url.searchParams.get("tl") ?? hash?.[2] ?? "";
    const term = word(url.searchParams.get("text") ?? url.searchParams.get("q") ?? hash?.[3]);
    if (!term || term.split(" ").length > 6) return undefined; // longer texts are messages, not words
    const home = /^(ru|uk)$/;
    if (home.test(to) && (from === "en" || (from === "auto" && LATIN.test(term) && !CYRILLIC.test(term))))
      return { term, type: "translation", sure: true, source: "translate" };
    if (to === "en" && (home.test(from) || (from === "auto" && CYRILLIC.test(term))))
      return { term, type: "say in English", sure: true, source: "translate" };
    return undefined;
  }

  for (const [h, p] of DICTIONARIES) {
    if (!h.test(host)) continue;
    const term = word(url.pathname.match(p)?.[1]);
    return term ? { term, type: "dictionary page", sure: true, source: "dictionary" } : undefined;
  }
  for (const [h, param] of DICTIONARY_QUERY) {
    if (!h.test(host)) continue;
    const term = word(url.searchParams.get(param));
    return term ? { term, type: "dictionary page", sure: true, source: "dictionary" } : undefined;
  }
  return undefined;
}

export function termKey(term: string): string {
  const key = normalizeText(term.replace(/'/g, ""));
  return key.replace(/^(?:to|a|an|the) (?=\S)/, "") || term.toLowerCase();
}

/** The same lookup is often recorded twice (search plus click, Chrome plus My Activity, page reloads). */
const SAME_LOOKUP_MS = 10 * 60_000;

/** Collects lookups from raw history records. */
export class WordCollector {
  /** Google and YouTube searches seen, and the time they span. */
  searches = 0;
  /** Messages to ChatGPT seen. */
  messages = 0;
  first?: number;
  last?: number;
  private readonly entries = new Map<string, WordEntry>();
  private readonly seen = new Set<string>();

  constructor(private readonly isUncommonWord: (w: string) => boolean = () => false) {}

  add(raw: RawActivity): void {
    const event = classify(raw);
    if (event && (event.kind === "search" || event.kind === "ytSearch")) {
      const id = `${event.kind}|${event.text}|${event.time === undefined ? "" : Math.round(event.time / 60_000)}`;
      if (this.seen.has(id)) return; // Chrome and My Activity both keep it
      this.seen.add(id);
      this.searches++;
      this.span(event.time);
      const found = findInQuery(event.text, this.isUncommonWord);
      if (found) this.record(found, { text: event.text, time: event.time, source: event.kind === "search" ? "search" : "youtube", type: found.type });
      return;
    }
    const address = event?.kind === "visit" ? event.url : event ? undefined : raw.titleUrl;
    const found = address ? findInAddress(address) : undefined;
    if (found) {
      const time = event?.time ?? (typeof raw.time === "number" ? raw.time : raw.time ? Date.parse(raw.time) || undefined : undefined);
      this.record(found, { text: found.term, time, source: found.source, type: found.type });
    }
  }

  sawMessage(time?: number): void {
    this.messages++;
    this.span(time);
  }

  private span(time?: number): void {
    if (time === undefined) return;
    this.first = Math.min(this.first ?? time, time);
    this.last = Math.max(this.last ?? time, time);
  }

  record(found: Found, lookup: Lookup): void {
    // Two texts are the same only if they start the same; a word goes by its own key.
    const key = found.type === "my writing" ? `text ${found.term.slice(0, 200).toLowerCase()}` : termKey(found.term);
    const e = this.entries.get(key);
    if (!e) {
      this.entries.set(key, { key, term: found.term, type: found.type, sure: found.sure, lookups: [lookup] });
      return;
    }
    e.lookups.push(lookup);
    // One clear lookup is enough to settle an unclear one ("leverage", then "leverage meaning").
    if (found.sure && (!e.sure || e.type === "dictionary page")) {
      e.sure = true;
      if (found.type !== "dictionary page" || e.type === "single word") e.type = found.type;
    }
  }

  /** Most looked-up first, repeats within ten minutes merged. */
  finish(): WordEntry[] {
    const out: WordEntry[] = [];
    for (const e of this.entries.values()) {
      const sorted = [...e.lookups].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
      const kept: Lookup[] = [];
      for (const l of sorted) {
        const prev = kept[kept.length - 1];
        if (prev && prev.time !== undefined && l.time !== undefined && l.time - prev.time < SAME_LOOKUP_MS) {
          // Prefer what was typed over the page that was clicked.
          if (prev.source === "dictionary" && l.source !== "dictionary") kept[kept.length - 1] = { ...l, time: prev.time };
          continue;
        }
        kept.push(l);
      }
      out.push({ ...e, lookups: kept });
    }
    return out.sort((a, b) => b.lookups.length - a.lookups.length || a.key.localeCompare(b.key));
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

export function localDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** One row per lookup. Opens in Excel, and holds nothing but the entries passed in. */
export function toCsv(entries: WordEntry[]): string {
  const cell = (s: string) => {
    const safe = /^[=+\-@\t]/.test(s) ? `'${s}` : s; // keep Excel from reading a search as a formula
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const rows = [["word_or_phrase", "type", "times_looked_up", "what_was_searched", "date_time", "where"]];
  for (const e of entries) {
    for (const l of e.lookups) {
      rows.push([e.term, l.type, String(e.lookups.length), l.text, l.time === undefined ? "" : localDateTime(l.time), l.source]);
    }
  }
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
