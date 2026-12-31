import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { check, checkSite } from "../src/check.mjs";
import { mp3 } from "../src/mp3.mjs";
import { publish, publishSite, VOICE_PATH } from "../src/publish.mjs";
import { review, reviewSite } from "../src/review.mjs";
import { loadSite, openSite, siteOf } from "../src/site.mjs";
import { fakeReaders, temporary } from "./fake.mjs";

const KNOWN = {
  "市場の朝。": ["{市場:イ'チバ}ノ/ア'サ", "しじょーの/あ'さ"], "イチバの朝。": ["", "い'ちばの/あ'さ"], "市場へ。": ["{市場:イ'チバ}エ", "しじょーえ"], "イチバへ。": ["", "い'ちばえ"],
  "終わり。": ["オワリ", "おわり"], "次の文。": ["ツギ'", "つぎ"],
};
const FIRST = "<p>市場の朝。終わり。</p>", SECOND = "<p>市場へ。終わり。</p>";
const writer = (text, reading) => ({ text, reading, by: "writer" });
const agreed = (text, reading) => ({ text, reading, by: "agreed" });
const html = (readings, article, title, script = "") => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title>${script && `<script type="module" src="${script}"></script>`}</head><body>
<yomifuda-player for="article" readings="${readings}" voice="shitora"></yomifuda-player><article id="article">${article}</article></body></html>`;

/** 記事が 2 つあるサイト。build は、置き場を空にして作り直す。 */
async function blog(t, { config = {}, base = "" } = {}) {
  const dir = await temporary(t), dist = join(dir, "dist"), at = (...path) => join(dir, ...path);
  const put = async (file, content) => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  };
  const build = async ({ first = FIRST, second = SECOND, name = "second", others = {} } = {}) => {
    await rm(dist, { recursive: true, force: true });
    await put(join(dist, "index.html"), "<!doctype html><title>目次</title>");
    await put(join(dist, "blog/first/index.html"), html(`${base}/blog/first.yomi.json`, first, "一つ目", `${base}/yomifuda/yomifuda.mjs`));
    await put(join(dist, `blog/${name}/index.html`), html(`${base}/blog/${name}.yomi.json`, second, "二つ目"));
    for (const [path, content] of Object.entries(others)) await put(join(dist, path), content);
  };
  await build();
  await put(at("yomifuda.config.json"), JSON.stringify({ site: "dist", readings: "yomi", ...config }));
  const site = await loadSite(dir);
  const rows = async (name) => JSON.parse(await readFile(at("yomi/blog", `${name}.yomi.json`), "utf8")).sentences;
  const save = (name, sentences) => put(at("yomi/blog", `${name}.yomi.json`), JSON.stringify({ format: "yomifuda-readings 1", sentences }));
  const words = (...lines) => put(at("yomi/yomifuda.words.tsv"), ["chibi-yomi-words 3", ...lines, ""].join("\n"));
  const decided = async () => {
    await save("first", [writer("市場の朝。", "イ'チバノ/ア'サ。"), agreed("終わり。", "オワリ。")]);
    await save("second", [writer("市場へ。", "シジョーエ。"), agreed("終わり。", "オワリ。")]);
  };
  await put(at("voice.gguf"), "声");
  return { dir, at, put, dist, build, site, rows, save, words, decided, voice: async () => at("voice.gguf") };
}

async function run(site) {
  const readers = fakeReaders(KNOWN), lines = [];
  let loads = 0;
  await checkSite(site, { load: async () => { loads += 1; return readers; }, print: (line) => lines.push(line) });
  return { seen: readers.seen, loads, output: lines.join("\n") };
}
async function placed(site, voice) {
  const lines = [];
  const code = await publishSite(site, { voice, print: (line) => lines.push(line), warn: (line) => lines.push(line) });
  return { code, output: lines.join("\n") };
}

test("サイトの check は、全部のページを 1 度に確かめ、読みを原稿の側に書き、同じ文は 1 度しか読まない", async (t) => {
  const { dist, site, rows } = await blog(t);
  const { seen, loads, output } = await run(site);
  assert.equal(loads, 1);
  assert.deepEqual(seen, ["市場の朝。", "終わり。", "市場へ。"]);
  assert.deepEqual((await rows("first")).map(({ by }) => by), ["pending", "agreed"]);
  assert.deepEqual((await rows("second")).map(({ by }) => by), ["pending", "agreed"]);
  assert.ok(!existsSync(join(dist, "blog/first.yomi.json")));
  assert.match(output, /■ .*first.index\.html\n全 2 文、変わらない 0、一致 1、確認待ち 1\n\n市場の朝。/);
  assert.match(output, /\n2 ページの全 4 文、変わらない 0、一致 2、確認待ち 2\n[^]*yomifuda review$/);
});

test("サイトを作り直しても、決めた読みは残り、変わらないページは見せず、モデルも読み込まない", async (t) => {
  const { site, build, decided, rows } = await blog(t);
  await decided();
  const before = [await rows("first"), await rows("second")];
  await build();
  const { loads, output } = await run(site);
  assert.equal(loads, 0);
  assert.deepEqual([await rows("first"), await rows("second")], before);
  assert.match(output, /^2 ページの全 4 文、変わらない 4、一致 0、確認待ち 0\n\n[^\n]*yomifuda publish$/);
});

test("語の読みは、サイトで 1 つのファイルを、全部のページに使う", async (t) => {
  const { site, words, rows } = await blog(t);
  await words("市場\tイ'チバ");
  await run(site);
  assert.deepEqual((await rows("first"))[0], { ...agreed("市場の朝。", "イ'チバノ/ア'サ。"), words: [["市場", "イ'チバ"]] });
  assert.deepEqual((await rows("second"))[0], { ...agreed("市場へ。", "イ'チバエ。"), words: [["市場", "イ'チバ"]] });
});

test("サイトの publish は、1 文でも決まっていなければ、ページと文を並べて 1 を返し、何も書かない", async (t) => {
  const { site, dist, build, decided, save, voice } = await blog(t);
  assert.equal((await placed(site, voice)).code, 1);
  await decided();
  await save("second", [{ text: "市場へ。", by: "pending", candidates: { "chibi-yomi": "イ'チバエ。", mecari: "シジョーエ。" } }, agreed("終わり。", "オワリ。")]);
  const waiting = await placed(site, voice);
  assert.equal(waiting.code, 1);
  assert.match(waiting.output, /1 ページに 1 つ[^]*■ .*second.index\.html\n市場へ。\n +確認待ちです/);
  assert.doesNotMatch(waiting.output, /first/);
  await decided();
  await build({ first: `${FIRST}<p>次の文。</p>` });
  const unread = await placed(site, voice);
  assert.equal(unread.code, 1);
  assert.match(unread.output, /次の文。\n +まだ読んでいない/);
  assert.ok(!existsSync(join(dist, "yomifuda")) && !existsSync(join(dist, "blog/first.yomi.json")));
});

test("サイトの publish は、読みを readings の指す所に写し、声のファイルを 1 か所に置く", async (t) => {
  const { site, dist, at, decided, voice } = await blog(t);
  await decided();
  const { code, output } = await placed(site, voice);
  assert.equal(code, 0, output);
  for (const name of ["first", "second"]) assert.deepEqual(await readFile(join(dist, `blog/${name}.yomi.json`)), await readFile(at(`yomi/blog/${name}.yomi.json`)));
  assert.equal(await readFile(join(dist, "yomifuda", VOICE_PATH), "utf8"), "声");
  assert.match(output, /src="\/yomifuda\/yomifuda\.mjs"/);
});

test("base の付いたサイトと、相対の道筋や日本語の URL でも、置き場が合う", async (t) => {
  const { site, dist, build, decided, voice } = await blog(t, { base: "/my-blog", config: { base: "/my-blog" } });
  await decided();
  const { code, output } = await placed(site, voice);
  assert.equal(code, 0, output);
  assert.ok(existsSync(join(dist, "blog/first.yomi.json")));
  assert.match(output, /src="\/my-blog\/yomifuda\/yomifuda\.mjs"/);
  await build({ others: { "日記/散歩/index.html": html("読み.yomi.json", SECOND, "三"), "日記/海.html": html("/my-blog/%E6%B5%B7.yomi.json", SECOND, "四") } });
  const files = (await openSite(site)).map(({ readings, served }) => [readings.slice(site.readings.length + 1), served.slice(dist.length + 1)]);
  assert.deepEqual(files.map(([readings]) => readings).sort(), ["blog/first.yomi.json", "blog/second.yomi.json", "日記/散歩/読み.yomi.json", "海.yomi.json"].sort());
  for (const [readings, served] of files) assert.equal(readings, served);
});

test("使われていない読みのファイルを知らせ、新しい名前に上書きすれば、決めた読みを引き継ぐ", async (t) => {
  const { site, at, build, decided, rows } = await blog(t);
  await decided();
  await build({ name: "renamed" });
  assert.match((await run(site)).output, /どのページも使っていません。\n +\S*second\.yomi\.json\n/);
  await writeFile(at("yomi/blog/renamed.yomi.json"), await readFile(at("yomi/blog/second.yomi.json")));
  await rm(at("yomi/blog/second.yomi.json"));
  const { output } = await run(site);
  assert.doesNotMatch(output, /どのページも使っていません/);
  assert.deepEqual((await rows("renamed"))[0], writer("市場へ。", "シジョーエ。"));
});

test("サイトの review は、全部のページの文を出し、選んだページにだけ書き、語の読みは全部のページに効く", async (t) => {
  const { site, dist, at, dir, rows, voice } = await blog(t);
  await assert.rejects(reviewSite(site, { print() {}, voice }), /先に yomifuda check を/);
  await run(site);
  const { url, close } = await reviewSite(site, { print() {}, voice, load: async () => fakeReaders(KNOWN) });
  t.after(close);
  const post = async (path, body) => {
    const response = await fetch(`${url}api/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, ...await response.json() };
  };
  const { pages } = await (await fetch(`${url}api/state`)).json();
  assert.deepEqual(pages.map(({ title }) => title), ["一つ目", "二つ目"]);
  // 両方のページにある文は、選んだ方だけに書く。
  assert.equal((await post("decide", { page: pages[1].path, text: "終わり。", nth: 0, reading: "オワリ'。" })).status, 200);
  assert.deepEqual([(await rows("first"))[1], (await rows("second"))[1]], [agreed("終わり。", "オワリ。"), writer("終わり。", "オワリ'。")]);
  // 画面に出していないファイルは、開かない。
  await writeFile(at("other.html"), html("other.yomi.json", FIRST, "外"));
  for (const page of [undefined, at("other.html"), join(dist, "index.html"), join(dir, "yomifuda.config.json")]) {
    assert.equal((await post("decide", { page, text: "終わり。", nth: 0, reading: "オワリ'。" })).status, 400);
  }
  const added = await post("word", { word: "市場", reading: "イ'チバ" });
  assert.equal(added.status, 200, added.error);
  assert.deepEqual(added.pages.map(({ sentences }) => sentences[0].by), ["agreed", "agreed"]);
  assert.equal(await readFile(at("yomi/yomifuda.words.tsv"), "utf8"), "chibi-yomi-words 3\n市場\tイ'チバ\n");
});

