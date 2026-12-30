import assert from "node:assert/strict";
import test from "node:test";
import { layer1 } from "chibi-runtime/tts";
import { choose, chosen, chunks, moveFall, nextBreak, phrases } from "../src/edit.mjs";
import { layerOf } from "../web/readings.mjs";

const MECARI = "ヒトケノナ'イ/ミチオ/アル'イテ_シジョーエ/イキマ'シタ。", YOMI = "ニンキノ/ナ'イ/ミチヲ/アル'イテ_イ'チバエ/イキマ'シタ。";

test("2 つの候補を、句の境のそろう所で分け、話すと違う部分と、音の違う所を示す", () => {
  const shown = (a, b) => chunks(a, b).map(({ marked, differs }) => {
    const [left, right] = marked.map((parts) => parts.map(({ text, differs: other }) => (other ? `[${text}]` : text)).join(""));
    return differs ? `${left}|${right}` : left;
  });
  // 後ろの イ と前の イ をそろえても、そろう数は同じ。色が 1 か所にまとまる方を選ぶ。
  assert.deepEqual(shown(MECARI, YOMI), ["[ヒトケ]ノナ'イ/|[ニンキ]ノ/ナ'イ/", "ミチオ/", "アル'イテ_", "[シジョー]エ/|[イ'チバ]エ/", "イキマ'シタ"]);
  assert.deepEqual(shown("トウキョウト。", "トーキョーフ。"), ["トウキョウ[ト]|トーキョー[フ]"]);
  // 音が同じでも、下がる所か区切りが違えば、選べる。
  assert.deepEqual(shown("ハ'シオ/モ'ツ。", "ハシオ/モ'ツ。"), ["ハ'シオ/|ハシオ/", "モ'ツ"]);
  assert.deepEqual(shown("ハ'シオ/モ'ツ。", "ハ'シオ_モ'ツ。"), ["ハ'シオ/|ハ'シオ_", "モ'ツ"]);
  // 片方だけにある句は、隣の句と合わせる。空の部分は作らない。
  assert.deepEqual(shown("ア'メ/フ'ル。", "ア'メ/ヨ'ク/フ'ル。"), ["ア'メ/", "フ'ル|[ヨ'ク/]フ'ル"]);
  assert.deepEqual(shown("ア'メ。", "ア'メ/ヨ'ク。"), ["ア'メ|ア'メ/[ヨ'ク]"]);
});

test("違う部分だけを選べ、ほかの所の手直しは残る。場所が分からなくなった部分は選べない", () => {
  const mixed = choose(MECARI, MECARI, YOMI, 3, 1);
  assert.equal(mixed, "ヒトケノナ'イ/ミチオ/アル'イテ_イ'チバエ/イキマ'シタ。");
  assert.deepEqual(chosen(mixed, MECARI, YOMI), [[true, false], [true, true], [true, true], [false, true], [true, true]]);
  const edited = "ヒトケ'ノ/ナイ/ミ'チオ/アル'イテ_イ'チバエ/イキマ'シタ？";
  assert.deepEqual(chosen(edited, MECARI, YOMI)[0], [false, false]);
  assert.equal(choose(edited, MECARI, YOMI, 3, 0), "ヒトケ'ノ/ナイ/ミ'チオ/アル'イテ_シジョーエ/イキマ'シタ？");
  assert.equal(choose(edited, MECARI, YOMI, 0, 1), "ニンキノ/ナ'イ/ミ'チオ/アル'イテ_イ'チバエ/イキマ'シタ？");
  const joined = chosen("ヒトケノナ'イミチオ/アル'イテ_シジョーエ/イキマ'シタ。", MECARI, YOMI);
  assert.deepEqual(joined.map((one) => one === null), [true, true, false, false, false]);
  assert.deepEqual(chosen("", MECARI, YOMI), Array(5).fill(null));
});

