import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { findLocalAi, servedLocally, type AiServer } from "../ai/localAi";
import { FileTextSink } from "../core/parse/router";
import { readTakeout } from "../core/takeout";
import { saveFile } from "../ui/files";
import { sortWithAi } from "./aiSort";
import { addConversation, type Conversation } from "./chat";
import { toCsv, WordCollector, type WordEntry } from "./extract";
import { isUncommonWord } from "./wordlist";

interface Result {
  entries: WordEntry[];
  searches: number;
  messages: number;
  first?: number;
  last?: number;
}

const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const n = (x: number) => x.toLocaleString("en-US");
const plural = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`;

export function WordsApp() {
  const [progress, setProgress] = useState<{ step: string; fraction: number }>();
  const [result, setResult] = useState<Result>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState<string>();
  const [saved, setSaved] = useState<number>();
  const [over, setOver] = useState(false);

  async function read(files: File[]) {
    if (!files.length || progress) return;
    setProblem(undefined);
    setResult(undefined);
    setSaved(undefined);
    setProgress({ step: "Opening the file", fraction: 0 });
    try {
      const words = new WordCollector(isUncommonWord);
      await readTakeout(files, (path) => new FileTextSink(path, () => {}, (raw) => words.add(raw), (chat) => addConversation(words, chat as Conversation, isUncommonWord)), {
        onProgress: (p) => setProgress({ step: p.step, fraction: p.fraction }),
      });
      if (!words.searches && !words.messages && !words.finish().length) {
        setProblem(
          "No Google searches or ChatGPT chats in this file. Choose the zip that Google or ChatGPT gave you, without unzipping it. If there are several zips, choose all of them.",
        );
        return;
      }
      const entries = words.finish();
      setResult({ entries, searches: words.searches, messages: words.messages, first: words.first, last: words.last });
      setPicked(new Set(entries.filter((e) => e.sure).map((e) => e.key)));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(undefined);
    }
  }

  function setTicks(keys: string[], on: boolean) {
    setSaved(undefined);
    setPicked((old) => {
      const next = new Set(old);
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });
  }

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void read([...e.dataTransfer.files]);
  };

  const sure = useMemo(() => result?.entries.filter((e) => e.sure) ?? [], [result]);
  const unsure = useMemo(() => result?.entries.filter((e) => !e.sure && e.type !== "my writing") ?? [], [result]);
  const writing = useMemo(() => result?.entries.filter((e) => e.type === "my writing") ?? [], [result]);
  const fileName = result?.messages ? (result.searches ? "english-words-all.csv" : "english-words-chatgpt.csv") : "english-words.csv";

  async function save() {
    if (!result) return;
    const chosen = result.entries.filter((e) => picked.has(e.key));
    const outcome = await saveFile(fileName, new Blob([toCsv(chosen)], { type: "text/csv;charset=utf-8" }));
    if (outcome === "saved") setSaved(chosen.length);
  }

  return (
    <main className="page stack words">
      <header className="stack-sm">
        <h1>English words finder</h1>
        <p className="prose">
          Finds the English words and phrases you looked up in Google or asked ChatGPT about. Everything is read on this computer
          and isn't sent anywhere. Only what you tick goes into the file you save.
        </p>
      </header>

      {!progress && (
        <div
          className={over ? "pick over" : "pick"}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          <p>{result ? "Read a different file:" : "Drop your Google Takeout or ChatGPT export zip here, or choose it. You don't need to unzip it."}</p>
          <label>
            <input
              type="file"
              multiple
              accept=".zip,.json,.html"
              onChange={(e) => {
                void read([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <span className={result ? "btn quiet small" : "btn"}>Choose the zip</span>
          </label>
        </div>
      )}

      {progress && (
        <div className="stack-sm" role="status">
          <progress value={progress.fraction} max={1} />
          <p className="muted small">Reading {progress.step}</p>
        </div>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}

      {result && (
        <>
          <p className="prose">
            Read{" "}
            {[
              result.searches > 0 && plural(result.searches, "search", "searches"),
              result.messages > 0 && `${plural(result.messages, "message")} you sent to ChatGPT`,
            ]
              .filter(Boolean)
              .join(" and ") || "0 searches"}
            {result.first !== undefined && result.last !== undefined && ` from ${day(result.first)} to ${day(result.last)}`}. Found{" "}
            <b>{plural(sure.length, "English word or phrase", "English words and phrases")}</b>. Anything about other
            things isn't shown or saved.
          </p>
          <Pile
            title="English lookups"
            note="Untick anything you don't want in the file."
            entries={sure}
            picked={picked}
            onTick={setTicks}
          />
          {unsure.length > 0 && (
            <Pile
              title="Not sure about these"
              note="They could be English lookups or something else. Tick the ones that belong."
              entries={unsure}
              picked={picked}
              onTick={setTicks}
            >
              <AiSort entries={unsure} onKeep={(keys) => setTicks(keys, true)} />
            </Pile>
          )}
          {writing.length > 0 && (
            <Pile
              title="Texts you asked ChatGPT to correct"
              note="These show the mistakes you really make, but some may be private messages. Tick only the ones you're happy to share."
              entries={writing}
              picked={picked}
              onTick={setTicks}
            />
          )}
          <div className="save-bar">
            <button className="btn" disabled={picked.size === 0} onClick={() => void save()}>
              Save {plural(picked.size, "item")}
            </button>
            <p className="small muted" role="status">
              {saved !== undefined
                ? `Saved as ${fileName}, usually in Downloads. Open it to check it, then attach it in the chat with Claude.`
                : "The file holds each ticked item, the sentence you typed, and the date and time."}
            </p>
          </div>
        </>
      )}
    </main>
  );
}

const SHOWN = 300;

function Pile(props: {
  title: string;
  note: string;
  entries: WordEntry[];
  picked: Set<string>;
  onTick: (keys: string[], on: boolean) => void;
  children?: React.ReactNode;
}) {
  const [filter, setFilter] = useState("");
  const [all, setAll] = useState(false);
  const q = filter.trim().toLowerCase();
  const matching = q
    ? props.entries.filter((e) => e.term.toLowerCase().includes(q) || e.lookups.some((l) => l.text.toLowerCase().includes(q)))
    : props.entries;
  const shown = all ? matching : matching.slice(0, SHOWN);
  const ticked = props.entries.filter((e) => props.picked.has(e.key)).length;
  const keys = matching.map((e) => e.key);

  return (
    <section className="stack-sm">
      <div className="pile-head">
        <h2>{props.title}</h2>
        <span className="muted small num">
          {n(ticked)} of {n(props.entries.length)} ticked
        </span>
      </div>
      <p className="muted small">{props.note}</p>
      {props.children}
      <div className="row">
        <input
          className="input"
          style={{ flex: "1 1 12rem", width: "auto" }}
          type="search"
          placeholder="Search this list"
          aria-label={`Search in ${props.title}`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button className="btn quiet small" onClick={() => props.onTick(keys, true)}>
          Tick all
        </button>
        <button className="btn quiet small" onClick={() => props.onTick(keys, false)}>
          Untick all
        </button>
      </div>
      {shown.length > 0 ? (
        <ul className="word-list">
          {shown.map((e) => (
            <li key={e.key}>
              <label>
                <input type="checkbox" checked={props.picked.has(e.key)} onChange={(ev) => props.onTick([e.key], ev.target.checked)} />
                <span className="term">{e.term}</span>
                <span className="muted small num">
                  {e.type}
                  {e.lookups.length > 1 && `, ${e.lookups.length} times`}
                </span>
                {e.lookups[0].text !== e.term && <span className="typed muted small">{e.lookups[0].text}</span>}
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing here.</p>
      )}
      {matching.length > shown.length && (
        <button className="btn quiet small" style={{ alignSelf: "flex-start" }} onClick={() => setAll(true)}>
          Show all {n(matching.length)}
        </button>
      )}
    </section>
  );
}

/** Only appears when the page runs from this PC's own server and an AI program answers. */
function AiSort(props: { entries: WordEntry[]; onKeep: (keys: string[]) => void }) {
  const [server, setServer] = useState<AiServer>();
  const [model, setModel] = useState("");
  const [done, setDone] = useState<number>();
  const [message, setMessage] = useState<string>();
  const stop = useRef<AbortController>(undefined);

  useEffect(() => {
    if (!servedLocally()) return;
    let live = true;
    void findLocalAi().then((s) => {
      if (!live || !s?.models.length) return;
      setServer(s);
      setModel(s.models[0]);
    });
    return () => {
      live = false;
      stop.current?.abort();
    };
  }, []);

  if (!server) return null;

  async function run() {
    if (!server) return;
    stop.current = new AbortController();
    setMessage(undefined);
    setDone(0);
    try {
      const keep = await sortWithAi(server, model, props.entries, setDone, stop.current.signal);
      props.onKeep([...keep]);
      setMessage(`The AI ticked ${plural(keep.size, "item")}. Small models make mistakes, so look through the list.`);
    } catch (err) {
      setMessage(stop.current.signal.aborted ? "Stopped. Nothing was ticked." : `The AI stopped: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDone(undefined);
    }
  }

  return (
    <div className="stack-sm">
      <div className="row">
        <button className="btn secondary small" disabled={done !== undefined} onClick={() => void run()}>
          Let the AI on this PC sort them
        </button>
        {server.models.length > 1 && (
          <select className="input" style={{ width: "auto" }} aria-label="AI model" value={model} onChange={(e) => setModel(e.target.value)}>
            {server.models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        )}
        {done !== undefined && (
          <>
            <span className="muted small num" role="status">
              {n(done)} of {n(props.entries.length)} sorted
            </span>
            <button className="btn quiet small" onClick={() => stop.current?.abort()}>
              Stop
            </button>
          </>
        )}
      </div>
      {message && (
        <p className="small" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
