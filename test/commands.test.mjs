import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { ensure, voiceModel } from "../src/models.mjs";
import { check } from "../src/check.mjs";
import { publish, VOICE_PATH } from "../src/publish.mjs";
import { review } from "../src/review.mjs";
import { fakeReaders, html, site, temporary } from "./fake.mjs";

const KNOWN = {
  "今日は晴れ。": ["キョ'ウワ/ハレ'", "きょ'ーわ/はれ'"], "人気のない道。": ["ニンキノ/ナ'イ/ミチ", "ひとけ'の/な'い/みち"],
  "明日は雨。": ["アシタ'ワ/ア'メ", "あした'わ/あ'め"], "終わり。": ["オワリ", "おわり"],
};
const ARTICLE = "<p>今日は晴れ。人気のない道。</p><p>終わり。</p>";
const agreed = (text, reading, ...words) => ({ text, reading, by: "agreed", ...(words.length && { words }) });
const writer = (text, reading) => ({ text, reading, by: "writer" });

/** check を偽の読み手で行い、読み手に渡った文と表示を返す。 */
async function run(page, known = KNOWN) {
  const readers = fakeReaders(known), lines = [];
  let loads = 0;
  await check(page, { load: async () => { loads += 1; return readers; }, print: (line) => lines.push(line) });
  return { seen: readers.seen, loads, output: lines.join("\n") };
}

