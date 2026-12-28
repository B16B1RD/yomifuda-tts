// 2 つの読みの食い違いで、chibi-yomi の誤読をどれだけ見つけられるかを、正解のある文で測る。
//
//   node eval/readers.mjs --jsut <jsut-label の写し> --ita <ita-corpus の写し> --out <結果の置き場>
//
// jsut-ids.json は、chibi-yomi の prepare/evalsets.py が選ぶ 1,000 文の番号。keys を basic5000.yaml の 5,000 の番号として、
//   sorted(random.Random(20261119).sample(sorted(keys), 1000))
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { iu, normalized } from "../src/reading.mjs";
import { loadReaders } from "../src/models.mjs";
import { read } from "../src/read.mjs";
import { itaRows, jsutRows, RULES, score } from "./score.mjs";

const percent = (part, whole) => (whole ? `${part} / ${whole}（${(100 * part / whole).toFixed(1)}%）` : `${part} / 0`);

function table(results) {
  const columns = results.flatMap(({ name, usual, strict }) => [[name, usual], [`${name}・厳しい比べ方`, strict]]);
  const row = (label, cell) => `| ${label} | ${columns.map(([, result]) => cell(result)).join(" | ")} |`;
  return [
    `| | ${columns.map(([name]) => name).join(" | ")} |`, `|---|${"---|".repeat(columns.length)}`,
    row("文", (r) => r.sentences), row("chibi-yomi の誤読の文", (r) => r.wrong),
    row("そのうち、食い違いで見つかった文", (r) => percent(r.found, r.wrong)),
    row("食い違った文（書き手が見る文）", (r) => percent(r.pending, r.sentences)),
    row("そのうち、本当に誤読だった文", (r) => percent(r.found, r.pending)), row("Mecari の誤読の文", (r) => r.mecariWrong),
  ].join("\n");
}

const misses = ({ name, usual }) => `## 見逃した文: ${name}（${usual.missed.length} 文）\n\n${usual.missed.map((m) => (
  `- ${m.id} ${m.text}\n  - 正解: \`${m.answer}\`\n  - chibi-yomi: \`${m["chibi-yomi"]}\`\n  - Mecari: \`${m.mecari}\``)).join("\n") || "ありません。"}`;

let options;
try {
  options = parseArgs({ options: { jsut: { type: "string" }, ita: { type: "string" }, out: { type: "string" } } }).values;
  if (!options.jsut || !options.ita || !options.out) throw new Error("--jsut・--ita・--out が要ります");
} catch (error) {
  console.error(`${error.message}\n使い方: node eval/readers.mjs --jsut <jsut-label の写し> --ita <ita-corpus の写し> --out <結果の置き場>`);
  process.exit(2);
}

try {
  const text = (...path) => readFile(join(...path), "utf8");
  const ids = JSON.parse(await readFile(new URL("jsut-ids.json", import.meta.url), "utf8"));
  const sets = [
    { name: "JSUT", right: RULES.jsut, rows: jsutRows(await text(options.jsut, "text_kana/basic5000.yaml"), await text(options.jsut, "e2e_symbol/phoneme.yaml"), ids) },
    { name: "ITA", right: RULES.ita, rows: [...itaRows(await text(options.ita, "emotion_transcript_ruby_utf8.txt")),
                                          ...itaRows(await text(options.ita, "recitation_transcript_ruby_utf8.txt"))] },
  ];
  const readers = await loadReaders();
  const results = sets.map(({ name, right, rows }) => {
    const answers = rows.map((row) => read(readers, row.text));
    return { name, usual: score(rows, answers, { right, agree: (moras) => iu(normalized(moras)) }),
             strict: score(rows, answers, { right: RULES.strict, agree: RULES.strict }) };
  });
  const report = `# 2 つの読みの食い違いで見つかる誤読\n\n${table(results)}\n\n`
    + "ふつうの比べ方は、トウキョウ と トーキョー を同じとみなす（chibi-yomi の評価と同じ）。厳しい比べ方は、書かれたカナの音のまま比べる。"
    + `アクセントの違いは、どちらでも数えない。\n\n${results.map(misses).join("\n\n")}\n`;
  await mkdir(options.out, { recursive: true });
  await writeFile(join(options.out, "readers.json"), `${JSON.stringify(results, null, 2)}\n`);
  await writeFile(join(options.out, "readers.md"), report);
  console.log(table(results));
} catch (error) {
  console.error(`測れませんでした: ${error.message}`);
  process.exitCode = 2;
}