test("サイトの中のページを 1 つだけ指しても、原稿の側の読みを使い、サイトの外のページは、これまでどおり隣の読みを使う", async (t) => {
  const { site, dist, at, dir, decided, rows, voice } = await blog(t);
  const quiet = { print() {}, warn() {}, voice };
  const first = join(dist, "blog/first/index.html"), other = at("other.html");
  assert.equal(siteOf(site, first), site);
  await check(first, { ...quiet, site, load: async () => fakeReaders(KNOWN) });
  assert.equal((await rows("first")).length, 2);
  assert.ok(!existsSync(at("yomi/blog/second.yomi.json")));
  const { close } = await review(first, { ...quiet, site });
  await close();
  await assert.rejects(publish(first, at("out"), { ...quiet, site }), /引数を付けずに yomifuda publish/);
  await decided();
  const lines = [], speaker = async () => { throw new Error("ここまで来れば、読みは決まっている"); };
  await assert.rejects(mp3(first, at("a.mp3"), { ...quiet, site, load: speaker, print: (line) => lines.push(line) }), /ここまで来れば/);

  await writeFile(other, html("other.yomi.json", FIRST, "外"));
  for (const path of [other, at("dist-old/index.html"), at("..dist/index.html")]) assert.equal(siteOf(site, path), null);
  await check(other, { ...quiet, site: siteOf(site, other), load: async () => fakeReaders(KNOWN) });
  assert.ok(existsSync(join(dir, "other.yomi.json")));
});

