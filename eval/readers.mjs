// 2 つの読みの食い違いで、chibi-yomi の誤読をどれだけ見つけられるかを、正解のある文で測る。
//
//   node eval/readers.mjs --jsut <jsut-label の写し> --ita <ita-corpus の写し> --out <結果の置き場>
//
// jsut-ids.json は、chibi-yomi の prepare/evalsets.py が選ぶ 1,000 文の番号。keys を basic5000.yaml の 5,000 の番号として、
//   sorted(random.Random(20261119).sample(sorted(keys), 1000))
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { loadReaders } from "../src/models.mjs";
import { read } from "../src/read.mjs";
import { itaRows, jsutRows, RULES, score } from "./score.mjs";

const percent = (part, whole) => (whole ? `${part} / ${whole}（${(100 * part / whole).toFixed(1)}%）` : `${part} / 0`);
const NAMES = { iu: "", apart: "・イウ≠ユウ", strict: "・厳しい" };

function table(results) {
  const columns = results.flatMap(({ name, scores }) => Object.entries(scores).map(([rule, result]) => [name + NAMES[rule], result]));
  const row = (label, cell) => `| ${label} | ${columns.map(([, result]) => cell(result)).join(" | ")} |`;
  return [
    `| | ${columns.map(([name]) => name).join(" | ")} |`, `|---|${"---|".repeat(columns.length)}`,
    row("文", (r) => r.sentences), row("chibi-yomi の誤読の文", (r) => r.wrong),
    row("そのうち、食い違いで見つかった文", (r) => percent(r.found, r.wrong)),
    row("食い違った文（書き手が見る文）", (r) => percent(r.pending, r.sentences)),
    row("そのうち、本当に誤読だった文", (r) => percent(r.found, r.pending)),
    row("食い違った文で、Mecari だけが正しい", (r) => r.onlyMecari), row("食い違った文で、chibi-yomi だけが正しい", (r) => r.onlyYomi),
    row("食い違った文で、どちらも違う", (r) => r.neither), row("Mecari の誤読の文", (r) => r.mecariWrong),
  ].join("\n");
}

const misses = ({ name, scores: { iu } }) => `## 見逃した文: ${name}（${iu.missed.length} 文）\n\n${
  iu.missed.map(({ id, difference }) => `- ${id}: ${difference}`).join("\n") || "ありません。"}`;

const NOTE = `比べ方は、正解と比べるときにも、2 つの読みを比べるときにも、同じものを使う。トウキョウ と トーキョー は同じとみなし、アクセントの違いは数えない。

- 名前だけの列: イウ と ユウ も同じとみなす。check の比べ方で、ITA では chibi-yomi の公式の比べ方と同じ。
- イウ≠ユウ: 別とみなす。JSUT での chibi-yomi の公式の比べ方。
- 厳しい: 長音もそろえず、書かれたカナの音のまま比べる。

見逃した文は、名前だけの列のもの。文の番号と、2 つの読みが一致した読み→正解の違う所だけを書く。文と正解の読みは、ここには写していない。
JSUT の番号と正解は [jsut-label](https://github.com/sarulab-speech/jsut-label)（文の出典によって CC BY-SA 4.0、CC BY-SA 3.0、CC BY 2.0）、
ITA は [ITA コーパス](https://github.com/mmorise/ita-corpus)（パブリックドメイン）のもの。`;

/** 別のスレッドで `texts` を読む。JSUT と ITA を並べて読み、1 分ほどで終わらせる。 */
const answersOf = (texts) => new Promise((resolve, reject) => {
  new Worker(new URL(import.meta.url), { workerData: texts }).once("message", resolve).once("error", reject);
});

async function main() {
  let options;
  try {
    options = parseArgs({ options: { jsut: { type: "string" }, ita: { type: "string" }, out: { type: "string" } } }).values;
    if (!options.jsut || !options.ita || !options.out) throw new Error("--jsut・--ita・--out が要ります");
  } catch (error) {
    console.error(`${error.message}\n使い方: node eval/readers.mjs --jsut <jsut-label の写し> --ita <ita-corpus の写し> --out <結果の置き場>`);
    process.exitCode = 2;
    return;
  }
  try {
    const text = (...path) => readFile(join(...path), "utf8");
    const ids = JSON.parse(await readFile(new URL("jsut-ids.json", import.meta.url), "utf8"));
    const sets = [
      { name: "JSUT", rules: ["iu", "apart", "strict"],
        rows: jsutRows(await text(options.jsut, "text_kana/basic5000.yaml"), await text(options.jsut, "e2e_symbol/phoneme.yaml"), ids) },
      { name: "ITA", rules: ["iu", "strict"], rows: [...itaRows(await text(options.ita, "emotion_transcript_ruby_utf8.txt")),
                                                    ...itaRows(await text(options.ita, "recitation_transcript_ruby_utf8.txt"))] },
    ];
    const results = await Promise.all(sets.map(async ({ name, rules, rows }) => {
      const answers = await answersOf(rows.map((row) => row.text));
      return { name, scores: Object.fromEntries(rules.map((rule) => [rule, score(rows, answers, RULES[rule])])) };
    }));
    await mkdir(options.out, { recursive: true });
    await writeFile(join(options.out, "readers.json"), `${JSON.stringify(results, null, 2)}\n`);
    await writeFile(join(options.out, "readers.md"), `# 2 つの読みの食い違いで見つかる誤読\n\n${table(results)}\n\n${NOTE}\n\n${results.map(misses).join("\n\n")}\n`);
    console.log(table(results));
  } catch (error) {
    console.error(`測れませんでした: ${error.message}`);
    process.exitCode = 2;
  }
}

if (isMainThread) {
  await main();
} else {
  const readers = await loadReaders();
  parentPort.postMessage(workerData.map((text) => read(readers, text)));
}
