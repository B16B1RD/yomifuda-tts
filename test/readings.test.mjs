import assert from "node:assert/strict";
import test from "node:test";
import { layer1 } from "chibi-runtime/tts";
import { layerOf, match, parse, readingError, serialize, tidy } from "../web/readings.mjs";

const row = (text, reading, by = "agreed") => ({ text, reading, by });
const pending = (text, a, b) => ({ text, by: "pending", candidates: { "chibi-yomi": a, mecari: b } });
const doc = (...texts) => texts.map((text) => ({ text }));

test("ファイルは 1 文 1 行で、書いて読むと元に戻る", () => {
  const entries = [{ ...row("今日。", "キョ'ー。"), words: [["今日", "キョ'ー"]] }, pending("人気。", "ニンキ。", null), row("※１", "", "writer"),
                   { ...pending("市場。", "イ'チバ。", "イチバ。"), previous: [{ text: "市場へ。", reading: "シジョーエ。" }] }];
  const json = serialize(entries);
  assert.deepEqual(parse(json), entries);
  assert.equal(json.split("\n").filter((line) => line.startsWith("    {")).length, 4);
});

test("形の違うファイルは、どこが違うかを言って断る", () => {
  const file = (sentences) => JSON.stringify({ format: "yomifuda-readings 1", sentences });
  assert.throws(() => parse("{"), /JSON/);
  assert.throws(() => parse(`{"format":"yomifuda-readings 2","sentences":[]}`), /format/);
  assert.throws(() => parse(file([row("あ", "ア。"), { text: "い", by: "agreed" }])), /2 行目/);
  assert.throws(() => parse(file([{ text: "い", by: "pending" }])), /1 行目/);
  assert.throws(() => parse(file([row("あ", "ア。", "someone")])), /1 行目/);
  assert.throws(() => parse(file([{ ...pending("あ", "ア。", "ア。"), previous: [{ text: "い" }] }])), /1 行目/);
});

test("同じ文が違う読みで 2 度出るときは、出た順に対応させる", () => {
  const first = row("人気。", "ニンキ。", "writer"), second = row("人気。", "ヒトケ。", "writer"), other = row("次。", "ツギ'。");
  assert.deepEqual(match(doc("人気。", "次。", "人気。"), [first, other, second]), [first, other, second]);
});

test("同じ文の数が変わり、読みも分かれていたら、取り違えずに対応なしにする", () => {
  const first = row("人気。", "ニンキ。", "writer"), second = row("人気。", "ヒトケ。", "writer");
  assert.deepEqual(match(doc("人気。", "次。"), [first, second, row("次。", "ツギ'。")]), [null, row("次。", "ツギ'。")]);
  assert.deepEqual(match(doc("人気。", "人気。", "人気。"), [first, second]), [null, null, null]);
  // 読みが同じなら、数が変わっても取り違えようがない。
  assert.deepEqual(match(doc("人気。", "人気。"), [first]), [first, first]);
  // 書き手が決めた行を優先する。
  assert.deepEqual(match(doc("人気。"), [row("人気。", "ニンキ。"), first]), [first]);
  // 前に決めた読みが違えば、確認待ちの行どうしも取り違えうる。
  const kept = (reading) => ({ ...pending("人気。", "ア。", "ア。"), previous: [{ text: "人気。", reading }] });
  assert.deepEqual(match(doc("人気。"), [kept("ニンキ。"), kept("ヒトケ。")]), [null]);
});

test("使えない読みは、理由を言う", () => {
  const error = (reading) => readingError(reading, layer1);
  for (const reading of ["", "キョ'ーワ/イ'ー_テ'ンキデス。", "ホント？", "ヤッタ'！", "ヴァイオリン。"]) assert.equal(error(reading), undefined, reading);
  assert.match(error("キョ'ー"), /文末の印/);
  assert.match(error("今日。"), /「今」/);
  assert.match(error("ア？イ。"), /「？」/);
  assert.match(error("イチヵ。"), /「ヵ」/);
  assert.match(error("アメ/ー。"), /伸ばす音/);
  assert.match(error("'/_。"), /読むカナがありません/);
});

test("手で書いた読みは、全角の記号とひらがなをそろえる", () => {
  assert.equal(tidy("きょ’ーわ／い'ー＿ て'んき?"), "キョ'ーワ/イ'ー_テ'ンキ？");
});

test("文末の印は、chibi-tts の文末の音になる", () => {
  const last = (reading) => layerOf(reading, layer1).symbols.at(-2);
  assert.deepEqual(["ア。", "ア？", "ア！", "ア?", "ア"].map(last), ["_", "?", "!", "?", "a"]);
});
