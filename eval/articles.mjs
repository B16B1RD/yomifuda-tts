// demo/ の 3 本の記事で、見つけた誤読・見逃し・書き手の手間・読みのファイルの大きさを測る。
//
//   node eval/articles.mjs [--out <結果の置き場>]
//
// judged/*.json は、ルビも語の読みも使わない chibi-yomi の読みを、Claude が 1 文ずつ読んで判定したもの。misread が null なら誤読なし。
// also は、commit した読みと音が違っても誤読としない理由（どちらの読みも通る）。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { ARTICLES } from "../demo/serve.mjs";
import { entryOf, wordsOf } from "../src/check.mjs";
import { Failure } from "../src/failure.mjs";
import { loadReaders } from "../src/models.mjs";
import { openPage, rowsOf } from "../src/page.mjs";
import { read } from "../src/read.mjs";
import { sameReading } from "../src/reading.mjs";
import { loadWords } from "../src/words.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const letters = (texts) => texts.reduce((sum, text) => sum + [...text].length, 0);
const texts = (rows) => rows.map(({ text }) => text);

async function measure(name, readers) {
  const page = await openPage(here(`../demo/${name}.html`)), dictionary = await loadWords(page);
  const judged = new Map(JSON.parse(await readFile(here(`judged/${name}.json`), "utf8")).map((row) => [row.text, row]));
  const plain = page.sentences.map(({ text }) => {
    const answers = read(readers, text), judgement = judged.get(text);
    if (judgement?.["chibi-yomi"] !== answers["chibi-yomi"]) throw new Failure(`eval/judged/${name}.json の判定が古くなっています。判定し直してください。\n${text}`);
    return { text, ...answers, misread: judgement.misread, pending: !sameReading(answers["chibi-yomi"], answers.mecari) };
  });
  const wrong = plain.filter(({ misread }) => misread), seen = plain.filter(({ pending }) => pending);

  const decided = rowsOf(page);
  if (!decided.every((row) => row && row.by !== "pending")) throw new Failure(`demo/${name}.yomi.json の読みが決まっていません。`);
  // 正しいとして配る読みと食い違うのに、誤読に数えていない文があれば、見逃しを少なく数えてしまう。
  plain.forEach(({ text, misread, "chibi-yomi": yomi }, i) => {
    if (!misread && !judged.get(text).also && !sameReading(yomi, decided[i].reading)) {
      throw new Failure(`eval/judged/${name}.json では誤読なしですが、demo/${name}.yomi.json の読みと音が違います。misread か also を書いてください。\n${text}`);
    }
  });
  const entry = (sentence) => {
    const words = wordsOf(dictionary, sentence);
    return entryOf(sentence.text, words, read(readers, sentence.text, words));
  };
  const helped = page.sentences.map((sentence, i) => ({ ...entry(sentence), decided: decided[i] }));
  const waiting = helped.filter(({ by }) => by === "pending");
  const some = (test) => waiting.filter(({ candidates, decided: { reading } }) => Object.values(candidates).some((candidate) => test(candidate, reading))).length;
  const chosen = some((candidate, reading) => candidate === reading), sounds = some(sameReading);
  const corrected = helped.filter((row) => row.by === "agreed" && row.decided.by === "writer");
  const file = await readFile(page.readings);
  return {
    name, title: page.title, sentences: plain.length, letters: letters(texts(plain)),
    plain: { misread: wrong.length, found: wrong.filter(({ pending }) => pending).length,
             missed: wrong.filter(({ pending }) => !pending).map(({ text, misread, "chibi-yomi": yomi }) => ({ text, misread, "chibi-yomi": yomi })),
             pending: seen.length, pendingLetters: letters(texts(seen)), pendingRight: seen.filter(({ misread }) => !misread).length },
    helped: { pending: waiting.length, pendingLetters: letters(texts(waiting)), chosen, touched: sounds - chosen, written: waiting.length - sounds,
              corrected: corrected.length, correctedSounds: corrected.filter(({ reading, decided: right }) => !sameReading(reading, right.reading)).length },
    bytes: file.length, gzip: gzipSync(file, { level: 9 }).length,
  };
}

function report(results) {
  const row = (label, cell) => `| ${label} | ${results.map(cell).join(" | ")} |`;
  const kb = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;
  const table = [
    row("", ({ title }) => title), `|---|${"---|".repeat(results.length)}`,
    row("文", (r) => r.sentences), row("字", (r) => r.letters),
    row("**語の読みもルビも使わないとき**", () => ""),
    row("chibi-yomi の誤読の文", ({ plain }) => plain.misread), row("食い違いで見つけた文", ({ plain }) => plain.found), row("見逃した文", ({ plain }) => plain.missed.length),
    row("書き手が見る文", ({ plain }) => plain.pending), row("書き手が見る字", ({ plain }) => plain.pendingLetters),
    row("見る文のうち、誤読でなかった文", ({ plain }) => plain.pendingRight),
    row("**ルビと demo/yomifuda.words.tsv を使ったとき**", () => ""),
    row("書き手が見る文", ({ helped }) => helped.pending), row("書き手が見る字", ({ helped }) => helped.pendingLetters),
    row("候補のまま選んだ文", ({ helped }) => helped.chosen), row("音は候補と同じで、アクセントか区切りだけ直した文", ({ helped }) => helped.touched),
    row("音を直した文", ({ helped }) => helped.written),
    row("一致していたが、全文を見て直した文", ({ helped }) => helped.corrected), row("そのうち、音の違う文", ({ helped }) => helped.correctedSounds),
    row("**読みのファイル**", () => ""), row("そのまま", ({ bytes }) => kb(bytes)), row("gzip", ({ gzip }) => kb(gzip)),
  ].join("\n");
  const missed = results.map(({ title, plain }) => `## 見逃した文: ${title}（${plain.missed.length} 文）\n\n`
    + (plain.missed.map((m) => `- ${m.text}\n  - ${m.misread}\n  - 2 つの読みが一致: \`${m["chibi-yomi"]}\``).join("\n") || "ありません。")).join("\n\n");
  return `# 3 本の記事で見つけた誤読と、書き手の手間\n\n${table}\n\n誤読かどうかは、Claude が 1 文ずつ読んで判定した（eval/judged/）。人が聴いて確かめたものではない。判定の基準は次のとおり。\n\n`
    + `- 音の違いだけを見る。アクセントと、句の切り方の違いは誤読に数えない。\n`
    + `- どちらの読みも通る語（既存 の キソン と キゾン など）は、commit した読みと違っても誤読に数えない。理由は判定の also にある。\n`
    + `- 人・会社・催しなどの名前は、commit した読みを正しいとし、音が違えば誤読に数える。\n\n`
    + `書き手が決めた読みは、commit した読みのファイルのもの。イウ と ユウ、オウ と オー の違いは、同じ音とみなす。語の読みは、この 3 本の食い違いを見て決めたので、ほかの記事でも同じだけ減るとは言えない。\n\n${missed}\n`;
}

try {
  const { out } = parseArgs({ options: { out: { type: "string", default: here("results") } } }).values;
  const readers = await loadReaders(), results = [];
  for (const name of ARTICLES) results.push(await measure(name, readers));
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "articles.json"), `${JSON.stringify(results, null, 2)}\n`);
  await writeFile(join(out, "articles.md"), report(results));
  console.log(report(results));
} catch (error) {
  console.error(`測れませんでした: ${error.message}`);
  process.exitCode = 2;
}
