import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import catalog from "../node_modules/chibi-runtime/js/catalog.mjs";
import mecari from "../node_modules/chibi-runtime-mecari/files.mjs";

const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
const result = async (name) => JSON.parse(await readFile(new URL(`../eval/results/${name}.json`, import.meta.url), "utf8"));
// 空白と太字の印は見ない。表の桁をそろえても、文を言い換えても、数が同じなら通る。
const plain = (text) => text.replace(/\s|\*\*/g, "");
const lines = readme.split("\n"), isRow = (line) => line.startsWith("|");
const rows = new Set(lines.filter(isRow).map(plain));
const sections = lines.filter((line) => !isRow(line)).join("\n").split(/^#{2,3} /m).map(plain);
const row = (label, ...cells) => plain(`|${[label, ...cells].join("|")}|`);
const hasRows = (...wanted) => assert.deepEqual(wanted.filter((line) => !rows.has(line)), [], "README の表に無い行");
const has = (section, number) => new RegExp(`(?<![\\d.])${plain(number).replaceAll(".", "\\.").replaceAll("、", "文?、")}`).test(section);
/** 単位の付いた数が、表の外で、全部そろっている節が `places` 個ある。見出しの語は変わってよいので、節は名で選ばない。 */
function says(numbers, places = 1) {
  const missing = sections.map((section) => numbers.filter((number) => !has(section, number))).sort((a, b) => a.length - b.length);
  assert.deepEqual(missing[places - 1], [], `README の ${places} つの節にあるはずの数が無い`);
}
const percent = (part, whole) => `${(100 * part / whole).toFixed(1)}%`;
const sum = (values) => values.reduce((a, b) => a + b, 0);

test("README の、2 つの読み手の数字は、測定の結果と同じ", async () => {
  const [{ scores: jsut }, { scores: ita }] = await result("readers");
  const columns = [jsut.iu, jsut.apart, ita.iu], share = (part, whole) => `${part}（${percent(part, whole)}）`;
  hasRows(row("測った文", ...columns.map((c) => c.sentences)), row("chibi-yomi の誤読の文", ...columns.map((c) => c.wrong)),
          row("そのうち、見つけた文", ...columns.map((c) => share(c.found, c.wrong))), row("見逃した文", ...columns.map((c) => c.wrong - c.found)),
          row("書き手が見る文", ...columns.map((c) => share(c.pending, c.sentences))));
  says([percent(jsut.iu.found, jsut.iu.wrong)]);
  says([`${jsut.iu.pending} 文`, `${jsut.iu.onlyMecari} 文`]);
});

test("README の、記事 3 本の数字は、測定の結果と同じ", async () => {
  const articles = await result("articles"), { articles: loads } = await result("load");
  const each = (cell) => articles.map(cell), missed = sum(each(({ plain }) => plain.missed.length));
  hasRows(row("文", ...each((a) => a.sentences)), row("chibi-yomi の誤読の文", ...each(({ plain }) => plain.misread)),
          row("見つけた文", ...each(({ plain }) => plain.found)), row("見逃した文", ...each(({ plain }) => plain.missed.length)),
          row("書き手が見る文（字）", ...each(({ plain }) => `${plain.pending}（${plain.pendingLetters}）`)),
          row("書き手が見る文（字）", ...each(({ helped }) => `${helped.pending}（${helped.pendingLetters}）`)),
          row("そのうち、候補のまま選んだ文", ...each(({ helped }) => helped.chosen)),
          row("そのうち、アクセントか区切りだけ直した文", ...each(({ helped }) => helped.touched)), row("そのうち、音を直した文", ...each(({ helped }) => helped.written)),
          row("見る文に出ず、全文を読んで直した文", ...each(({ helped }) => helped.corrected)));
  const kb = (kinds) => `${(sum(Object.values(kinds).map(({ bytes }) => bytes)) / 1000).toFixed(1)} kB`;
  hasRows(row("開いただけのとき（ページを含む）", ...loads.map(({ first }) => kb(first.before))), row("初めて押したとき", ...loads.map(({ first }) => kb(first.pressed))),
          row("2 度目に開いて押したとき", ...loads.map(({ second }) => kb(second.pressed))));
  const texts = [sum(each(({ plain }) => plain.misread)), sum(each(({ plain }) => plain.found)), missed, articles[1].plain.pending, articles[1].helped.pending,
                 sum(each(({ helped }) => helped.chosen)), sum(each(({ helped }) => helped.touched + helped.written)), each(({ helped }) => helped.correctedSounds).join("、")];
  says([...texts.map((count) => `${count} 文`), kb({ voice: loads[0].first.pressed["声のモデル"] })]);
  // 見逃した文の数は、「できないこと」にもある。
  says([`${missed} 文`], 2);
});

test("README の、聞き取りの数字は、測定の結果と同じ", async () => {
  const { articles } = await result("listen"), of = (key) => sum(articles.map((a) => a[key]));
  says([`${articles[0].sentences} 文`, `${of("moras")} 拍`, `${of("wrong")} 拍`, percent(of("wrong"), of("moras"))]);
});

test("README の、モデルの大きさは、取りに行くファイルと同じ", () => {
  const size = (name, ...types) => sum(catalog.models.find((m) => m.name === name).files.filter(({ type }) => types.includes(type)).map((file) => file.size));
  const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
  // 声のモデルの大きさは、デモの節と、出典の節にある。
  says([mb(size("chibi-tts", "int4"))], 2);
  says([mb(size("chibi-yomi", "int4", "words") + mecari.model.size)]);
  says([mb(size("chibi-asr", "int8"))]);
});
