/** English words that a learner might look up: real words, minus the 4,000 most common. */
import w20 from "wordlist-english/english-words-20.json";
import w35 from "wordlist-english/english-words-35.json";
import w40 from "wordlist-english/english-words-40.json";
import w50 from "wordlist-english/english-words-50.json";
import w55 from "wordlist-english/english-words-55.json";
import w60 from "wordlist-english/english-words-60.json";

const words = new Set<string>([w20, w35, w40, w50, w55, w60].flat() as string[]);

export const isUncommonWord = (w: string): boolean => words.has(w);