test("公開を止めるべきサイトの誤りは、理由を出して失敗にする", async (t) => {
  const { site, dist, build, put } = await blog(t);
  const fails = async (message, others) => {
    await build({ others });
    await assert.rejects(openSite(site), message);
  };
  await fails(/first.index\.html と .*same\.html が、同じ読みのファイル/, { "same.html": html("/blog/first.yomi.json", FIRST, "同じ") });
  await fails(/名前は \.yomi\.json/, { "x.html": html("/index.html", FIRST, "x") });
  await fails(/サイトの中の場所/, { "x.html": html("https://example.com/a.yomi.json", FIRST, "x") });
  await fails(/サイトの中の場所/, { "x.html": html("/..%2f..%2fa.yomi.json", FIRST, "x") });
  await fails(/readings がありません/, { "x.html": html("", FIRST, "x") });
  await fails(/src="\/js\/yomifuda\.mjs" は、publish が置く場所（\/yomifuda\/yomifuda\.mjs）/, { "x.html": html("/x.yomi.json", FIRST, "x", "/js/yomifuda.mjs") });
  await build({ others: { "blog/x.html": html("/x.yomi.json", FIRST, "x", "../yomifuda/yomifuda.mjs"), "y.html": html("/y.yomi.json", FIRST, "y", "https://example.com/yomifuda.mjs") } });
  assert.equal((await openSite(site)).length, 4);
  // base を書き忘れると、読みを違う所に置いてしまう。
  await assert.rejects(openSite((await blog(t, { base: "/my-blog" })).site), /base（いまは "\/"）を/);
  await rm(dist, { recursive: true });
  await assert.rejects(openSite(site), /先にサイトを作ってください/);
  await put(join(dist, "index.html"), "<!doctype html><p>&lt;yomifuda-player&gt;");
  await assert.rejects(openSite(site), /<yomifuda-player> のあるページがありません/);
  const { site: based } = await blog(t, { config: { base: "/my-blog/" } });
  await assert.rejects(openSite(based), /base（いまは "\/my-blog\/"）を/);
  const { site: bare, dist: pages, put: write } = await blog(t, { base: "/my-blog", config: { base: "/my-blog/" } });
  await write(join(pages, "x.html"), html("/x.yomi.json", FIRST, "x"));
  await assert.rejects(openSite(bare), /base（\/my-blog\/）で始まる/);
});