// 乱数の種を決めて、毎回同じ読みで確かめる。
const random = (seed) => (n) => (seed = (seed * 48271) % 2147483647) % n;
const KANA = ["ア", "イ", "ウ", "カ", "ショ", "ン", "ッ", "トー", "テ", "ノ"];
const phraseOf = (next) => {
  const moras = Array.from({ length: 1 + next(4) }, () => KANA[next(KANA.length)]);
  if (next(2)) moras[next(moras.length)] += "'";
  return moras.join("");
};
const joined = (next, some) => some.map((phrase, i) => phrase + (i + 1 < some.length ? "/_"[next(2)] : "。")).join("");

test("どの順に部分を選んでも、選んだ部分がその候補になり、ほかの部分は 1 字も変わらない", () => {
  const next = random(11);
  let picks = 0, lost = 0;
  for (let i = 0; i < 400; i++) {
    const some = Array.from({ length: 1 + next(6) }, () => phraseOf(next));
    const a = joined(next, some), b = joined(next, some.flatMap((phrase) => [[phrase], [phraseOf(next)], [phrase, phraseOf(next)]][next(3)]));
    const parts = chunks(a, b), end = a.at(-1), now = parts.map(() => 0);
    for (const side of [0, 1]) assert.equal(parts.map(({ texts }) => texts[side]).join("") + end, side ? b : a);
    let reading = a;
    for (let step = 0; step < 8; step++) {
      const k = next(parts.length), side = next(2);
      if (chosen(reading, a, b)[k] === null) { lost += 1; continue; }
      now[k] = side;
      reading = choose(reading, a, b, k, side);
      assert.equal(reading, parts.map(({ texts }, at) => texts[now[at]]).join("") + end, `${a} ${b}`);
      picks += 1;
    }
  }
  assert.ok(picks > 3000 && lost < picks / 50, `${picks} ${lost}`);
});

test("押したカナの後で下がり、もう一度押すと平らになる。区切りは、句の境、休み、無しの順に変わる", () => {
  assert.equal(moveFall("ハシオ/ワタル。", 1), "ハシ'オ/ワタル。");
  assert.equal(moveFall("ハ'シオ/ワ'タル？", 1), "ハシ'オ/ワ'タル？");
  assert.equal(moveFall("ハシ'オ/ワ'タル。", 1), "ハシオ/ワ'タル。");
  assert.equal(moveFall("キョ'ーワ。", 0), "キョーワ。");
  assert.equal(nextBreak("ハシ'オワ'タル。", 2), "ハシ'オ/ワタル。");
  assert.equal(nextBreak("ハシ'オ/ワ'タル。", 2), "ハシ'オ_ワ'タル。");
  assert.equal(nextBreak("ハシ'オ_ワ'タル。", 2), "ハシ'オワタル。");
  assert.equal(nextBreak("ハシオ_ワ'タル。", 2), "ハシオワ'タル。");
});

test("カナの並びの高い所と下がる所は、声に渡す高さと同じになる", () => {
  const next = random(5);
  for (let i = 0; i < 2000; i++) {
    const reading = joined(next, Array.from({ length: 1 + next(3) }, () => phraseOf(next)));
    let given;
    try {
      given = layerOf(reading, layer1);
    } catch {
      continue;                      // ッ だけの句のように、もとから話せない並び
    }
    // 音素ごとの高さを、モーラごとにする。区切りと文の初めと終わりは 0。
    const { symbols, pitch } = given, values = [];
    symbols.forEach((symbol, at) => { if (/^([aiueoN]|cl)$/.test(symbol) && pitch[at]) values.push(pitch[at]); });
    const all = phrases(reading).flat();
    assert.equal(values.length, all.length, reading);
    all.forEach(({ fall, high, after }, at) => {
      const last = after || at === all.length - 1;
      // 1 は低い、2 は高い、3 は高くて後で下がる。
      assert.equal(values[at], fall ? 3 : high ? 2 : 1, `${reading} ${at} ${last}`);
    });
  }
});
