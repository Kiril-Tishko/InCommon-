import { describe, expect, it } from "vitest";
import { addConversation, findInMessage, type Conversation } from "../src/words/chat";
import { WordCollector } from "../src/words/extract";
import { isCandidatePath, FileTextSink } from "../src/core/parse/router";
import { isUncommonWord } from "../src/words/wordlist";

const f = (m: string, inEnglish = false) => findInMessage(m, isUncommonWord, inEnglish);
const brief = (m: string, inEnglish = false) => f(m, inEnglish).map((x) => [x.term, x.type, x.sure]);

describe("English questions in chat messages", () => {
  it.each([
    ["what does leverage mean", "leverage", "meaning"],
    ["Hey, what does \"float an idea\" mean?", "float an idea", "meaning"],
    ["Hi! Can you explain the phrase 'touch base' to me?", "touch base", "meaning"],
    ["what does the word contingent mean in this sentence: The offer is contingent on the bank", "contingent", "meaning"],
    ["what does he mean by “sweetener”", "sweetener", "meaning"],
    ["what's the meaning of irascible in simple words", "irascible", "meaning"],
    ["what is the etymology of cranberry", "cranberry", "meaning"],
    ["объясни слово leverage простыми словами", "leverage", "meaning"],
    ["поясни фразу hedge your bets", "hedge your bets", "meaning"],
    ["привет, что значит kerfuffle?", "kerfuffle", "meaning"],
    ["переведи sweetener на русский", "sweetener", "translation"],
    ["как сказать смекалка на английском", "смекалка", "say in English"],
    ["how do I say одолжить in English?", "одолжить", "say in English"],
    ["give me 5 synonyms for angry", "angry", "synonym"],
    ["does \"I am agree\" sound natural?", "I am agree", "meaning"],
    ["how to pronounce worcestershire please", "worcestershire", "pronunciation"],
    ["whats the difference between imply and infer", "imply / infer", "word choice"],
    ['is it "in the weekend" or "on the weekend"?', "in the weekend / on the weekend", "word choice"],
    ["how would a native speaker say 'мне лень' in english", "мне лень", "say in English"],
    ["use bereft in a sentence", "bereft", "usage"],
    ["что означает фраза to railroad someone в сериале Succession", "to railroad someone", "meaning"],
    ["переведи: I'm conflicted out", "I'm conflicted out", "translation"],
    ["what's a synonym for 'important'", "important", "synonym"],
    ["translate 'to wheedle' to ukrainian", "to wheedle", "translation"],
  ])("%s", (message, term, type) => {
    expect(brief(message)).toEqual([[term, type, true]]);
  });

  it.each([
    "what does my boss mean by that",
    "write me a workout plan",
    "what does this error mean",
    "what does it mean if my chest hurts",
    "fix this function: const a = () => { return 1; }",
    "what is the best laptop for students",
    "I had a fight with Anna yesterday and I feel awful",
    "explain quantum physics to me",
    "как приготовить борщ",
    "translate this to english: Привет, мама, я сегодня не приеду, потому что поссорился с начальником",
    "thanks",
    "what's the difference between iPhone 15 and 16",
    "Чим відрізняється lie від lay?",
    "what does my ex mean by 'I need space'",
    "she said \"we should hang out\", what does that mean",
    "my blood test says ALT is high, what does it mean",
    "meaning of life",
    "what does the \"check engine\" light in my car do",
  ])("isn't sure about, or leaves out: %s", (message) => {
    expect(f(message).filter((x) => x.sure)).toEqual([]);
  });

  it("keeps only the sentence that asks, not what is around it", () => {
    const [found] = f("My boss Anna shouted at me today. What does \"railroad someone\" mean? I am so tired of this job.");
    expect(found.term).toBe("railroad someone");
    expect(found.from).toBe('What does "railroad someone" mean?');
  });

  it("puts texts sent for correction aside, unticked", () => {
    expect(brief("Correct my grammar: I am agree with you, but we must to discuss it")).toEqual([
      ["I am agree with you, but we must to discuss it", "my writing", false],
    ]);
    expect(brief("исправь ошибки в тексте\nYesterday I have went to the shop with my friend")).toEqual([
      ["Yesterday I have went to the shop with my friend", "my writing", false],
    ]);
    expect(brief("Проверь текст: Вчера я пошёл в магазин и купил хлеб")).toEqual([]);
  });

  it("counts a bare word only inside a chat about English", () => {
    expect(brief("wheedle")).toEqual([]);
    expect(brief("wheedle", true)).toEqual([["wheedle", "single word", true]]);
    expect(brief("and knuckle under?", true)).toEqual([["knuckle under", "meaning", false]]);
    expect(brief("thanks", true)).toEqual([]);
  });
});

const message = (role: string, text: string, time: number | null, extra: object = {}) => ({
  message: { author: { role }, create_time: time, content: { content_type: "text", parts: [text] }, ...extra },
});

const chat: Conversation = {
  title: "New chat",
  create_time: 1764000000.5,
  mapping: {
    root: { message: null },
    a: message("system", "what does secretsystem mean", null),
    b: message("user", 'what does "conflicted out" mean', 1764000001.25),
    c: message("assistant", "what does assistantword mean", 1764000002),
    d: message("user", "what does purview mean", 1764000900),
    e: message("user", "wheedle", 1764001800),
    f: message("user", "what does hiddenword mean", 1764001900, { metadata: { is_visually_hidden_from_conversation: true } }),
    g: { message: { author: { role: "user" }, create_time: null, content: { content_type: "multimodal_text", parts: [{ content_type: "audio_transcription", text: "what does irascible mean" }, { content_type: "image_asset_pointer" }] } } },
  },
};

describe("a ChatGPT export", () => {
  it("reads only the person's own messages, with their dates", () => {
    const words = new WordCollector(isUncommonWord);
    addConversation(words, chat, isUncommonWord);
    const found = words.finish();
    expect(found.map((e) => e.term).sort()).toEqual(["conflicted out", "irascible", "purview", "wheedle"]);
    expect(found.every((e) => e.sure && e.lookups[0].source === "chatgpt")).toBe(true);
    expect(words.messages).toBe(4);
    expect(found.find((e) => e.term === "conflicted out")!.lookups[0].time).toBe(1764000001250);
    expect(words.first).toBe(1764000000500);
  });

  it("is read from split files in small chunks, and ignored by InCommon", () => {
    const json = JSON.stringify([chat, { ...chat, title: 'Tricky "[{" title' }]);
    const seen: unknown[] = [];
    const sink = new FileTextSink("export/conversations-000.json", () => {}, undefined, (c) => seen.push(c));
    for (let i = 0; i < json.length; i += 700) sink.push(json.slice(i, i + 700));
    sink.end();
    expect(seen).toHaveLength(2);
    const other = new FileTextSink("conversations.json", () => { throw new Error("read"); });
    other.push(json);
    other.end();
    expect(other.recognised).toBeNull();
    expect(isCandidatePath("chat.html")).toBe(false);
    expect(isCandidatePath("conversations.json")).toBe(true);
  });
});
