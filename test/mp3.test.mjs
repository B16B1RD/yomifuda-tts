import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseHTML } from "linkedom";
import { createMp3Encoder } from "wasm-media-encoders";
import { layer1, Speaker } from "chibi-runtime/tts";
import { Failure } from "../src/failure.mjs";
import { mp3 } from "../src/mp3.mjs";
import { publish } from "../src/publish.mjs";
import { layerOf } from "../web/readings.mjs";
import { readerOf } from "../web/say.mjs";
import { fakeSynthesizer, html, site, spokenSymbols } from "./fake.mjs";

const ARTICLE = "<p>今日は晴れ。人気のない道。</p><p>終わり。</p>";
const DECIDED = [{ text: "今日は晴れ。", reading: "キョ'ーワ/ハレ'。", by: "agreed" }, { text: "人気のない道。", reading: "ヒトケ'ノ/ナ'イ/ミチ。", by: "writer" },
                 { text: "終わり。", reading: "オワリ。", by: "agreed" }];
const RATE = 24000;

/** 記号の並びごとに違う高さの音を出す声。合成に渡ったものを `made` に残す。{ load, made, loads() } */
function fakeVoice() {
  const made = [];
  let loads = 0;
  const synthesize = (ids, _, voice, speed, pitch) => {
    const hertz = 200 + ids.reduce((sum, id) => sum + id, 0);
    const audio = Float32Array.from({ length: ids.length * RATE / 10 }, (_, i) => Math.sin(2 * Math.PI * hertz * i / RATE) / 2);
    made.push({ symbols: spokenSymbols(Float32Array.from(ids, (id) => id / 100)), voice, speed, pitch, audio });
    return audio;
  };
  return { made, loads: () => loads, load: async () => { loads += 1; return new Speaker({ ...fakeSynthesizer(), synthesize }, readerOf(layer1)); } };
}

/** 記事を書き出す。{ code, output, warned, out, made, loads } */
async function run({ dir, page }, { file = "article.mp3", player } = {}) {
  if (player !== undefined) await writeFile(page, html(ARTICLE).replace(' voice="shitora"', player));
  const { load, made, loads } = fakeVoice(), lines = [], warned = [], out = join(dir, file);
  const code = await mp3(page, out, { load, print: (line) => lines.push(line), warn: (line) => warned.push(line) });
  return { code, output: lines.join("\n"), warned: warned.join("\n"), out, made, loads: loads() };
}

async function decided(t, sentences = DECIDED) {
  const place = await site(t, ARTICLE);
  await place.save(sentences);
  return place;
}

const symbolsOf = (reading) => layerOf(reading, layer1).symbols;

/** MP3 のフレームの見出しを頭から終わりまでたどる。{ seconds, rates, bitrates, mono } */
function framesOf(bytes) {
  const BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], RATES = [22050, 24000, 16000];
  const rates = new Set(), bitrates = new Set();
  let seconds = 0, mono = true;
  for (let at = 0; at < bytes.length;) {
    // 同期の印、MPEG-2、レイヤー 3。
    assert.equal(bytes.readUInt16BE(at) & 0xfffe, 0xfff2, `${at} バイト目がフレームの見出しではない`);
    const third = bytes[at + 2], bitrate = BITRATES[third >> 4], rate = RATES[(third >> 2) & 3];
    rates.add(rate);
    bitrates.add(bitrate);
    mono &&= bytes[at + 3] >> 6 === 3;
    seconds += 576 / rate;
    at += Math.floor(72000 * bitrate / rate) + ((third >> 1) & 1);
  }
  return { seconds, rates: [...rates], bitrates: [...bitrates], mono };
}

test("mp3 は、決まっていない文が 1 つでもあれば、publish と同じ文面で 1 を返し、声を読み込まず、前の MP3 も変えない", async (t) => {
  const place = await decided(t);
  await writeFile(join(place.dir, "old.mp3"), "前の音");
  const cases = [
    [DECIDED.with(1, { text: "人気のない道。", by: "pending", candidates: { "chibi-yomi": "ア。", mecari: "イ。" } }), /人気のない道。\n.*確認待ち/],
    [DECIDED.toSpliced(1, 1), /人気のない道。\n.*まだ読んでいない/],
    [DECIDED.with(1, { ...DECIDED[1], reading: "人気。" }), /人気のない道。\n.*「人」/],
  ];
  for (const [sentences, message] of cases) {
    await place.save(sentences);
    const published = [];
    await publish(place.page, join(place.dir, "yomifuda"), { voice: () => assert.fail(), warn: (line) => published.push(line) });
    const before = await readdir(place.dir);
    for (const file of ["old.mp3", "new.mp3"]) {
      const { code, output, warned, loads } = await run(place, { file });
      assert.deepEqual([code, output, warned, loads], [1, "", published.join("\n"), 0]);
      assert.match(warned, message);
    }
    assert.deepEqual(await readdir(place.dir), before);
    assert.equal(await readFile(join(place.dir, "old.mp3"), "utf8"), "前の音");
  }
});

