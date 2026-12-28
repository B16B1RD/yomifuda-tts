// commit した読みを chibi-tts で話させ、chibi-asr に聞き取らせて、声が読みのとおりに話しているかの目安を測る。
//
//   node eval/listen.mjs [--all] [--out <結果の置き場>]
//
// 1 分ほどで終わるように、記事ごとに等間隔の 20 文を聞き取る。--all は全部の文で、数分かかる。
// 比べるのは、chibi-asr が音から直接書くカナ。書き起こした文を chibi-yomi に読ませると、chibi-yomi の誤読も混ざる。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { load as loadRecognizer } from "chibi-runtime/asr";
import { layer1, limitPeak, load as loadVoice } from "chibi-runtime/tts";
import { ARTICLES } from "../demo/serve.mjs";
import { ensure, modelsDir, ofCatalog, voiceModel } from "../src/models.mjs";
import { morasOfReading } from "../src/reading.mjs";
import { parse } from "../web/readings.mjs";
import { readerOf, say } from "../web/say.mjs";
import { distance, RULES, shortDiff } from "./score.mjs";

const VOICE = "mio";
const EACH = 20;
// モーラの 1 割より多く違えば、大きく違う文とみなす。
const FAR = 0.1;

/** 24 kHz の音を、chibi-asr が受け取る 16 kHz・16 ビットにする。8 kHz より高い音は、折り返して雑音になるので除く。 */
function resampled(audio) {
  const REACH = 24, RATIO = 1.5;
  const sinc = (x) => (x ? Math.sin(Math.PI * x) / (Math.PI * x) : 1);
  return Int16Array.from({ length: Math.floor(audio.length / RATIO) }, (_, i) => {
    const at = i * RATIO;
    let sum = 0;
    for (let k = Math.max(0, Math.ceil(at - REACH)); k <= Math.min(audio.length - 1, at + REACH); k++) {
      const x = at - k;
      sum += audio[k] * sinc(x / RATIO) / RATIO * (0.5 + 0.5 * Math.cos(Math.PI * x / REACH));
    }
    return Math.max(-1, Math.min(1, sum)) * 32767;
  });
}

async function listener() {
  const options = { base: pathToFileURL(modelsDir()).href, cache: false };
  const [speaker, recognizer] = await Promise.all([loadVoice("chibi-tts", { ...options, reader: readerOf(layer1) }), loadRecognizer("chibi-asr", options)]);
  parentPort.on("message", ({ i, reading }) => {
    const audio = say(speaker, { layer1, limitPeak }, reading, { voice: VOICE, speed: 1 });
    const ear = recognizer.listen();
    const heard = [ear.push(resampled(audio)), ear.finish()].flatMap((json) => JSON.parse(json).utterances);
    ear.free();
    parentPort.postMessage({ i, seconds: audio.length / speaker.sampleRate, heard: heard.map(({ kana }) => kana).join(""), written: heard.map(({ text }) => text).join("") });
  });
  parentPort.postMessage({});
}

/** 文を、空いたスレッドから順に渡して聞き取らせる。長い文から渡すと、終わりがそろう。 */
async function hear(rows) {
  const answers = [], queue = rows.map(({ reading }, i) => ({ i, reading })).sort((a, b) => b.reading.length - a.reading.length);
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), rows.length) }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url));
    worker.once("error", reject);
    worker.on("message", ({ i, ...answer }) => {
      if (i !== undefined) answers[i] = answer;
      const next = queue.shift();
      if (next) worker.postMessage(next);
      else resolve(worker.terminate());
    });
  })));
  return answers;
}

const percent = (part, whole) => `${(100 * part / whole).toFixed(1)}%`;

