/**
 * Finds English-learning questions in a ChatGPT export (conversations.json).
 *
 * Only what the person wrote or said is read; ChatGPT's answers are skipped.
 * Chat messages are looser than searches ("hey, what does 'leverage' mean in
 * this email?"), so each sentence is trimmed of small talk first and quotation
 * marks count as a strong hint. Texts sent for correction are kept apart, as
 * they may be private messages.
 */
import { findInQuery, tidy, type Found, type WordCollector } from "./extract";

interface ChatMessage {
  author?: { role?: string };
  create_time?: number | null;
  content?: { content_type?: string; parts?: unknown[] };
  metadata?: { is_visually_hidden_from_conversation?: boolean; is_user_system_message?: boolean };
}

export interface Conversation {
  title?: string | null;
  create_time?: number | null;
  mapping?: Record<string, { message?: ChatMessage | null } | null>;
}

const LATIN = /[a-z]/i;
const CYRILLIC = /[\u0400-\u04ff]/;
const QUOTED = /["“”«»„]([^"“”«»„\n]{2,80})["“”«»„]|(?:^|\s)['‘]([^'‘’\n]{2,60})['’](?=[\s?.!,:]|$)/;

/** Words that show a quotation is being asked about as language. */
const LANGUAGE_CUE =
  /\b(mean(s|ing)?|word|phrase|expression|idiom|phrasal verb|slang|sounds? (natural|weird|right|native|rude|ok)|native speakers?|grammatical(ly)?|synonyms?|pronounce|definition|translat\w+|spell(ed|ing)?|etymology|(right|correct) (to say|word|way to say))\b|значит|означа|перев[ое]д|перекла|слов[оа]\b|фраз|выражени|вираз|синоним|синонім|по-?\s?англ|англійськ|произнос|вимовл/i;

const CODE = /[{};]|=>|<\/?\w+>|\w\(\)|\b(code|script|function|css|html|json|python|javascript|sql|regex|formula|excel|layout|bug|api|server|prompt|image|photo|picture)\b/i;

const CORRECTION =
  /\b(?:correct|fix|check|proofread|improve|polish|edit|rephrase|paraphrase|rewrite)\b.{0,40}\b(?:grammar|mistakes?|errors?|spelling|punctuation|sentences?|text|english|message|e-?mail|letter|essay|paragraph|this|it|my)\b|\b(?:make|does|do) (?:it|this|that|these|my \w+) sound\b.{0,30}|\bproofread\b|(?:исправ|провер|поправ|отредактир|перепиш|виправ|перевір|відредаг)\S*.{0,40}(?:ошибк|грамматик|текст|предложени|письм|сообщени|англ|это|помилк|граматик|речення|лист|повідомлен|це\b)/i;

/** Greetings and politeness in front of the real question. */
const LEAD_IN =
  /^(?:(?:hi|hey|hello|ok(?:ay)?|so|and|but|well|also|now|please|pls|btw|chat ?gpt|привет|привіт|слушай|слухай|а|и|і|та|ну|так|пожалуйста|будь ласка|скажи|подскажи|підкажи)[\s,!.:-]+|(?:can|could|would|will) (?:you|u) (?:please |pls )?(?:tell me |explain (?:to me )?(?=what|the|how))?|(?:please |pls )?(?:tell me|remind me|i (?:want|need|would like) to know|i'?m (?:wondering|curious)|do you know|you know)(?: about)? (?=what|how|the|if|is))/i;
const TAIL =
  /(?:[\s,]+(?:please|pls|thanks|thank you|in simple (?:words|terms|english)|simply|exactly|here|though|again|with examples?|and give (?:me )?.*|give (?:me )?(?:an? )?examples?.*|простыми словами|простими словами|пожалуйста|будь ласка))+$/i;

const WORD = "(?:the |a |an )?(?:english )?(?:word|phrase|expression|idiom|phrasal verb|term|slang(?: word)?|saying|proverb)";
const RU_WORD = "(?:слов[оа]|фраз[ауы]|выражение|вираз|идиом[ау]|ідіом[ау]|фразовый глагол)";
const CONTEXT = "(?:\\s*[,:(–-].*| (?:in (?:this|that|the|my|his|her|their|a|an)|here|when|if|if i|and (?:how|when|is|can|what)|for|as in|from|used)\\b.*)";

/** Someone's behaviour is being read, not their English: "what does my ex mean by 'I need space'". */
const ABOUT_A_PERSON =
  /\b(?:he|she|him|her|they|my (?:ex|boyfriend|girlfriend|husband|wife|mom|mum|mother|dad|father|boss|friend|doctor|landlord|partner|crush|son|daughter|brother|sister))\b/i;

type Rule = [type: Found["type"], re: RegExp, sure: boolean];
const RULES: Rule[] = [
  ["usage", /^use (.+?) in (?:a |an |some )?(?:sentences?|context|conversation)$/i, true],
  ["translation", /^translate (.+?) (?:to|into|in) (?:russian|ukrainian)$/i, true],
  ["meaning", new RegExp(`^(?:что|шо|що) (?:значит|означает|обозначает|значить|означає) (?:${RU_WORD} )?([a-z][^\\u0400-\\u04ff]*?)(?:[ ,]+[\\u0400-\\u04ff].*)?$`, "i"), true],
  ["say in English", /^(?:give me |list |teach me |what(?:'s| is| are) )(?:the |some |a |an |common |good |best |\d+ )*(?:words?|idioms?|phrases?|expressions?|phrasal verbs?) (?:for|about|that|to|when|which|meaning) (.+)$/i, false],
  ["meaning", /\bmeans? by (?:saying )?(?:that )?(.+)$/i, false],
  ["meaning", new RegExp(`^(?:what|wat) (?:does|do|is|did) ${WORD} (.+?) means?${CONTEXT}?$`, "i"), true],
  ["meaning", new RegExp(`^(?:what|wat) (?:does|do|did) (.+?) means?${CONTEXT}$`, "i"), false],
  ["meaning", new RegExp(`^(?:explain|define|describe|break down|teach me|tell me about)(?: to me| me)? (?:the meaning of |the difference between )?${WORD} (.+?)${CONTEXT}?$`, "i"), true],
  ["meaning", new RegExp(`^(?:explain|define|tell me|what(?:'s| is))(?: to me| me)? (?:the )?(?:meaning|definition|origin|etymology) (?:of|behind) (?:${WORD} )?(.+?)${CONTEXT}?$`, "i"), true],
  ["meaning", new RegExp(`^(?:объясни(?:те)?|поясни(?:те|ть)?|расскажи|розкажи)(?: мне| мені)? (?:про |что (?:значит|означает) |що (?:значить|означає) |значение |значення )?${RU_WORD} (.+)$`, "i"), true],
  ["meaning", /^(?:объясни(?:те)?|поясни(?:те|ть)?)(?: мне| мені)? (?:что (?:значит|означает)|що (?:значить|означає)|значение|значення) (.+)$/i, true],
  ["translation", /^(?:переведи(?:те)?|переклади|перекладіть)(?: мне| мені)?(?: слово| фразу)?[\s:]+([a-z].*?)(?: (?:на|українською|російською).*)?$/i, true],
  ["say in English", /^(?:переведи(?:те)?|переклади|перекладіть)(?: мне| мені)? (?:на английский|на англійську|англійською)(?: слово| фразу)?:? (.*[\u0400-\u04ff].*)$/i, true],
  ["say in English", /^(?:переведи(?:те)?|переклади|перекладіть)(?: мне| мені)?(?: слово| фразу)? (.*[\u0400-\u04ff].*?) (?:на английский|на англійську|англійською)$/i, true],
  ["say in English", /^(?:how (?:do|does|can|would|should|to|could)(?: (?:i|you|we|(?:a )?native speakers?|(?:an )?americans?|people))? (?:say|call|express|phrase)) (.*[\u0400-\u04ff].*?)(?: in english)?$/i, true],
  ["say in English", /^(?:what(?:'s| is) the (?:right |correct |best |english )?(?:word|term|phrase) for) (.+)$/i, false],
  ["synonym", /^(?:give me |list |find |show me |what(?:'s| is| are) )?(?:some |a few |an? |\d+ |more |other |good |the )*(?:synonyms?|antonyms?|alternatives|(?:another|other|better) (?:word|way)s?) (?:of|for|to say) (.+)$/i, true],
  ["usage", new RegExp(`^(?:how (?:do|can|should|to|would)(?: (?:i|you|we|one|people))? use|when (?:do|should|can) (?:i|you|we) (?:use|say)|use|(?:give me |write |make |show me )?(?:some |a few |\\d+ |more )?(?:examples?|sentences?)(?: sentences?)? (?:with|of|using|for)) (?:${WORD} )?(.+?)(?: in (?:a |an )?(?:sentences?|context|conversation|english))?$`, "i"), false],
  ["usage", /^(?:can (?:i|you|we) say|is it (?:correct|right|ok|okay|natural|better|normal|fine)(?: to say)?|(?:do|would) (?:native speakers?|people|americans|you)(?: (?:really|actually|still))? say|should (?:i|it be|we) (?:say)?) (.+)$/i, false],
  ["usage", /^is (.+?) (?:correct|grammatically correct|natural|grammatical|a (?:real )?word|formal|informal|rude|slang)(?: (?:english|here|or .+))?$/i, false],
];

const PAIR_QUOTED = /["“'‘«]([^"”'’»]{1,50})["”'’»] (?:or|vs\.?|and|или|чи|або|и|і|та) ["“'‘«]([^"”'’»]{1,50})["”'’»]/i;
const PAIRS = [
  /^(?:(?:explain|what(?:'s| is)) )?(?:the )?difference between ([a-z'-]+) (?:and|or|vs\.?) ([a-z'-]+)$/i,
  /(?:разниц|різниц)\S* (?:между|між) ([a-z][a-z '-]*?) (?:и|та|і|й|and|or) ([a-z][a-z '-]*)$/i,
  /(?:чем|чим) (?:отличается|відрізняється) ([a-z][a-z '-]*?) (?:от|від) ([a-z][a-z '-]*)$/i,
];

const SMALL_TALK =
  /^(?:yes|no|yeah|nope|ok|okay|thanks?|thank you|cool|great|nice|good|perfect|more|next|continue|go on|again|stop|why|how|when|where|who|what|really|sure|hi|hello|hey|bye|lol|wow|both|all|done|ready|start|try again|one more|more examples?|give me more|i see|got it|go ahead|let'?s go|right|wrong|correct|true|false|option)\b/i;
const ENGLISH_CHAT =
  /\b(english|vocab\w*|idioms?|phrasal|slang|grammar|meaning|synonyms?|pronunciation|etymology|definition|word choice|sentence correction|translat\w+)\b|английск|англійськ|значение|значення|перевод|переклад/i;

/** `from` is the one sentence that asks about English. The rest of the message is left behind. */
export type ChatFind = Found & { from: string };

/** Everything in one message that asks about English. `inEnglishChat` lets a bare word count. */
export function findInMessage(message: string, isUncommonWord: (w: string) => boolean, inEnglishChat = false): ChatFind[] {
  const text = message.replace(/\r/g, "").trim();
  if (!text || text.length > 6000) return [];
  const correction = findCorrection(text);
  if (correction) return [{ ...correction, from: correction.term }];
  // A long paste is an article or an email. Only the question before or after it matters.
  const pieces = text.split(/\n+|(?<=[?!])\s+|(?<=[a-z\u0400-\u04ff"”»]\.)\s+(?=[A-Z\u0400-\u042f])/).map((p) => p.trim()).filter(Boolean);
  const lines = pieces.length > 12 ? [...pieces.slice(0, 3), ...pieces.slice(-2)] : pieces;
  const out: ChatFind[] = [];
  for (const line of lines) {
    const f = line.length <= 260 ? findInSentence(line, isUncommonWord) : undefined;
    if (f && !out.some((o) => o.term.toLowerCase() === f.term.toLowerCase())) out.push({ ...f, from: line.replace(/\s+/g, " ") });
  }
  if (!out.length && inEnglishChat && pieces.length === 1) {
    const term = tidy(text.replace(/\?+$/, "").replace(/^(?:and|what about|how about|а|и|і)\s+/i, ""));
    const words = term.split(" ").length;
    if (LATIN.test(term) && !CYRILLIC.test(term) && !/\d/.test(term) && words <= 4 && term.length >= 3 && !SMALL_TALK.test(term)) {
      out.push({ term, type: words === 1 ? "single word" : "meaning", sure: words === 1 && isUncommonWord(term.toLowerCase()), from: text });
    }
  }
  return out;
}

function findInSentence(line: string, isUncommonWord: (w: string) => boolean): Found | undefined {
  if (CODE.test(line.replace(/;$/, ""))) return undefined;
  let s = line.replace(/^[-*•\d.)\s]+(?=\D)/, "").replace(/[\s?!.]+$/, "");
  s = s.replace(/^whats\b/i, "what's").replace(/[’‘]/g, "'");
  for (let i = 0; i < 4; i++) s = s.replace(LEAD_IN, "").trim();
  s = s.replace(TAIL, "").trim();
  if (!s) return undefined;

  const quote = s.match(QUOTED);
  const quoted = tidy(quote?.[1] ?? quote?.[2] ?? "");
  const usable = (t: string) => t.length > 1 && t.split(" ").length <= 12 && !/^(?:it|this|that|these|those|he|she|they|you|me|him|her|them|i|we|my \w+|your \w+)$/i.test(t);

  // "is it X or Y?", "affect та effect"
  const pair = s.match(PAIR_QUOTED) ?? PAIRS.map((re) => s.match(re)).find(Boolean);
  if (pair) {
    const [a, b] = [tidy(pair[1]), tidy(pair[2])];
    if (LATIN.test(a) && LATIN.test(b) && !CYRILLIC.test(a + b)) {
      const words = isUncommonWord(a.toLowerCase()) || isUncommonWord(b.toLowerCase());
      return { term: `${a} / ${b}`, type: "word choice", sure: words || PAIR_QUOTED.test(s) };
    }
  }

  // The person put the word in quotation marks and asked about it.
  if (usable(quoted) && LANGUAGE_CUE.test(s.replace(quote![0], " "))) {
    const english = LATIN.test(quoted) && !CYRILLIC.test(quoted);
    const type = english ? ruleFor(s)?.type ?? "meaning" : "say in English";
    if (english || /англ|english/i.test(s)) return { term: quoted, type, sure: !(ABOUT_A_PERSON.test(s.replace(quote![0], " ")) && quoted.includes(" ")) };
  }
  const plain = findInQuery(s, isUncommonWord);
  const hit = ruleFor(s);
  if (plain?.sure && !(hit?.sure && hit.term.length < plain.term.length)) return plain;

  if (hit) {
    const term = usable(quoted) ? quoted : tidy(hit.term);
    const english = LATIN.test(term) && !CYRILLIC.test(term);
    if (usable(term) && (english || hit.type === "say in English")) {
      const oneWord = !term.includes(" ") && isUncommonWord(term.toLowerCase());
      return { term, type: hit.type, sure: (hit.sure || oneWord || !!quoted) && term.split(" ").length <= 9 && !/\d/.test(term) };
    }
  }
  // A lone word is judged by the conversation around it, and a long "term" is a story, not a word.
  return plain && plain.type !== "single word" && (plain.type === "grammar" || plain.term.split(" ").length <= 5) ? plain : undefined;
}

function ruleFor(s: string): { type: Found["type"]; term: string; sure: boolean } | undefined {
  for (const [type, re, sure] of RULES) {
    const term = s.match(re)?.[1];
    if (term) return { type, term, sure };
  }
  return undefined;
}

/** "Fix my grammar: …" keeps the person's own text, which shows the mistakes they really make. */
function findCorrection(text: string): Found | undefined {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const first = lines[0].slice(0, 160);
  const last = lines[lines.length - 1].slice(-160);
  const atStart = CORRECTION.test(first);
  if (!atStart && !(lines.length > 1 && CORRECTION.test(last))) return undefined;

  let own: string;
  if (atStart) {
    const colon = lines[0].search(/[:：]/);
    const sameLine = colon >= 0 ? lines[0].slice(colon + 1) : lines.length > 1 ? "" : (lines[0].match(QUOTED)?.[1] ?? "");
    own = [sameLine, ...lines.slice(1)].join("\n");
  } else own = lines.slice(0, -1).join("\n");
  own = own.replace(/^[\s"“«]+|[\s"”»]+$/g, "");

  const letters = own.match(/[a-z\u0400-\u04ff]/gi)?.length ?? 0;
  const latin = own.match(/[a-z]/gi)?.length ?? 0;
  if (own.split(/\s+/).length < 3 || latin < letters * 0.8 || /[{};]\s*$|=>|<\/?\w+>|\w\(\)/m.test(own)) return undefined;
  return { term: own.length > 1500 ? `${own.slice(0, 1500)}…` : own, type: "my writing", sure: false };
}

/** What the person typed or said in one message. */
function ownText(m: ChatMessage): string {
  if (m.author?.role !== "user" || m.metadata?.is_visually_hidden_from_conversation || m.metadata?.is_user_system_message) return "";
  if (m.content?.content_type !== "text" && m.content?.content_type !== "multimodal_text") return "";
  return (m.content.parts ?? [])
    .map((p) => {
      if (typeof p === "string") return p;
      const o = p as { content_type?: string; text?: unknown } | null; // voice chats keep a transcript
      return o?.content_type === "audio_transcription" && typeof o.text === "string" ? o.text : "";
    })
    .filter(Boolean)
    .join("\n");
}

const toMs = (t: number | null | undefined) => (typeof t === "number" && t > 0 ? (t > 1e11 ? t : t * 1000) : undefined);

/** Reads one conversation into the collector. */
export function addConversation(words: WordCollector, chat: Conversation, isUncommonWord: (w: string) => boolean): void {
  if (!chat.mapping) return;
  const messages = Object.values(chat.mapping)
    .map((node) => node?.message)
    .filter((m): m is ChatMessage => !!m)
    .map((m) => ({ text: ownText(m).trim(), time: toMs(m.create_time) ?? toMs(chat.create_time) }))
    .filter((m) => m.text);

  let clear = 0;
  for (const m of messages) clear += findInMessage(m.text, isUncommonWord).filter((f) => f.sure).length;
  const english = clear >= 2 || ENGLISH_CHAT.test(chat.title ?? "");
  for (const m of messages) {
    words.sawMessage(m.time);
    for (const { from, ...found } of findInMessage(m.text, isUncommonWord, english)) {
      words.record(found, { text: from, time: m.time, source: "chatgpt", type: found.type });
    }
  }
}
