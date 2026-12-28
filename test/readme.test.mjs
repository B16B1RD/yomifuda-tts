import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import catalog from "../node_modules/chibi-runtime/js/catalog.mjs";
import mecari from "../node_modules/chibi-runtime-mecari/files.mjs";

const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
const result = async (name) => JSON.parse(await readFile(new URL(`../eval/results/${name}.json`, import.meta.url), "utf8"));
const says = (...lines) => { for (const line of lines) assert.ok(readme.includes(line), `README に無い: ${line}`); };
const row = (label, ...cells) => `| ${[label, ...cells].join(" | ")} |`;
const percent = (part, whole) => `${(100 * part / whole).toFixed(1)}%`;
const sum = (values) => values.reduce((a, b) => a + b, 0);

test("README の、2 つの読み手の数字は、測定の結果と同じ", async () => {
  const [{ scores: jsut }, { scores: ita }] = await result("readers");
  const columns = [jsut.iu, jsut.apart, ita.iu], share = (part, whole) => `${part}（${percent(part, whole)}）`;
  says(row("測った文", ...columns.map((c) => c.sentences)), row("chibi-yomi の誤読の文", ...columns.map((c) => c.wrong)),
       row("**そのうち、見つけた文**", ...columns.map((c) => `**${share(c.found, c.wrong)}**`)), row("見逃した文", ...columns.map((c) => c.wrong - c.found)),
       row("書き手が見る文", ...columns.map((c) => share(c.pending, c.sentences))),
       `測り直した ${percent(jsut.iu.found, jsut.iu.wrong)} のほう`, `食い違った ${jsut.iu.pending} 文のうち、${jsut.iu.onlyMecari} 文では Mecari だけが正しく`);
});

test("README の、記事 3 本の数字は、測定の結果と同じ", async () => {
  const articles = await result("articles"), { articles: loads } = await result("load");
  const each = (cell) => articles.map(cell), missed = sum(each(({ plain }) => plain.missed.length));
  says(row("文", ...each((a) => a.sentences)), row("chibi-yomi の誤読の文", ...each(({ plain }) => plain.misread)),
       row("見つけた文", ...each(({ plain }) => plain.found)), row("見逃した文", ...each(({ plain }) => plain.missed.length)),
       row("書き手が見る文（字）", ...each(({ plain }) => `${plain.pending}（${plain.pendingLetters}）`)),
       row("書き手が見る文（字）", ...each(({ helped }) => `${helped.pending}（${helped.pendingLetters}）`)),
       row("そのうち、候補のまま選んだ文", ...each(({ helped }) => helped.chosen)),
       row("そのうち、アクセントか区切りだけ直した文", ...each(({ helped }) => helped.touched)), row("そのうち、音を直した文", ...each(({ helped }) => helped.written)),
       `3 本で ${sum(each(({ helped }) => helped.chosen))} 文だけです。残りの ${sum(each(({ helped }) => helped.touched + helped.written))} 文は`,
       row("見る文に出ず、全文を読んで直した文", ...each(({ helped }) => helped.corrected)), `左から ${each(({ helped }) => helped.correctedSounds).join("、")} 文です`,
       `誤読のある ${sum(each(({ plain }) => plain.misread))} 文のうち ${sum(each(({ plain }) => plain.found))} 文を見つけ、${missed} 文を見逃しました`,
       `上の 3 本では ${missed} 文ありました`, `${articles[1].plain.pending} 文が ${articles[1].helped.pending} 文に減りました`);
  const kb = (kinds) => `${(sum(Object.values(kinds).map(({ bytes }) => bytes)) / 1000).toFixed(1)} kB`;
  says(row("開いただけのとき（ページを含む）", ...loads.map(({ first }) => kb(first.before))), row("初めて押したとき", ...loads.map(({ first }) => kb(first.pressed))),
       row("2 度目に開いて押したとき", ...loads.map(({ second }) => kb(second.pressed))), `声のモデル（${kb({ voice: loads[0].first.pressed["声のモデル"] })}）`);
});

test("README の、聞き取りの数字は、測定の結果と同じ", async () => {
  const { articles } = await result("listen"), of = (key) => sum(articles.map((a) => a[key]));
  says(`等間隔に ${articles[0].sentences} 文ずつ`, `全部で ${of("moras")} 拍`, `${of("wrong")} 拍（${percent(of("wrong"), of("moras"))}）`);
});

test("README の、モデルの大きさは、取りに行くファイルと同じ", () => {
  const size = (name, ...types) => sum(catalog.models.find((m) => m.name === name).files.filter(({ type }) => types.includes(type)).map((file) => file.size));
  const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
  says(`声のモデル（${mb(size("chibi-tts", "int4"))}）`, `2 つの読み手のモデル（合わせて ${mb(size("chibi-yomi", "int4", "words") + mecari.model.size)}）`,
       `音声認識のモデル（${mb(size("chibi-asr", "int8"))}）`);
});