function report({ all, articles, far }) {
  const total = articles.reduce((sum, { sentences, moras, wrong, seconds, exact, far: count }) => ({ name: "合計", sentences: sum.sentences + sentences,
    moras: sum.moras + moras, wrong: sum.wrong + wrong, seconds: sum.seconds + seconds, exact: sum.exact + exact, far: sum.far + count }));
  const columns = [...articles, total], row = (label, cell) => `| ${label} | ${columns.map(cell).join(" | ")} |`;
  const table = [
    row("", ({ name }) => name), `|---|${"---|".repeat(columns.length)}`,
    row("聞き取った文", (a) => a.sentences), row("音の長さ", (a) => `${a.seconds.toFixed(0)} 秒`), row("読みのモーラ（拍）", (a) => a.moras),
    row("違ったモーラ", (a) => `${a.wrong}（${percent(a.wrong, a.moras)}）`), row("すべて同じだった文", (a) => a.exact), row("大きく違った文", (a) => a.far),
  ].join("\n");
  return `# 声が、確かめた読みのとおりに話しているか（機械による目安）\n\n${table}\n\n`
    + `${all ? "3 本の全部の文" : `記事ごとに等間隔に選んだ ${EACH} 文`}の commit した読みを、chibi-tts（${VOICE}）に話させ、chibi-asr（int8）が音から書いたカナと、モーラごとに比べた。`
    + `違ったモーラは、抜けた・増えた・替わった数の合計。長音の書き方の違いと、イウ と ユウ の違いは数えない。\n\n`
    + `聞き取りのモデルも間違えるので、この割合は、声の誤りの割合ではない。アクセントは比べていない。人が聴いて確かめたものでもない。\n\n`
    + `## 大きく違った文（モーラの ${100 * FAR}% より多い）\n\n`
    + (far.map((f) => `- ${f.name}: ${f.text}\n  - 読み→聞き取り: ${f.difference}（${percent(f.wrong, f.moras)}）\n  - 読み: \`${f.reading}\`\n  - 聞き取り: ${f.heard}`).join("\n") || "ありません。") + "\n";
}

async function main() {
  const { out, all } = parseArgs({ options: { out: { type: "string", default: fileURLToPath(new URL("results", import.meta.url)) }, all: { type: "boolean", default: false } } }).values;
  await voiceModel();
  await ensure(ofCatalog("chibi-asr"));
  const rows = [];
  for (const name of ARTICLES) {
    const spoken = parse(await readFile(new URL(`../demo/${name}.yomi.json`, import.meta.url), "utf8")).filter(({ reading }) => reading);
    const chosen = all ? spoken : Array.from({ length: EACH }, (_, i) => spoken[Math.floor(i * spoken.length / EACH)]);
    rows.push(...chosen.map(({ text, reading }) => ({ name, text, reading })));
  }
  const answers = await hear(rows);
  const compared = rows.map((row, i) => {
    // 句の初めの ー など、音にならないカナは除く。
    const a = morasOfReading(row.reading), b = morasOfReading(answers[i].heard.replace(/[^ァ-ヴー]/g, "").replace(/^ー+/, ""));
    return { ...row, ...answers[i], moras: a.length, wrong: distance(RULES.iu(a), RULES.iu(b)), difference: shortDiff(a, b, RULES.iu) };
  });
  const isFar = ({ wrong, moras }) => wrong > FAR * moras;
  const sum = (of, key) => of.reduce((total, row) => total + row[key], 0);
  const result = {
    all,
    articles: ARTICLES.map((name) => {
      const of = compared.filter((row) => row.name === name);
      return { name, sentences: of.length, seconds: sum(of, "seconds"), moras: sum(of, "moras"), wrong: sum(of, "wrong"),
               exact: of.filter(({ wrong }) => !wrong).length, far: of.filter(isFar).length };
    }),
    far: compared.filter(isFar), sentences: compared,
  };
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "listen.json"), `${JSON.stringify(result, null, 2)}\n`);
  await writeFile(join(out, "listen.md"), report(result));
  console.log(report(result));
}

if (!isMainThread) {
  await listener();
} else {
  try {
    await main();
  } catch (error) {
    console.error(`測れませんでした: ${error.message}`);
    process.exitCode = 2;
  }
}
