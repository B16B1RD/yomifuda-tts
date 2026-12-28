import assert from "node:assert/strict";
import test from "node:test";
import { morasOfReading } from "../src/reading.mjs";
import { distance, itaRows, jsutRows, morasOfSymbols, RULES, score, shortDiff } from "../eval/score.mjs";

const answers = (...pairs) => pairs.map(([yomi, mecari]) => ({ "chibi-yomi": yomi, mecari }));

test("jsut-label の記号は、高低と区切りを除き、無声の母音を戻してモーラにする", () => {
  assert.deepEqual(morasOfSymbols("^-t-o-[-o-ky-o-o-#-g-a-]-cl-k-I-_-N-?-$"),
                   [["t", "o"], ["o"], ["ky", "o"], ["o"], ["g", "a"], ["cl"], ["k", "i"], ["N"]]);
  assert.throws(() => morasOfSymbols("^-k-$"), /母音/);
});

test("JSUT は、番号の文を選び、文と正解を結び付ける", () => {
  const kana = "BASIC5000_0001:\n  text_level0: 一。\n  kana_level0: いち\nBASIC5000_0002:\n  text_level0: 二: に。\n";
  const phoneme = "BASIC5000_0001: ^-i-ch-i-$\nBASIC5000_0002: ^-n-i-$\n";
  assert.deepEqual(jsutRows(kana, phoneme, ["BASIC5000_0002"]), [{ id: "BASIC5000_0002", text: "二: に。", moras: [["n", "i"]] }]);
  assert.throws(() => jsutRows(kana, phoneme, ["BASIC5000_0003"]), /0003/);
});

test("ITA は、ルビを除いた文と、発音のカナを取り出す", () => {
  const [row] = itaRows("E_001:女(おんな)の子(こ)、ンー。,オンナノコ、ンー。\n\n");
  assert.equal(row.text, "女の子、ンー。");
  assert.deepEqual(row.moras.slice(-2), [["N"], ["N"]]);
  assert.equal(row.moras.length, 7);
});

test("誤読・見つけた誤読・見逃し・書き手が見る文を数える", () => {
  const rows = itaRows(["a:一,トーキョー。", "b:二,ヒトケ。", "c:三,イチバ。", "d:四,アメ。", "e:五,ユー。"].join("\n"));
  const result = score(rows, answers(["トウキョウ。", "トーキョー。"], ["ニンキ。", "ヒトケ。"], ["シジョー。", "シジョウ。"], ["アメ。", null], ["イウ。", "ユー。"]), RULES.iu);
  const { missed, ...counts } = result;
  assert.deepEqual(counts, { sentences: 5, wrong: 2, found: 1, pending: 2, onlyMecari: 1, onlyYomi: 1, neither: 0, mecariWrong: 2 });
  assert.deepEqual(missed, [{ id: "c", difference: "シジョオ→イチバ" }]);
});

test("厳しい比べ方では、長音の書き方の違いも誤読と食い違いに数える", () => {
  const rows = itaRows("a:一,トーキョー。");
  const pair = answers(["トウキョウ。", "トーキョー。"]);
  assert.equal(score(rows, pair, RULES.iu).wrong, 0);
  assert.deepEqual((({ wrong, found, pending }) => ({ wrong, found, pending }))(score(rows, pair, RULES.strict)), { wrong: 1, found: 1, pending: 1 });
});

test("イウ と ユウ は、正解とも 2 つの読みどうしでも、同じ比べ方で比べる", () => {
  const rows = itaRows(["a:一,ユー。", "b:二,ユー。", "c:三,ヒトケ。"].join("\n"));
  const given = answers(["イウ。", "ユー。"], ["イウ。", "イウ。"], ["ニンキ。", "シジョー。"]);
  const counts = (rule) => { const { wrong, found, pending, onlyMecari, neither } = score(rows, given, rule); return { wrong, found, pending, onlyMecari, neither }; };
  assert.deepEqual(counts(RULES.iu), { wrong: 1, found: 1, pending: 1, onlyMecari: 0, neither: 1 });
  assert.deepEqual(counts(RULES.apart), { wrong: 3, found: 2, pending: 2, onlyMecari: 1, neither: 1 });
});

test("見逃しの差は、違う所だけを示す", () => {
  const diff = (a, b, rule = RULES.iu) => shortDiff(morasOfReading(a), morasOfReading(b), rule);
  assert.equal(diff("ニンキノ/ナ'イ/ミチ。", "ヒトケノナイミチ。"), "ニンキ→ヒトケ");
  assert.equal(diff("バチカンノ/トーキョー。", "バティカンノトウキョウ。"), "チ→ティ");
  assert.equal(diff("イテ。", "イッテ。"), "イ→イッ");
  assert.equal(diff("ジャーデス。", "マーズデスネ。"), "ジャ→マ、ア→アズ、ス→スネ");
});

test("違うモーラは、抜けた・増えた・替わったものを数える", () => {
  const count = (a, b) => distance(morasOfReading(a), morasOfReading(b));
  assert.equal(count("キョ'ーワ/ハレ'。", "キョーワハレ"), 0);
  assert.equal(count("ニンキ。", "ヒトケ。"), 3);
  assert.equal(count("ポッド。", "ポド。"), 1);
  assert.equal(count("ポド。", "ポット。"), 2);
  assert.equal(count("ア。", ""), 1);
});
