import assert from "node:assert/strict";
import test from "node:test";
import { layer1, limitPeak, Speaker } from "chibi-runtime/tts";
import { layerOf } from "../web/readings.mjs";
import { readerOf, say, split } from "../web/say.mjs";
import { fakeSynthesizer, spokenSymbols } from "./fake.mjs";

const speakerOf = (maxTokens) => new Speaker(fakeSynthesizer(maxTokens), readerOf(layer1));
const spoken = (reading, maxTokens) => spokenSymbols(say(speakerOf(maxTokens), { layer1, limitPeak }, reading, { voice: "shitora", speed: 1 }));

test("確かめた読みが、読みのモデル無しに、書いたとおりの音になる", () => {
  for (const reading of ["キョ'ーワ/イ'ー_テ'ンキデス。", "ホント？", "ヤッタ'！"]) {
    assert.deepEqual(spoken(reading), layerOf(reading, layer1).symbols, reading);
  }
  assert.deepEqual(spoken(""), []);
});

test("長い読みは休みで、次に句の境で分け、音を欠かさない", () => {
  const reading = "アサ'ノ/ミチオ/アル'イテ/エキエ_ト'リガ/ナイテ_ソ'ラガ/ア'オイ/ヒノ/コト'？";
  const sounds = (symbols) => symbols.filter((symbol) => /^[a-zN]/.test(symbol)).join(" ");
  const whole = layerOf(reading, layer1).symbols;
  for (const maxTokens of [30, 40, 60]) {
    const symbols = spoken(reading, maxTokens);
    assert.ok(symbols.filter((symbol) => symbol === "<bos>").length > 1);
    assert.equal(sounds(symbols), sounds(whole));
    // 休みと問いの印も、分ける前と同じだけ残る。
    assert.equal(symbols.filter((symbol) => symbol === "_").length, 2);
    assert.deepEqual(symbols.slice(-2), ["?", "<eos>"]);
  }
});

test("分けた塊は句の途中で切れず、上限に収まるだけまとめる", () => {
  const fits = (part) => [...part].length <= 8;
  assert.deepEqual(split("アイ_ウエ/オ_カキ/クケ/コサ_シ。", fits), ["アイ_ウエ/オ。", "カキ/クケ", "コサ。", "シ。"]);
  assert.deepEqual(split("アイ。", fits), ["アイ。"]);
  assert.throws(() => split("アイウエオカキクケコ。", fits), /長すぎて/);
});

test("声と速さと高さは、分けた塊のどれにも届き、高さを省くと元のまま", () => {
  const speaker = speakerOf(30), options = [], { synthesize } = speaker;
  speaker.synthesize = function (utterance, given) { options.push(given); return synthesize.call(this, utterance, given); };
  const made = [], { synthesizer } = speaker;
  speaker.synthesizer = { ...synthesizer, synthesize(...given) { made.push(given.slice(2, 7)); return synthesizer.synthesize(...given); } };
  const long = "アサ'ノ/ミチオ/アル'イテ/エキエ_ト'リガ/ナイテ。";
  say(speaker, { layer1, limitPeak }, long, { voice: "shitora", speed: 1.2 });
  assert.ok(options.length > 1);
  for (const given of options) assert.deepEqual(given, { voice: "shitora", speed: 1.2 });
  // 合成器には、声の番号、速さ、高さのずれ（自然対数）、抑揚の幅、休みの順に届く。
  const plain = made.splice(0);
  assert.equal(plain.length, options.length);
  for (const given of plain) assert.deepEqual(given, [2, 1.2, 0, 1, 0]);
  say(speaker, { layer1, limitPeak }, long, { voice: "shitora", speed: 1.2, pitch: 0.8 });
  assert.equal(made.length, plain.length);
  for (const given of made) assert.deepEqual(given, [2, 1.2, Math.log(0.8), 1, 0]);
});

test("音が割れる文は、文ごとに小さくする", () => {
  const speaker = speakerOf();
  speaker.synthesizer.synthesize = () => Float32Array.of(0.5, -2);
  const audio = say(speaker, { layer1, limitPeak }, "ア。", { voice: "shitora", speed: 1 });
  assert.ok(Math.max(...audio.map(Math.abs)) < 1);
});
