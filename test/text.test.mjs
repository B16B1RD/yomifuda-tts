import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseHTML } from "linkedom";
import { collect } from "../web/text.mjs";

// frontend.js は chibi-runtime の exports に無いので、ファイルを直接読む。
const { sentences } = await import(new URL("frontend.js", import.meta.resolve("chibi-runtime/tts")));
const root = (body) => parseHTML(`<!doctype html><html><body><main id="m">${body}</main></body></html>`).document.getElementById("m");
const texts = (body) => collect(root(body)).map(({ text }) => text);

const LINES = [
  "今日は晴れ。明日は雨！？本当に？", "「行こう。すぐに。」と言った。そして、出た。", "「行こう！」", "円周率は３．１４です．次の文．", "値は1.5です。", "えっと…。そう…",
  "（注。ここは中。）外です。", "閉じ括弧だけ」の文。次。", "「開いたまま。続く。", "……はじめに記号。", "終わり。※。次。", "。！？", "　全角 の　空白。 次の文。 ", "絵文字😀です。𠮷野家。",
  "A.B.C。Hello! World? (OK!) done", "『二重「かぎ。」です。』次。", "", " ", "一つ。 ）二つ。",
];

test("文の切り方は、chibi-runtime の sentences と同じ", async () => {
  const recorded = JSON.parse(await readFile(new URL("fixtures/layer1.json", import.meta.url), "utf8"));
  const lines = [...LINES, recorded.map(({ text }) => text).join("")];
  for (const line of lines) assert.deepEqual(texts(`<p>${line}</p>`), sentences(line), line);
  // 記号と文字のでたらめな並び。種を固定した線形合同法で作る。
  let seed = 1;
  const pick = (items) => items[(seed = (seed * 48271) % 2147483647) % items.length];
  const chars = [..."あ漢A1１ 　。．！？!?…「」（）\"’、※"];
  for (let i = 0; i < 5000; i++) {
    const line = Array.from({ length: 1 + (i % 14) }, () => pick(chars)).join("");
    assert.deepEqual(texts(`<p>${line}</p>`), sentences(line), JSON.stringify(line));
  }
});

test("文の位置は、行内の要素をまたいで元の文字を指す", () => {
  const found = collect(root("<p>前の文。<a href='#'>東<b>京</b></a>都に\n   行く。</p>"));
  assert.deepEqual(found.map(({ text }) => text), ["前の文。", "東京都に 行く。"]);
  assert.deepEqual(found[1].pieces.map(({ node, start, end }) => node.data.slice(start, end)), ["東", "京", "都に\n   行く。"]);
  assert.deepEqual(found[0].pieces.map(({ start, end }) => [start, end]), [[0, 4]]);
});

test("位置は、サロゲートペアの後でもずれない", () => {
  const [, second] = collect(root("<p>𠮷野家。次の文。</p>"));
  const [{ node, start, end }] = second.pieces;
  assert.equal(node.data.slice(start, end), "次の文。");
});

test("段落・見出し・項目・br で文が切れる", () => {
  assert.deepEqual(texts("<h2>見出し</h2><p>一行目<br>二行目</p><ul><li>項目<li>次</ul>地の文<div>箱</div>続き"),
                   ["見出し", "一行目", "二行目", "項目", "次", "地の文", "箱", "続き"]);
});

test("読まない要素は飛ばし、ルビや数式では文を切らない", () => {
  assert.deepEqual(texts("<p><ruby>東<rp>（</rp><rt>ひがし</rt><rp>）</rp></ruby>へ<math><mi>x</mi></math>行<script>var a;</script>く。</p>"), ["東へ行く。"]);
  assert.deepEqual(texts("前<pre>code</pre>後"), ["前", "後"]);
  assert.deepEqual(texts(`<p hidden>隠</p><p>あ<span aria-hidden="true">飾り</span>い</p><p data-yomifuda-skip>飛ばす</p><p aria-hidden="false">読む</p>`), ["あい", "読む"]);
  for (const name of ["style", "noscript", "template", "svg", "textarea", "select", "button", "audio", "video", "iframe", "canvas", "object", "yomifuda-player"]) {
    assert.deepEqual(texts(`<p>本文</p><${name}>要らない</${name}>`), ["本文"], name);
  }
});
