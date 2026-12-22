import { describe, expect, it } from "vitest";
import { findInAddress, findInQuery, toCsv, WordCollector } from "../src/words/extract";
import { isUncommonWord } from "../src/words/wordlist";

const f = (q: string) => findInQuery(q, isUncommonWord);

describe("English lookups in searches", () => {
  it.each([
    ["ubiquitous meaning", "ubiquitous", "meaning"],
    ["what does it is what it is mean", "it is what it is", "meaning"],
    ["What does “hedge your bets” mean?", "hedge your bets", "meaning"],
    ["leverage meaning in slang", "leverage", "meaning"],
    ["define serendipity", "serendipity", "meaning"],
    ["definition of poignant", "poignant", "meaning"],
    ["what is the meaning of reluctant", "reluctant", "meaning"],
    ["что значит touch base", "touch base", "meaning"],
    ["що означає overwhelmed", "overwhelmed", "meaning"],
    ["nevertheless перевод", "nevertheless", "translation"],
    ["awkward переклад українською", "awkward", "translation"],
    ["as per usual перевод на русский", "as per usual", "translation"],
    ["как переводится bargain", "bargain", "translation"],
    ["thorough на русском", "thorough", "translation"],
    ["как будет одолжить по английски", "одолжить", "say in English"],
    ["терпіння англійською", "терпіння", "say in English"],
    ["how to say смекалка in english", "смекалка", "say in English"],
    ["another word for important", "important", "synonym"],
    ["happy synonym", "happy", "synonym"],
    ["how to pronounce worcestershire", "worcestershire", "pronunciation"],
    ["squirrel произношение", "squirrel", "pronunciation"],
    ["present perfect vs past simple", "present perfect vs past simple", "grammar"],
  ])("%s", (q, term, type) => {
    expect(f(q)).toEqual({ term, type, sure: true });
  });

  it.each([
    "dream about snakes meaning",
    "tower tarot card meaning",
    "blood test wbc meaning",
    "some song lyrics перевод",
    "difference between lcd and oled",
    "ubiquitous",
    "western union перевод",
    "photoshop на русском",
    "книга на английском",
    "what is a mortgage",
    "что такое leverage",
  ])("is not sure about: %s", (q) => {
    expect(f(q)?.sure).toBe(false);
  });

  it.each([
    "weather kyiv",
    "chest pain left side",
    "what does it mean when a girl ignores you",
    "what does it mean",
    "john smith facebook",
    "как снять квартиру в киеве",
    "что значит сон про змею",
    "меланхолия значение",
    "bonjour meaning in french",
    "carpe diem latin translation in latin",
    "how to use ollama",
    "1111 meaning",
    "google translate",
    "google перевод",
    "urban dictionary",
    "cambridge dictionary",
    "translate english to russian",
    "translation english russian",
    "cpu usage",
    "what is love",
    "what is the time in tokyo",
    "bank login",
    "house",
    "youtube",
    "купить телефон",
    "погода",
  ])("leaves out: %s", (q) => {
    expect(f(q)).toBeUndefined();
  });
});

describe("dictionary pages and Google Translate", () => {
  it.each([
    ["https://www.merriam-webster.com/dictionary/ubiquitous", "ubiquitous"],
    ["https://dictionary.cambridge.org/dictionary/english/touch-base", "touch-base"],
    ["https://dictionary.cambridge.org/us/dictionary/english-russian/reluctant", "reluctant"],
    ["https://www.oxfordlearnersdictionaries.com/definition/english/subtle_1?q=subtle", "subtle"],
    ["https://www.urbandictionary.com/define.php?term=salty", "salty"],
    ["https://wooordhunt.ru/word/thorough", "thorough"],
    ["https://translate.google.com/?sl=en&tl=uk&text=overwhelmed&op=translate", "overwhelmed"],
    ["https://translate.google.com/#en/ru/bargain", "bargain"],
  ])("%s", (url, term) => {
    expect(findInAddress(url)).toMatchObject({ term, sure: true });
  });

  it.each([
    "https://dictionary.cambridge.org/dictionary/french-english/bonjour",
    "https://translate.google.com/?sl=en&tl=ru&text=hey%20are%20you%20free%20to%20talk%20tonight%20about%20us",
    "https://translate.google.com/?sl=fr&tl=ru&text=bonjour",
    "https://bank.example/account",
    "https://www.merriam-webster.com/",
  ])("leaves out %s", (url) => {
    expect(findInAddress(url)).toBeUndefined();
  });
});

describe("collecting", () => {
  const search = (q: string, time: string) => ({ title: `Searched for ${q}`, titleUrl: `https://www.google.com/search?q=${encodeURIComponent(q)}`, time });

  it("merges repeats, counts real returns, and settles unclear words", () => {
    const c = new WordCollector(isUncommonWord);
    c.add(search("ubiquitous", "2022-03-01T10:00:00Z"));
    c.add(search("ubiquitous meaning", "2022-03-01T10:00:20Z"));
    c.add({ title: "Visited x", titleUrl: "https://www.google.com/url?q=https://www.merriam-webster.com/dictionary/ubiquitous&usg=1", time: "2022-03-01T10:01:00Z" });
    c.add(search("ubiquitous meaning", "2022-05-01T10:00:00Z"));
    c.add(search("ubiquitous meaning", "2022-05-01T10:00:00Z")); // same record from Chrome
    c.add(search("my secret search", "2022-06-01T10:00:00Z"));
    const out = c.finish();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ term: "ubiquitous", sure: true, type: "meaning" });
    expect(out[0].lookups).toHaveLength(2);
    expect(c.searches).toBe(4);
    expect(toCsv(out)).not.toContain("secret");
  });

  it("writes a safe CSV", () => {
    const csv = toCsv([{ key: "a", term: 'say "hi", ok', type: "meaning", sure: true, lookups: [{ text: "=1+1 meaning", source: "search", type: "meaning" }] }]);
    expect(csv).toContain('"say ""hi"", ok",meaning,1,\'=1+1 meaning,,search');
  });
});
