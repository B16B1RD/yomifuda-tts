import assert from "node:assert/strict";
import test from "node:test";
import { says, withBars, withYu } from "../src/reading.mjs";
import { findWords, replaceWords, rubyWords, wordError } from "../src/words.mjs";

const replaced = (text, ...words) => replaceWords(text, words);

// chibi-runtime の crates/yomi/src/words.rs のテストから。
test("語は、chibi-yomi と同じ所に見つける", () => {
  const english = [["word", "ワード"], ["rich", "リッチ"], ["push", "プ'ッシュ"]];
  assert.equal(replaced("Wordとkeyword、word2、WORD", ...english), "ワードとkeyword、ワード2、ワード");
  assert.equal(replaced("Zürichのrich", ...english), "Zürichのリッチ");
  assert.equal(replaced("pushé push\u0301 push", ...english), "pushé push\u0301 プッシュ");
  const phrases = [["thank", "サンク"], ["thank you", "サンキュー"], ["thank you for coming", "サンキューフォーカミング"]];
  assert.equal(replaced("THANK YOU FOR COMING! Thank you forと、Thank, you", ...phrases), "サンキューフォーカミング! サンキュー forと、サンク, you");
  const written = [["GPT", "ジーピーティー"], ["iPhone15", "アイフォンジューゴ"], ["3月", "サンガツ"]];
  assert.equal(findWords("GPTとiPhone15は3月", written).length, 3);
  assert.deepEqual(findWords("gpt、GPTs、GPT4、iPhone150、13月、éGPT", written), []);
  assert.equal(replaced("東京都と京都の市場でpush通知", ["京都", "キョ'ウト"], ["市場", "イ'チバ"], ["push", "オス"], ["push通知", "プッシュツ'ーチ"]),
               "東キョウトとキョウトのイチバでプッシュツーチ");
  assert.equal(replaced("東京都と京都", ["京都", "キョ'ウト"], ["東京都", "トーキョ'ート"]), "トーキョートとキョウト");
  assert.equal(replaced("市場", ["市場", "シジョウ"], ["市場", "イ'チバ"]), "イチバ");
});

test("使えない語と読みは、理由を言う", () => {
  for (const [word, reading] of [["深津", "フカ'ツ"], ["桜", "'サクラ"], ["桜", "サクラ'"], ["Fluent Bit", "フルーエントビ'ット"]]) assert.equal(wordError(word, reading), undefined);
  for (const [word, reading, message] of [["", "ア", /語が空/], [" 心", "シン", /前後に空白/], ["深津", "ふかつ", /カタカナ/], ["深津", "フ'カ'ツ", /1 つまで/], ["深津", "", /使えません/],
                                          ["今日", "キ'ョウ", /「キョ」の間/], ["今日", "ョウ", /小さいカナ/], ["今日", "ーウ", /伸ばす音/]]) {
    assert.match(wordError(word, reading) ?? "", message);
  }
});

test("ルビは、長音を ー にして使い、カナでないものと、1 文の中で割れるものは使わない", () => {
  const given = (...rubies) => rubyWords({ rubies: rubies.map(([base, reading]) => ({ base, reading })) });
  assert.deepEqual(given(["山谷風", "さんこくふう"], ["季節風", "モンスーン"], ["経緯", "けいい"], ["追う", "おう"]),
                   [["山谷風", "サンコクフウ"], ["季節風", "モンスーン"], ["経緯", "ケーイ"], ["追う", "オウ"]]);
  assert.deepEqual(given(["方々", "ほうぼう"]), [["方々", "ホーボー"]]);
  assert.deepEqual(given(["東京", "Tokyo"], ["脚注", "1"], ["心", ""], ["心", "・・"]), []);
  assert.deepEqual(given(["心", "しん"], ["心", "こころ"]), []);
  assert.equal(withBars("トウキョウ"), "トーキョー");
});

test("語の読みが、いまの読みに出た順に入っているかを見る", () => {
  assert.ok(says("イ'クツモノ/ウ'ズニ。", ["ウ'ズ"]));                  // ノ の後の ウ を長音とみなさない
  assert.ok(says("トーキョーニ/イク。", ["トウキョ'ウ"]));
  assert.ok(!says("ココロ'ニ/ナ'ル。", ["シ'ン"]));
  assert.ok(!says("シ'ント/ココロ。", ["シ'ン", "シ'ン"]));
  assert.ok(says("ア。", []));
});

test("イウ を、Mecari が ユー と読んだ所だけ ユー にし、印の位置は変えない", () => {
  assert.equal(withYu("ジツ'ヲ/イウ'ト_イウ'。", "ジツ'オ/ユート'_イウ'。"), "ジツ'ヲ/ユー'ト_イウ'。");
  assert.equal(withYu("カ'イ/ウ'ル？", "カ'ユール？"), "カ'ユ/ウ'ル？");
  assert.equal(withYu("アメ。", "ア'メ。"), "アメ。");
});