test("check は、食い違う文だけを確認待ちにして、2 つの読みを見せる", async (t) => {
  const { page, entries } = await site(t, ARTICLE);
  const { output } = await run(page);
  assert.deepEqual(await entries(), [
    agreed("今日は晴れ。", "キョ'ーワ/ハレ'。"),
    { text: "人気のない道。", by: "pending", candidates: { "chibi-yomi": "ニンキノ/ナ'イ/ミチ。", mecari: "ヒトケ'ノ/ナ'イ/ミチ。" } },
    agreed("終わり。", "オワリ。"),
  ]);
  assert.match(output, /全 3 文、変わらない 0、一致 2、確認待ち 1/);
  assert.match(output, /人気のない道。\n.*ニンキノ.*\n.*ヒトケ'ノ/);
});

test("check は、読みのファイルの置き場のディレクトリが無ければ作る", async (t) => {
  const { dir, page } = await site(t, ARTICLE);
  await writeFile(page, html(ARTICLE).replace("article.yomi.json", "yomi/ja/a.yomi.json"));
  await run(page);
  const { sentences } = JSON.parse(await readFile(join(dir, "yomi/ja/a.yomi.json"), "utf8"));
  assert.deepEqual(sentences.map(({ by }) => by), ["agreed", "pending", "agreed"]);
});

test("1 文を変えると、読み手に渡るのはその 1 文だけで、ほかの行は残る", async (t) => {
  const { page, write, entries, save } = await site(t, ARTICLE);
  await save(DECIDED);
  await write(ARTICLE.replace("今日は晴れ。", "明日は雨。"));
  const { seen, output } = await run(page);
  assert.deepEqual(seen, ["明日は雨。"]);
  assert.deepEqual((await entries()).map(({ text, by }) => [text, by]), [["明日は雨。", "agreed"], ["人気のない道。", "writer"], ["終わり。", "agreed"]]);
  assert.match(output, /変わらない 2、一致 1、確認待ち 0/);
});

test("確認待ちの文は、check のたびに読み直す", async (t) => {
  const { page, entries } = await site(t, ARTICLE);
  await run(page);
  const before = await entries();
  assert.deepEqual((await run(page)).seen, ["人気のない道。"]);
  assert.deepEqual(await entries(), before);
});

const HEART = {
  "心になる。": ["{心:ココロ'}ニ/ナ'ル", "こころ'に/な'る"], "シンになる。": ["", "し'んに/な'る"],
  "心がない。": ["{心:ココロ'}ガ/ナ'イ", "しん'が/な'い"], "シンがない。": ["", "し'んが/な'い"],
  "心と体。": ["{心:ココロ'}ト/カラダ", "こころ'と/からだ"], "シンと体。": ["", "し'んと/からだ"], "終わり。": ["オワリ", "おわり"],
};
const words = (dir, ...rows) => writeFile(join(dir, "yomifuda.words.tsv"), ["chibi-yomi-words 3", ...rows, ""].join("\n"));

test("語の読みを足すと、確認待ちの文と、違う読みで一致していた文だけを、その読みで読み直す", async (t) => {
  const { dir, page, entries, save } = await site(t, "<p>心になる。心がない。心と体。終わり。</p>");
  await run(page, HEART);
  assert.deepEqual((await entries()).map(({ by }) => by), ["agreed", "pending", "agreed", "agreed"]);
  await save((await entries()).with(2, writer("心と体。", "ココロ'ト/カラダ。")));
  await words(dir, "心\tシ'ン");
  const { seen, output } = await run(page, HEART);
  assert.deepEqual(seen, ["心になる。", "心がない。"]);
  assert.deepEqual(await entries(), [agreed("心になる。", "シ'ンニ/ナ'ル。", ["心", "シ'ン"]), agreed("心がない。", "シ'ンガ/ナ'イ。", ["心", "シ'ン"]),
                                     writer("心と体。", "ココロ'ト/カラダ。"), agreed("終わり。", "オワリ。")]);
  assert.match(output, /変わらない 2、一致 2、確認待ち 0/);
  // 語の読みがもう使われているので、次はモデルを読み込まない。
  assert.equal((await run(page, HEART)).loads, 0);
});

test("語やルビを消したとき、アクセントだけを直したとき、短い読みがほかの所に当たるときも、一致した文を読み直す", async (t) => {
  const { dir, page, write, entries } = await site(t, "<p>心になる。</p>");
  const known = { ...HEART, "信じる心。": ["シンジ'ル/{心:ココロ'}", "しんじる/こころ"], "信じるシン。": ["", "しんじる/しん"],
                  "市場。": ["{市場:イ'チバ}", "い'ちば"], "シジョー。": ["", "しじょー"] };
  const reads = async () => {
    await run(page, known);
    return (await entries()).map(({ reading, by }) => `${by} ${reading}`);
  };
  await words(dir, "心\tシ'ン");
  assert.deepEqual(await reads(), ["agreed シ'ンニ/ナ'ル。"]);
  await words(dir, "心\tシン'");
  assert.deepEqual(await reads(), ["agreed シン'ニ/ナ'ル。"]);
  await words(dir);
  assert.deepEqual(await reads(), ["agreed ココロ'ニ/ナ'ル。"]);
  await write("<p><ruby>心<rt>しん</rt></ruby>になる。</p>");
  assert.deepEqual(await reads(), ["agreed シンニ/ナ'ル。"]);
  await write("<p>心になる。</p>");
  assert.deepEqual(await reads(), ["agreed ココロ'ニ/ナ'ル。"]);
  await write("<p>信じる心。</p>");
  assert.deepEqual(await reads(), ["agreed シンジ'ル/ココロ'。"]);
  await words(dir, "心\tシン");
  assert.deepEqual(await reads(), ["agreed シンジ'ル/シン。"]);
  // 語の途中で改行していても、その語とみなす。
  await write("<p>市\n場。</p>");
  assert.deepEqual(await reads(), ["agreed イ'チバ。"]);
  await words(dir, "市場\tシジョー");
  assert.deepEqual(await reads(), ["agreed シジョー。"]);
});

test("ルビの違う同じ文は、別々に読む", async (t) => {
  const { page, entries } = await site(t, `<p><ruby>心<rt>しん</rt></ruby>になる。</p><p>心になる。</p>`);
  await run(page, HEART);
  assert.deepEqual((await entries()).map(({ reading }) => reading), ["シンニ/ナ'ル。", "ココロ'ニ/ナ'ル。"]);
  assert.equal((await run(page, HEART)).loads, 0);
});

/** 2 つの読み手が、どちらも イチバ と読む文。書き手は シジョー と決めている。 */
const MARKET = { "市場です。": ["イ'チバデス", "いちばです"], "市場ですね。": ["イ'チバデスネ", "いちばですね"], "次の文。": ["ツギ'", "つぎ"], "前の文。": ["マ'エ", "まえ"] };
const IN_MARKET = { "chibi-yomi": "イ'チバデス。", mecari: "イチバデス。" };
const before = (text, ...readings) => readings.map((reading) => ({ text, reading }));

test("書き手が決めた同じ文の数が変わり、どれか決められなければ、2 つの読みが一致しても、前に決めた読みを添えて確認待ちにする", async (t) => {
  const { dir, page, write, entries, save } = await site(t, "<p>市場です。</p>");
  const waiting = { text: "市場です。", by: "pending", candidates: IN_MARKET, previous: before("市場です。", "シジョーデス。", "イチバ'デス。") };
  await save([writer("市場です。", "シジョーデス。"), agreed("次の文。", "ツギ'。"), writer("市場です。", "イチバ'デス。")]);
  const { output } = await run(page, MARKET);
  assert.deepEqual(await entries(), [waiting]);
  assert.match(output, /確認待ち 1\n[^]*前に決めた読み\n +シジョーデス。\n +前に決めた読み\n +イチバ'デス。/);
  assert.equal(await publish(page, join(dir, "yomifuda"), { ...quiet, voice: await voiceIn(dir) }), 1);
  // 読み直しても、数がまた変わっても、書き手が決めるまで保つ。
  await run(page, MARKET);
  assert.deepEqual(await entries(), [waiting]);
  await write("<p>市場です。市場です。市場です。</p>");
  await run(page, MARKET);
  assert.deepEqual(await entries(), [waiting, waiting, waiting]);
  await save([writer("市場です。", "シジョーデス。"), writer("市場です。", "イチバ'デス。")]);
  await run(page, MARKET);
  assert.deepEqual(await entries(), [waiting, waiting, waiting]);
  // 一致していた行は、前に決めた読みではない。
  await save([writer("市場です。", "シジョーデス。"), agreed("市場です。", "イ'チバデス。")]);
  await write("<p>市場です。</p>");
  await run(page, MARKET);
  assert.deepEqual((await entries())[0].previous, before("市場です。", "シジョーデス。"));
});

test("書き手が決めた文を直すと、2 つの読みが一致しても、前に決めた読みを添えて確認待ちにする", async (t) => {
  const { page, write, entries, save } = await site(t, "");
  const [first, next, market] = [agreed("前の文。", "マ'エ。"), agreed("次の文。", "ツギ'。"), writer("市場です。", "シジョーデス。")];
  let output;
  const after = async (rows, article) => {
    await save(rows);
    await write(article);
    ({ output } = await run(page, MARKET));
    return (await entries()).map(({ text, by, previous }) => [text, by, ...(previous ?? []).map(({ reading }) => reading)]);
  };
  const lost = ["市場ですね。", "pending", "シジョーデス。"], front = ["前の文。", "agreed"], back = ["次の文。", "agreed"];
  assert.deepEqual(await after([first, market, next], "<p>前の文。市場ですね。次の文。</p>"), [front, lost, back]);
  assert.deepEqual((await entries())[1].previous, before("市場です。", "シジョーデス。"));
  assert.match(output, /前に決めた読み（「市場です。」）\n +シジョーデス。/);
  // もう一度直しても、決めるまでは保つ。
  await write("<p>前の文。市場です。次の文。</p>");
  await run(page, MARKET);
  assert.deepEqual((await entries())[1].previous, before("市場です。", "シジョーデス。"));
  // 初めの文、終わりの文、入れ替えた段落の中の文。
  assert.deepEqual(await after([market, next], "<p>市場ですね。次の文。</p>"), [lost, back]);
  assert.deepEqual(await after([first, market], "<p>前の文。市場ですね。</p>"), [front, lost]);
  assert.deepEqual(await after([first, market, next], "<p>次の文。</p><p>前の文。市場ですね。</p>"), [back, front, lost]);
  assert.deepEqual(await after([first, market, next], "<p>市場ですね。次の文。</p><p>前の文。</p>"), [lost, back, front]);
  assert.deepEqual(await after([next, first, market], "<p>前の文。市場ですね。</p><p>次の文。</p>"), [front, lost, back]);
  assert.deepEqual(await after([first, market, next], "<p>次の文。市場ですね。前の文。</p>"), [back, lost, front]);
  assert.deepEqual(await after([market, first, next], "<p>次の文。市場ですね。前の文。</p>"), [back, lost, front]);
  // 同じ読みに決めた 2 つの文の、片方だけを直したとき。
  assert.deepEqual(await after([market, next, market], "<p>市場ですね。次の文。市場です。</p>"), [lost, back, ["市場です。", "writer"]]);
  assert.deepEqual(await after([market, market], "<p>市場です。市場ですね。</p>"), [["市場です。", "writer"], lost]);
  assert.deepEqual(await after([market, market], "<p>市場ですね。市場です。</p>"), [lost, ["市場です。", "writer"]]);
  // 決めた文を動かしただけなら、もとの所の新しい文には何も添えない。
  assert.deepEqual(await after([first, market, next], "<p>市場です。前の文。市場ですね。次の文。</p>"), [["市場です。", "writer"], front, ["市場ですね。", "agreed"], back]);
  // 入れ替えた所でも、動いていない文を越えた先の読みは添えない。
  assert.deepEqual(await after([first, next, agreed("終わり。", "オワリ。"), market], "<p>次の文。市場ですね。前の文。終わり。</p>"),
                   [back, ["市場ですね。", "agreed"], front, ["終わり。", "agreed"]]);
  // ただ消したとき、離れた所に新しい文を足したとき、一致していた文を直したときは、何も添えない。
  assert.deepEqual(await after([first, market, next], "<p>前の文。次の文。市場ですね。</p>"), [front, back, ["市場ですね。", "agreed"]]);
  assert.deepEqual(await after([first, agreed("市場です。", "イ'チバデス。")], "<p>前の文。市場ですね。</p>"), [front, ["市場ですね。", "agreed"]]);
  assert.deepEqual(await after([first, market], "<p>前の文。市場ですね。市場です。</p>"), [front, ["市場ですね。", "agreed"], ["市場です。", "writer"]]);
});

test("どの文にも引き継げなかった書き手の読みは、確認待ちが無くても、文と読みを知らせる", async (t) => {
  const { page, write, entries, save } = await site(t, "");
  const [first, next, market] = [agreed("前の文。", "マ'エ。"), agreed("次の文。", "ツギ'。"), writer("市場です。", "シジョーデス。")];
  const outputs = async (article) => {
    await write(article);
    return (await run(page, MARKET)).output;
  };
  const notice = /確認待ち 0\n[^]*\n決めた読みのうち、次の 1 件は、[^\n]*外しました。[^\n]*\n市場です。\n  シジョーデス。$/;
  // 消して check し、戻して check する。戻したときは新しい文なので、知らせるのは消したときだけ。
  await save([first, market, next, market]);
  assert.match(await outputs("<p>前の文。次の文。</p>"), notice);
  const restored = await outputs("<p>前の文。市場です。次の文。</p>");
  assert.match(restored, /一致 1、確認待ち 0/);
  assert.doesNotMatch(restored, /外しました/);
  assert.deepEqual((await entries())[1], agreed("市場です。", "イ'チバデス。"));
  // 隣の段落と入れ替えて、直す。
  const rows = [first, market, next, agreed("終わり。", "オワリ。")];
  await save(rows);
  assert.match(await outputs("<p>前の文。</p><p>次の文。</p><p>市場ですね。</p><p>終わり。</p>"), notice);
  // 決め直す前の文を消したときは、添えてあった読みを知らせる。
  await save(rows.with(1, { text: "市場ですね。", by: "pending", candidates: IN_MARKET, previous: before("市場です。", "シジョーデス。") }));
  assert.match(await outputs("<p>前の文。次の文。終わり。</p>"), notice);
  // 読みが残っていれば、知らせない。動かしただけのとき、直した文に添えたとき、一致していた文を消したとき。
  for (const article of ["<p>市場です。終わり。次の文。前の文。</p>", "<p>前の文。市場ですね。次の文。終わり。</p>", "<p>市場です。</p>"]) {
    await save(rows);
    assert.doesNotMatch(await outputs(article), /外しました/);
  }
});

test("check が読んでいる間に review で決めた読みは、失わない", async (t) => {
  const { page, write, decide, entries } = await reviewing(t);
  await write(`${ARTICLE}<p>明日は雨。</p>`);
  const readers = fakeReaders(KNOWN), lines = [];
  const load = async () => {
    // ページに文が増えただけなら、前からある文は決められる。
    assert.equal((await decide({ text: "人気のない道。", nth: 0, reading: "ヒトケ'ノ/ナ'イ/ミチ。" })).status, 200);
    assert.equal((await decide({ text: "終わり。", nth: 0, reading: "オワリ'。" })).status, 200);
    return readers;
  };
  await check(page, { load, print: (line) => lines.push(line) });
  assert.deepEqual(await entries(), [agreed("今日は晴れ。", "キョ'ーワ/ハレ'。"), writer("人気のない道。", "ヒトケ'ノ/ナ'イ/ミチ。"),
                                     writer("終わり。", "オワリ'。"), agreed("明日は雨。", "アシタ'ワ/ア'メ。")]);
  assert.match(lines[0], /変わらない 3、一致 1、確認待ち 0/);
  assert.equal(readers.seen.filter((text) => text === "明日は雨。").length, 1);
});

test("カナのルビは、その文だけで、語の読みのファイルより先に使う", async (t) => {
  const { dir, page, entries } = await site(t, `<p><ruby>心<rp>（</rp><rt>しん</rt><rp>）</rp></ruby>になる。心がない。<ruby>心<rt>heart</rt></ruby>と体。</p>`);
  const known = { ...HEART, "ハートになる。": ["", "は'ーとに/な'る"], "ハートがない。": ["", "は'ーとが/な'い"], "ハートと体。": ["", "は'ーとと/からだ"] };
  await words(dir, "心\tハ'ート");
  await run(page, known);
  assert.deepEqual((await entries()).map(({ reading }) => reading), ["シンニ/ナ'ル。", "ハ'ートガ/ナ'イ。", "ハ'ートト/カラダ。"]);
  assert.equal((await run(page, known)).loads, 0);
});

test("言う を Mecari が ユー と読めば、一致とし、ユー の読みにする", async (t) => {
  const { page, entries } = await site(t, "<p>そう言う。</p>");
  await run(page, { "そう言う。": ["ソ'ウ/イウ'", "そ'ー/ゆー"] });
  assert.deepEqual(await entries(), [agreed("そう言う。", "ソ'ー/ユー'。")]);
});

test("新しい文が無ければモデルを読み込まず、消えた文の行は落とし、書き手の読みは残す", async (t) => {
  const { page, write, entries, save } = await site(t, ARTICLE);
  await save([agreed("今日は晴れ。", "キョ'ーワ/ハレ'。"), writer("人気のない道。", "ヒトケ'ノ/ナ'イ/ミチ。"), agreed("終わり。", "オワリ。")]);
  await write("<p>終わり。人気のない道。</p>");
  const { loads } = await run(page);
  assert.equal(loads, 0);
  assert.deepEqual(await entries(), [agreed("終わり。", "オワリ。"), writer("人気のない道。", "ヒトケ'ノ/ナ'イ/ミチ。")]);
});

const voiceIn = async (dir) => {
  const file = join(dir, "voice.gguf");
  await writeFile(file, "声");
  return async () => file;
};
const quiet = { print() {}, warn() {} };
const DECIDED = [agreed("今日は晴れ。", "キョ'ーワ/ハレ'。"), writer("人気のない道。", "ヒトケ'ノ/ナ'イ/ミチ。"), agreed("終わり。", "オワリ。")];

test("publish は、決まっていない文が 1 つでもあれば、並べて 1 を返し、何も書かない", async (t) => {
  const { dir, page, save } = await site(t, ARTICLE);
  const out = join(dir, "yomifuda");
  const cases = [
    [[DECIDED[0], { text: "人気のない道。", by: "pending", candidates: { "chibi-yomi": "ア。", mecari: "イ。" } }, DECIDED[2]], /人気のない道。\n.*確認待ち/],
    [[DECIDED[0], DECIDED[2]], /人気のない道。\n.*まだ読んでいない/],
    [[DECIDED[0], writer("人気のない道。", "人気。"), DECIDED[2]], /人気のない道。\n.*「人」/],
  ];
  for (const [entries, message] of cases) {
    await save(entries);
    const lines = [];
    assert.equal(await publish(page, out, { voice: await voiceIn(dir), print() {}, warn: (line) => lines.push(line) }), 1);
    assert.match(lines.join("\n"), message);
    assert.ok(!existsSync(out));
  }
});

test("publish は、声に要るファイルだけを、chibi-runtime のものは 1 バイトも変えずに置く", async (t) => {
  const { dir, page, save } = await site(t, ARTICLE);
  const out = join(dir, "yomifuda");
  await save(DECIDED);
  assert.equal(await publish(page, out, { ...quiet, voice: await voiceIn(dir) }), 0);
  const placed = (await readdir(out, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(out.length + 1));
  const runtime = placed.filter((path) => path.startsWith("chibi-runtime/"));
  assert.ok(runtime.includes("chibi-runtime/LICENSE") && runtime.some((path) => path.endsWith("relaxed/chibi_tts_bg.wasm")) && runtime.some((path) => path.endsWith("simd/chibi_tts_bg.wasm")));
  const original = dirname(dirname(fileURLToPath(import.meta.resolve("chibi-runtime"))));
  for (const path of runtime) assert.deepEqual(await readFile(join(out, path)), await readFile(join(original, path.slice("chibi-runtime/".length))), path);
  assert.deepEqual(placed.filter((path) => /chibi_yomi|chibi_asr|chibi_llm|mecari/.test(path)), []);
  assert.equal(await readFile(join(out, VOICE_PATH), "utf8"), "声");
  assert.ok(placed.includes("LICENSE") && placed.includes("yomifuda.mjs"));
  // 置いた js は、ページが読み込む yomifuda.mjs から、import と Worker をたどって着くものと、ちょうど同じ。
  const reached = new Set(["yomifuda.mjs"]);
  for (const path of reached) {
    const code = await readFile(join(out, path), "utf8");
    for (const [, , target] of code.matchAll(/(?:^(?:import|export) [^;]*?from |^import |\bimport\(|new Worker\(\s*new URL\(\s*)(["'])(\.[^"']+)\1/gm)) {
      // yomi.mjs は読み手を読み込む側のコードで、読者のページは呼ばない。import されるので、ファイルだけは要る。
      if (!target.includes("/dist/yomi/")) reached.add(join(dirname(path), target));
    }
  }
  assert.deepEqual(placed.filter((path) => /\.m?js$/.test(path)).sort(), [...reached].sort());
});

test("配った worker.mjs は、隣に置いた声のモデルを読み込む", async (t) => {
  const { dir, page, save } = await site(t, ARTICLE);
  const out = join(dir, "yomifuda");
  await save(DECIDED);
  await publish(page, out, { ...quiet, voice: await voiceIn(dir) });
  // worker の代わりに、この場で読み込む。声のファイルは偽物なので、大きさの確かめで断られる。
  const answer = new Promise((resolve) => { globalThis.postMessage = resolve; });
  globalThis.onmessage = null;
  await import(join(out, "worker.mjs"));
  globalThis.onmessage({ data: { id: 0, type: "load" } });
  const { id, error } = await answer;
  assert.equal(id, 0);
  assert.match(error, /chibi-tts-shitora-int4\.gguf has 3 bytes/);
});

/** review に要求を送る。fetch は Host を変えられないので、node:http を使う。 */
const ask = (url, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
  request(url, { method, headers }, async (response) => {
    const text = Buffer.concat(await response.toArray()).toString();
    resolve({ status: response.statusCode, type: response.headers["content-type"], text });
  }).on("error", reject).end(body);
});
const JSON_TYPE = { "Content-Type": "application/json" };

async function reviewing(t, article = ARTICLE, known = KNOWN) {
  const place = await site(t, article);
  await run(place.page, known);
  const { url, close } = await review(place.page, { print() {}, voice: await voiceIn(place.dir), load: async () => fakeReaders(known) });
  t.after(close);
  const post = (path) => (body, headers = JSON_TYPE) => ask(`${url}api/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  const send = post("decide");
  return { ...place, url, decide: (body, headers) => send({ page: place.page, ...body }, headers), word: post("word") };
}

test("review は、決めた読みをその文の行だけに書く", async (t) => {
  const { url, decide, entries } = await reviewing(t);
  const before = await entries();
  const state = JSON.parse((await ask(`${url}api/state`)).text);
  assert.deepEqual(state.pages[0].sentences[1].candidates, before[1].candidates);
  const answer = await decide({ text: "人気のない道。", nth: 0, reading: "ひとけ'の/な'い/みち。" });
  assert.equal(answer.status, 200, answer.text);
  assert.deepEqual(await entries(), [before[0], writer("人気のない道。", "ヒトケ'ノ/ナ'イ/ミチ。"), before[2]]);
});

test("review は、語の読みを書き足して読み直し、新しい状態を返す。使えない読みでは何も書かない", async (t) => {
  const { dir, word, entries } = await reviewing(t, "<p>心になる。心がない。</p>", HEART);
  const file = () => readFile(join(dir, "yomifuda.words.tsv"), "utf8");
  const wrong = await word({ word: "心", reading: "シ'ン'" });
  assert.equal(wrong.status, 422);
  assert.match(JSON.parse(wrong.text).error, /「シ'ン'」は使えません/);
  await assert.rejects(file(), /ENOENT/);
  await words(dir, "道\tミチ", "心\tココロ'");
  const answer = await word({ word: "心", reading: "し'ん" });
  assert.equal(answer.status, 200, answer.text);
  assert.deepEqual(JSON.parse(answer.text).pages[0].sentences.map(({ by, reading }) => [by, reading]), [["agreed", "シ'ンニ/ナ'ル。"], ["agreed", "シ'ンガ/ナ'イ。"]]);
  assert.deepEqual((await entries()).map(({ by }) => by), ["agreed", "agreed"]);
  assert.equal(await file(), "chibi-yomi-words 3\n道\tミチ\n心\tシ'ン\n");
});

test("review は、別の Host と、JSON でない POST を断り、何も書かない", async (t) => {
  const { dir, url, decide, word, entries } = await reviewing(t);
  const before = await entries(), body = { text: "人気のない道。", nth: 0, reading: "ヒトケ。" };
  const { port } = new URL(url);
  for (const host of ["example.com", `example.com:${port}`, `127.0.0.1:${Number(port) + 1}`, "localhost"]) {
    assert.equal((await ask(`${url}api/state`, { headers: { Host: host } })).status, 403, host);
    assert.equal((await decide(body, { ...JSON_TYPE, Host: host })).status, 403, host);
    assert.equal((await word({ word: "道", reading: "ミチ" }, { ...JSON_TYPE, Host: host })).status, 403, host);
  }
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "text/plain; application/json"]) {
    assert.equal((await decide(body, { "Content-Type": type })).status, 415, type);
    assert.equal((await word({ word: "道", reading: "ミチ" }, { "Content-Type": type })).status, 415, type);
  }
  assert.equal((await decide(body, {})).status, 415);
  assert.deepEqual(await entries(), before);
  assert.ok(!existsSync(join(dir, "yomifuda.words.tsv")));
  assert.equal((await ask(url, { headers: { Host: `localhost:${port}` } })).status, 200);
});

test("review は、開いた後に文が変わっていたら書かず、使えない読みは理由を返す", async (t) => {
  const { decide, entries, write } = await reviewing(t);
  const before = await entries();
  const wrong = await decide({ text: "人気のない道。", nth: 0, reading: "人気。" });
  assert.equal(wrong.status, 422);
  assert.match(JSON.parse(wrong.text).error, /「人」/);
  await write(ARTICLE.replace("人気のない道。", "人気のある道。"));
  const stale = await decide({ text: "人気のない道。", nth: 0, reading: "ヒトケ。" });
  assert.equal(stale.status, 409);
  assert.match(JSON.parse(stale.text).error, /yomifuda check/);
  assert.equal((await decide({ text: "人気のある道。", nth: 0, reading: "ヒトケ。" })).status, 409);
  // 文はあっても、その番号の行が無いとき。
  assert.equal((await decide({ text: "終わり。", nth: 1, reading: "オワリ。" })).status, 409);
  assert.deepEqual(await entries(), before);
});

test("同じ文が 2 度出るとき、review は選んだ方だけを変え、続けて決めても失わない", async (t) => {
  const { decide, entries, write, page } = await reviewing(t);
  await write("<p>人気のない道。終わり。人気のない道。</p>");
  await run(page);
  const answers = await Promise.all([decide({ text: "人気のない道。", nth: 1, reading: "ニンキノ/ナ'イ/ミチ。" }), decide({ text: "人気のない道。", nth: 0, reading: "ヒトケ'ノ/ナ'イ/ミチ。" })]);
  assert.deepEqual(answers.map(({ status }) => status), [200, 200]);
  assert.deepEqual((await entries()).map(({ reading }) => reading), ["ヒトケ'ノ/ナ'イ/ミチ。", "オワリ。", "ニンキノ/ナ'イ/ミチ。"]);
});

test("review は、読者と同じファイルを、動く種類で配る", async (t) => {
  const { url } = await reviewing(t);
  const type = async (path) => (await ask(url + path)).type;
  assert.match(await type("yomifuda/worker.mjs"), /javascript/);
  assert.equal(await type("yomifuda/chibi-runtime/dist/tts/web/simd/chibi_tts_bg.wasm"), "application/wasm");
  assert.equal((await ask(`${url}yomifuda/${VOICE_PATH}`)).text, "声");
  assert.equal((await ask(`${url}yomifuda/..%2f..%2fpackage.json`)).status, 404);
});

/** モデルの置き場を、空の一時ディレクトリに替える。モデルを取る知らせは黙らせる。 */
async function emptyCache(t) {
  const dir = await temporary(t), { XDG_CACHE_HOME } = process.env;
  t.after(() => {
    if (XDG_CACHE_HOME === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = XDG_CACHE_HOME;
  });
  process.env.XDG_CACHE_HOME = dir;
  t.mock.method(console, "error", () => {});
  return dir;
}

const filesIn = async (dir) => (await readdir(dir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => name);

test("無い声を書いたページは、check も review も publish も断り、何も書かない", async (t) => {
  const { dir, page, save } = await site(t, ARTICLE);
  await save(DECIDED);
  await writeFile(page, (await readFile(page, "utf8")).replace('voice="shitora"', 'voice="mio"'));
  const before = await readdir(dir), wanted = /page\.html.*voice="mio" という声はありません。yamato か shitora/;
  const none = () => assert.fail("モデルを読み込んだ");
  await assert.rejects(check(page, { load: none, print() {} }), wanted);
  await assert.rejects(review(page, { load: none, voice: none, print() {} }), wanted);
  await assert.rejects(publish(page, join(dir, "yomifuda"), { ...quiet, voice: none }), wanted);
  assert.deepEqual(await readdir(dir), before);
});

test("モデルを取れなかったときも、途中で切れたときも、書き込みに失敗したときも、書きかけを残さない", async (t) => {
  const dir = await emptyCache(t), { fetch } = globalThis;
  t.after(() => { globalThis.fetch = fetch; });
  for (const response of [() => new Response("", { status: 503 }), () => new Response("途中まで")]) {
    globalThis.fetch = async () => response();
    await assert.rejects(voiceModel(), /モデルを取れませんでした.*chibi-tts-shitora-int4\.gguf/);
    assert.deepEqual(await filesIn(dir), []);
  }
  // 中身の途中で止まる書き込み。ディスクがいっぱいになったときの代わり。
  const cut = async function* () { yield "途中まで"; throw new Error("書けない"); };
  await assert.rejects(ensure({ path: join("fake", "model.gguf"), size: 1, get: async () => cut() }), /書けない/);
  assert.deepEqual(await filesIn(dir), []);
  const file = join(dir, "yomifuda-tts", VOICE_PATH);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, "壊れたファイル");
  await assert.rejects(voiceModel(), /壊れています/);
});

// worker どうしは pid が同じで、モジュールの変数は別。どの worker も 2 回ずつ同時に取り、全部が get まで来てから、書き込みを一斉に始める。
const WORKERS = 4;
const ENSURE_IN_WORKER = `
  const { parentPort, workerData: { models, path, bytes, gate } } = require("node:worker_threads");
  console.error = () => {};
  // Atomics.wait はスレッドを止めるので、同じ worker の中の 2 つの呼び出しが get まで来た後に、1 度だけ待つ。
  const gather = async () => {
    await new Promise(setImmediate);
    if (Atomics.add(gate, 0, 1) === ${WORKERS - 1}) {
      Atomics.store(gate, 1, 1);
      Atomics.notify(gate, 1);
    } else if (Atomics.wait(gate, 1, 0, 10_000) === "timed-out") {
      throw new Error("worker がそろわない");
    }
  };
  let gathered;
  const get = async () => {
    await (gathered ??= gather());
    return bytes;
  };
  const model = { path, size: bytes.length, get };
  import(models).then(({ ensure }) => Promise.all([ensure(model), ensure(model)]))
    .catch(String).then((answer) => parentPort.postMessage(answer));
`;

test("同じモデルを、worker どうしでも 1 つの worker の中でも同時に取って、どれも成功し、書きかけを残さない", async (t) => {
  const dir = await emptyCache(t), bytes = Buffer.alloc(3e6, "重み"), path = join("fake", "model.gguf");
  const workerData = { models: new URL("../src/models.mjs", import.meta.url).href, path, bytes, gate: new Int32Array(new SharedArrayBuffer(8)) };
  const workers = Array.from({ length: WORKERS }, () => new Worker(ENSURE_IN_WORKER, { eval: true, workerData }));
  try {
    const answers = await Promise.all(workers.map(async (worker) => (await once(worker, "message"))[0]));
    const file = join(dir, "yomifuda-tts", "models", path);
    assert.deepEqual(answers, workers.map(() => [file, file]));
    assert.ok(bytes.equals(await readFile(file)));
    assert.deepEqual(await filesIn(dir), ["model.gguf"]);
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
});

const cli = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [fileURLToPath(new URL("../bin/yomifuda.mjs", import.meta.url)), ...args],
           (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
});

test("使い方の誤りは、理由を標準エラーに出して 2 で終わり、スタックを見せない", async (t) => {
  const { dir, page, write, save } = await site(t, ARTICLE);
  const fails = async (message, ...args) => {
    const { code, stderr, stdout } = await cli(...args);
    assert.equal(code, 2, stderr);
    assert.match(stderr, message);
    assert.doesNotMatch(stderr, /\n\s+at /);
    assert.equal(stdout, "");
  };
  await fails(/使い方/);
  await fails(/speak という命令はありません/, "speak");
  await fails(/check の使い方が違います/, "check");
  await fails(/mp3 の使い方が違います/, "mp3", page);
  await fails(/\.mp3 で終わる/, "mp3", page, page);
  await fails(/ページがありません/, "check", join(dir, "none.html"));
  await fails(/先に yomifuda check/, "review", page);
  await writeFile(page, html(ARTICLE).replace(/<yomifuda-player.*player>/, ""));
  await fails(/0 個です/, "check", page);
  await writeFile(page, html(ARTICLE).replace(/<yomifuda-player.*player>/, "$&$&"));
  await fails(/2 個です/, "check", page);
  await writeFile(page, html(ARTICLE).replace('for="article"', 'for="main"'));
  await fails(/for="main"/, "check", page);
  for (const readings of ["/abs.json", "https://example.com/a.json"]) {
    await writeFile(page, html(ARTICLE).replace("article.yomi.json", readings));
    await fails(/相対の道筋/, "check", page);
  }
  await write("<p>※</p>");
  await fails(/読む文がありません/, "check", page);
  await write(ARTICLE);
  await save([{ text: "x" }]);
  await fails(/読みのファイルを使えません/, "check", page);
  await save(DECIDED);
  await words(dir, "道\tミチ", "人気\tヒトケ'", "東京\tトウ'キ'ョウ");
  await fails(/yomifuda\.words\.tsv の 4 行目を使えません。読み「トウ'キ'ョウ」/, "check", page);
  await words(dir, "道 ミチ");
  await fails(/の 2 行目を使えません。語、タブ、読み/, "check", page);
  await writeFile(join(dir, "yomifuda.words.tsv"), "道\tミチ\n");
  await fails(/の 1 行目を使えません。最初の行は「chibi-yomi-words 3」/, "check", page);
});

test("CLI は、読みがそろったページをモデル無しで確かめられ、確認待ちの文があれば publish と mp3 が 1 で終わる", async (t) => {
  const { dir, page, save } = await site(t, ARTICLE);
  await save([{ ...DECIDED[0], words: [["晴れ", "ハレ'"]] }, ...DECIDED.slice(1)]);
  await words(dir, "人気\tヒトケ'", "晴れ\tハレ'");
  const checked = await cli("check", page);
  assert.equal(checked.code, 0, checked.stderr);
  assert.match(checked.stdout, /全 3 文、変わらない 3、一致 0、確認待ち 0/);
  await save([DECIDED[0], { text: "人気のない道。", by: "pending", candidates: { "chibi-yomi": "ニンキノ。", mecari: "ヒトケノ。" } }, DECIDED[2]]);
  for (const args of [["publish", page, join(dir, "yomifuda")], ["mp3", page, join(dir, "article.mp3")]]) {
    const { code, stderr } = await cli(...args);
    assert.equal(code, 1);
    assert.match(stderr, /人気のない道。\n +確認待ちです/);
  }
});