test("mp3 は、すべての文を順に、間に何も足さず、24 kHz・1 チャンネル・64 kbps の 1 つの MP3 にする", async (t) => {
  const place = await decided(t);
  await writeFile(join(place.dir, "article.mp3"), "前の音");
  const { code, output, warned, out, made } = await run(place);
  assert.equal(code, 0);
  assert.deepEqual(made.map(({ symbols }) => symbols), DECIDED.map(({ reading }) => symbolsOf(reading)));
  const bytes = await readFile(out), samples = made.flatMap(({ audio }) => [...audio]), seconds = samples.length / RATE;
  const frames = framesOf(bytes);
  assert.deepEqual([frames.rates, frames.bitrates, frames.mono], [[RATE], [64], true]);
  // エンコーダーは、頭と終わりに合わせて数フレームを足す。
  assert.ok(frames.seconds >= seconds && frames.seconds < seconds + 0.15, `${frames.seconds} 秒、元は ${seconds} 秒`);
  // 音の中身は、全部の文をつないで 1 度に渡したときと同じ。
  const encoder = await createMp3Encoder();
  encoder.configure({ sampleRate: RATE, channels: 1, bitrate: 64 });
  const whole = Buffer.concat([encoder.encode([Float32Array.from(samples)]).slice(), encoder.finalize().slice()]);
  assert.ok(whole.equals(bytes), "文をつないだ音と違う");
  assert.match(warned, /^3 文を合成/);
  assert.ok(output.includes(`（3 文、${Math.round(seconds)} 秒、${(bytes.length / 1e6).toFixed(2)} MB）`), output);
  assert.deepEqual((await readdir(place.dir)).sort(), ["article.mp3", "article.yomi.json", "page.html"]);
});

test("mp3 は、1 分を超える長さを、分と秒で示す", async (t) => {
  const { dir, page, save } = await site(t, "<p>終わり。</p>");
  await save([{ text: "終わり。", reading: `${"オワリ/".repeat(120)}オワリ。`, by: "writer" }]);
  const { output, made } = await run({ dir, page });
  const seconds = Math.round(made.reduce((sum, { audio }) => sum + audio.length, 0) / RATE);
  assert.ok(seconds > 60);
  assert.ok(output.includes(`、${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒、`), output);
});

test("mp3 は、ページの voice・speed・pitch で話し、省くと最初の声・1・1 にする", async (t) => {
  const place = await decided(t);
  for (const [player, ...wanted] of [[' voice="shitora" speed="1.2" pitch="0.8"', 2, 1.2, Math.log(0.8)], ["", 0, 1, 0]]) {
    const { made } = await run(place, { player });
    assert.deepEqual(made.map(({ voice, speed, pitch }) => [voice, speed, pitch]), DECIDED.map(() => wanted), player);
  }
});

test("mp3 は、使えない speed・pitch と無い声を断り、何も書かない", async (t) => {
  const place = await decided(t);
  const fails = async (player, message) => {
    await assert.rejects(run(place, { player }), (error) => error instanceof Failure && message.test(error.message));
    assert.ok(!existsSync(join(place.dir, "article.mp3")));
  };
  for (const name of ["speed", "pitch"]) {
    for (const value of ["0", "-1", "速く", "", "Infinity"]) await fails(` ${name}="${value}"`, new RegExp(`${name}="${value}" は使えません`));
  }
  // mio はモデルに入っているが、選べない。
  for (const voice of ["nobody", "mio", ""]) await fails(` voice="${voice}"`, new RegExp(`page\\.html.*voice="${voice}" という声はありません。yamato か shitora`));
});

test("mp3 は、読みが空の文を飛ばし、話す文が 1 つも無ければ断る", async (t) => {
  const place = await decided(t, DECIDED.with(1, { ...DECIDED[1], reading: "" }));
  const { made, output, warned } = await run(place);
  assert.deepEqual(made.map(({ symbols }) => symbols), [DECIDED[0], DECIDED[2]].map(({ reading }) => symbolsOf(reading)));
  assert.match(output, /（2 文、/);
  assert.match(warned, /^2 文を/);
  await place.save(DECIDED.map((entry) => ({ ...entry, reading: "" })));
  await assert.rejects(run(place, { file: "none.mp3" }), /声に出す文がありません/);
  assert.ok(!existsSync(join(place.dir, "none.mp3")));
});

test("mp3 は、.mp3 で終わらない名前を断り、ページも読みのファイルも変えない", async (t) => {
  const place = await decided(t);
  for (const file of ["page.html", "article.yomi.json", "article", "article.mp3.html"]) {
    const path = join(place.dir, file), before = existsSync(path) && await readFile(path, "utf8");
    await assert.rejects(run(place, { file }), /\.mp3 で終わる/);
    assert.equal(existsSync(path) && await readFile(path, "utf8"), before);
  }
  assert.equal((await run(place, { file: "ARTICLE.MP3" })).code, 0);
});

test("mp3 が示す <audio> の行は、空白や日本語や記号を含む名前でも、書いたファイルを指す", async (t) => {
  const place = await decided(t);
  for (const file of ["article.mp3", "音 声/#1 100%?&\"'.mp3"]) {
    const { output, out } = await run(place, { file });
    const { document } = parseHTML(`<html><body>${output.split("\n").at(-1)}</body></html>`);
    const audio = document.querySelector("audio");
    assert.ok(audio.hasAttribute("controls"));
    assert.equal(fileURLToPath(new URL(audio.getAttribute("src"), pathToFileURL(place.page))), out);
  }
});