test("設定の誤りは、理由を出して失敗にし、設定が無ければ null", async (t) => {
  const dir = await temporary(t);
  assert.equal(await loadSite(dir), null);
  for (const [config, message] of [
    ["{", /JSON として読めません/], ["[]", /\{ \} の中/], ["null", /\{ \} の中/], [{ readings: "yomi" }, /"site" に/], [{ site: "dist" }, /"readings" に/],
    [{ site: "dist", readings: "yomi", reading: "x" }, /"reading" という項目/], [{ site: "dist", readings: "yomi", base: "blog" }, /"base" は \/ で/],
    [{ site: "dist", readings: "dist/yomi" }, /どちらも相手の中に/], [{ site: "dist", readings: "." }, /どちらも相手の中に/], [{ site: "dist", readings: "dist" }, /どちらも相手の中に/],
  ]) {
    await writeFile(join(dir, "yomifuda.config.json"), typeof config === "string" ? config : JSON.stringify(config));
    await assert.rejects(loadSite(dir), message);
  }
});

test("CLI は、設定のあるディレクトリでは引数を付けずにサイト全体を扱い、決まっていなければ publish が 1 で終わる", async (t) => {
  const { dir, decided, build } = await blog(t);
  const cli = (cwd, ...args) => new Promise((resolve) => {
    execFile(process.execPath, [fileURLToPath(new URL("../bin/yomifuda.mjs", import.meta.url)), ...args], { cwd },
             (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
  await decided();
  assert.match((await cli(dir, "check")).stdout, /2 ページの全 4 文、変わらない 4/);
  await build({ first: "<p>次の文。</p>" });
  const stopped = await cli(dir, "publish");
  assert.equal(stopped.code, 1);
  assert.match(stopped.stderr, /次の文。/);
  const without = await cli(await temporary(t), "publish");
  assert.equal(without.code, 2);
  assert.match(without.stderr, /yomifuda\.config\.json のあるディレクトリ/);
  assert.equal((await cli(dir, "mp3")).code, 2);
});
