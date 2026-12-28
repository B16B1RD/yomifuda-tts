import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { layer1 } from "chibi-runtime/tts";
import { differences, sameReading, spokenForm } from "../src/reading.mjs";
import { read } from "../src/read.mjs";

const recorded = JSON.parse(await readFile(new URL("fixtures/layer1.json", import.meta.url), "utf8"));

test("long 無しに書き換えた読みは、chibi-yomi の記録と同じ音になる", () => {
  assert.equal(recorded.length, 30);
  for (const { text, tokens, long, symbols, pitch } of recorded) {
    assert.deepEqual(layer1(spokenForm(tokens, long), { sentence: text }), { symbols, pitch }, text);
  }
  assert.equal(spokenForm("キョ'ウワ/イイ/テ'ンキデスネ", recorded[1].long), "キョ'ーワ/イイ/テ'ンキデスネ");
});

test("句の初めの長音や ー の続きでも、書き換えで音が変わらない", () => {
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const kana = ["ア", "イ", "ウ", "オ", "コ", "ケ", "ショ", "ファ", "ン", "ッ", "ー"];
  let checked = 0;
  for (let i = 0; i < 20000; i++) {
    const phrases = Array.from({ length: 1 + next(3) }, () => {
      const moras = Array.from({ length: 1 + next(4) }, () => kana[next(kana.length)]);
      if (moras[0] === "ー") moras[0] = "ト";
      if (next(2)) moras[next(moras.length)] += "'";
      return moras;
    });
    const tokens = phrases.map((moras) => moras.join("")).join(next(2) ? "/" : "_");
    const long = phrases.flat().map(() => next(2) === 1);
    let want;
    try {
      want = layer1(tokens, { long });
    } catch {
      continue;                      // ッー のように、もとから話せない並び
    }
    assert.deepEqual(layer1(spokenForm(tokens, long)), want, `${tokens} ${long}`);
    checked += 1;
  }
  assert.ok(checked > 10000);
});

test("音が同じなら同じ読みとみなし、アクセント・区切り・長音の書き方は数えない", () => {
  assert.ok(sameReading("トウキョウニ/イク。", "トーキョーニ_イク'？"));
  assert.ok(sameReading("センセイ。", "センセー。"));
  assert.ok(sameReading("ソウイウ。", "ソーユー。"));
  assert.ok(!sameReading("ニンキ。", "ヒトケ。"));
  assert.ok(!sameReading("コーリ。", "コリ。"));
  assert.ok(!sameReading("オモウ。", "オモ。"));
  assert.ok(!sameReading("ア。", ""));
  assert.ok(sameReading("", ""));
  assert.ok(!sameReading(null, null));
});

test("2 つの読みの違う所だけを示す", () => {
  const marked = (a, b) => differences(a, b).map((parts) => parts.map(({ text, differs }) => (differs ? `[${text}]` : text)).join(""));
  assert.deepEqual(marked("ニンキノ/ナイ/ミチ。", "ヒトケ'ノ/ナ'イ/ミチ。"), ["[ニンキ]ノ/ナイ/ミチ。", "[ヒトケ']ノ/ナ'イ/ミチ。"]);
  assert.deepEqual(marked("トウキョウト。", "トーキョーフ。"), ["トウキョウ[ト]。", "トーキョー[フ]。"]);
  assert.deepEqual(marked("イッタ。", "イッタ'？"), ["イッタ。", "イッタ'？"]);
  // 後ろの イ と前の イ をそろえても、そろう数は同じ。色が 1 か所にまとまる方を選び、2 つの読みの同じ所に付ける。
  assert.deepEqual(marked("ヒトケノナ'イ/ミチオ/アル'イテ_シジョーエ/イキマ'シタ。", "ニンキノ/ナ'イ/ミチヲ/アル'イテ_イ'チバエ/イキマ'シタ。"),
                   ["[ヒトケ]ノナ'イ/ミチオ/アル'イテ_[シジョー]エ/イキマ'シタ。", "[ニンキ]ノ/ナ'イ/ミチヲ/アル'イテ_[イ'チバ]エ/イキマ'シタ。"]);
  assert.deepEqual(marked("バイイ。", "バヨイ。"), ["バ[イ]イ。", "バ[ヨ]イ。"]);
});

const readers = (yomi, mecari = () => "") => ({ yomi: { read: (text) => JSON.stringify(yomi(text)) }, mecari: { reading: mecari } });

test("読み手には NFKC で、日本語の間の空白を除いて渡し、文末の印を付ける", () => {
  const seen = [];
  const give = readers((text) => { seen.push(text); return { tokens: "アメ", long: [false, false] }; }, (text) => { seen.push(text); return "あめ"; });
  assert.deepEqual(read(give, "東京に 行く Web 版の話 です？」"), { "chibi-yomi": "アメ？", mecari: "アメ？" });
  assert.deepEqual(seen, Array(2).fill("東京に行く Web 版の話です?」"));
  assert.equal(read(give, "ＡＢＣ！").mecari, "アメ！");
  assert.equal(read(give, "見出し").mecari, "アメ。");
});

test("長すぎる文は短く分けて読み、休みでつなぐ", () => {
  const seen = [];
  const limited = (most) => readers((text) => {
    if (text.length > most) return { tokens: "", long: [], error: "long", too_long: true };
    seen.push(text);
    return { tokens: "ア".repeat(text.length), long: Array(text.length).fill(false) };
  });
  assert.equal(read(limited(3), "あい、うえおか。")["chibi-yomi"], "アアア_アアア_アア。");
  assert.deepEqual(seen, ["あい、", "うえお", "か。"]);
  assert.equal(read(limited(0), "あい")["chibi-yomi"], null);
});

test("片方が読めない文や話せない読みは null、読むものが無い文は空になる", () => {
  const nothing = () => ({ tokens: "", long: [] });
  assert.deepEqual(read(readers(nothing), "※"), { "chibi-yomi": "", mecari: "" });
  assert.equal(read(readers(nothing, () => { throw new Error("読めない"); }), "※").mecari, null);
  assert.equal(read(readers(nothing, () => "っー"), "※").mecari, null);
});
