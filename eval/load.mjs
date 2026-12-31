// デモの 3 本を本物の声で鳴らし、いつ何をどれだけ取りに行くかと、鳴り始めるまでの時間を測る。
//
//   node eval/load.mjs [--out <結果の置き場>]
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { cpus, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ARTICLES, serve, serveFiles } from "../demo/serve.mjs";
import { publish } from "../src/publish.mjs";

let playwright;
try {
  playwright = createRequire(import.meta.url)("playwright");
} catch {
  console.error("Playwright が無いので測れません。npm install --no-save playwright && npx playwright install chromium の後、もう一度実行してください。");
  process.exit(2);
}

const KINDS = [["読みのファイル", /\.yomi\.json$/], ["声のモデル", /\.gguf$/], ["wasm", /\.wasm$/], ["コード", /\.m?js$/], ["ページと見た目", /\.(html|css)$/]];
// 2 つの読み手のモデルと、それを動かす wasm とコード。
const READERS = /chibi[_-]yomi|mecari|words\.tsv/;
// これより小さい音は、鳴っていないとみなす（いちばん大きい音が 1）。
const SILENT = 0.01;

/** 配ったものを、種類ごとの数と大きさにする。 */
function sorted(files) {
  const out = Object.fromEntries(KINDS.map(([kind]) => [kind, { count: 0, bytes: 0 }]));
  for (const { path, bytes } of files) {
    const kind = KINDS.find(([, pattern]) => pattern.test(path))?.[0];
    if (!kind) throw new Error(`種類の分からないファイルを配りました: ${path}`);
    out[kind].count += 1;
    out[kind].bytes += bytes;
  }
  return out;
}

// ページの中で、鳴らした音と、要素の知らせの時刻を残す。
function record() {
  globalThis.sounds = [];
  globalThis.told = [];
  const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (when) {
    const samples = this.buffer.getChannelData(0);
    sounds.push({ when, seconds: this.buffer.duration, loudness: Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length) });
    return start.call(this, when);
  };
  addEventListener("DOMContentLoaded", () => {
    const player = document.querySelector("yomifuda-player");
    for (const name of ["playing", "ended", "sentence"]) player.addEventListener(name, () => told.push({ name, at: performance.now() }));
    player.shadowRoot.querySelector("button").addEventListener("click", () => { globalThis.pressed = performance.now(); }, true);
  });
}

/** 開いて、押して、`until` 番目の文が鳴り始めるまで（0 なら最後まで）待つ。 */
async function listen(context, url, files, until) {
  const page = await context.newPage(), requests = [];
  // サーバーが配ったものではなく、ブラウザーが出した要求を見る。worker の中からの要求も、よそへの要求も、失敗した要求も入る。
  const asked = (request) => requests.push(request.url());
  context.on("request", asked);
  await page.addInitScript(record);
  files.length = 0;
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  const before = files.splice(0);
  await page.getByRole("button", { name: "読み上げる" }).click();
  const button = page.locator("yomifuda-player").getByRole("button");
  const failed = button.filter({ hasText: "もう一度試す" }).waitFor({ timeout: 0 }).then(async () => {
    throw new Error(await page.getByRole("status").textContent());
  });
  const waited = (test, value) => Promise.race([failed, page.waitForFunction(test, value, { timeout: 120_000 })]);
  await waited(() => told.some(({ name }) => name === "playing"));
  const after = files.splice(0);
  await waited((count) => (count ? told.filter(({ name }) => name === "sentence").length >= count : told.at(-1).name === "ended"), until);
  const { sounds, told, pressed } = await page.evaluate(() => ({ sounds, told, pressed }));
  failed.catch(() => {});
  await page.close();
  context.off("request", asked);
  const outside = requests.filter((other) => new URL(other).origin !== new URL(url).origin), readers = requests.filter((other) => READERS.test(other));
  assert.ok(requests.some((other) => other.endsWith("chibi_tts_bg.wasm")), "worker の要求を数えられていません");
  assert.deepEqual([...outside, ...readers], [], `出してはいけない要求がありました: ${[...outside, ...readers].join(" ")}`);
  for (const { seconds, loudness } of sounds) assert.ok(seconds > 0.2 && loudness > SILENT, `鳴っていない音があります: ${seconds} 秒、大きさ ${loudness}`);
  return { before: sorted(before), pressed: sorted(after), seconds: (told.find(({ name }) => name === "playing").at - pressed) / 1000,
           sentences: told.filter(({ name }) => name === "sentence").length, sounds, requests: requests.length, outside: outside.length, readers: readers.length };
}

/** 決まった読みの短いページを作り、最後まで鳴らす。 */
async function toTheEnd(browser) {
  const dir = await mkdtemp(join(tmpdir(), "yomifuda-load-"));
  try {
    const rows = [["今日は晴れ。", "キョ'ーワ/ハレ'。"], ["散歩に行く。", "サンポニ/イク。"], ["終わり。", "オワリ。"]];
    await writeFile(join(dir, "page.html"), `<!doctype html><html lang="ja"><meta charset="utf-8"><title>短いページ</title><script type="module" src="yomifuda/yomifuda.mjs"></script>`
      + `<yomifuda-player for="article" readings="page.yomi.json" voice="shitora"></yomifuda-player><article id="article"><p>${rows.map(([text]) => text).join("")}</p></article></html>`);
    await writeFile(join(dir, "page.yomi.json"), JSON.stringify({ format: "yomifuda-readings 1", sentences: rows.map(([text, reading]) => ({ text, reading, by: "writer" })) }));
    assert.equal(await publish(join(dir, "page.html"), join(dir, "yomifuda"), { print() {} }), 0);
    const files = [], site = await serveFiles(dir + sep, { served: (path, bytes) => files.push({ path, bytes }) });
    const context = await browser.newContext();
    const result = await listen(context, `${site.url}page.html`, files, 0);
    await context.close();
    await site.close();
    assert.equal(result.sentences, rows.length);
    assert.equal(result.sounds.length, rows.length);
    return result;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function report({ machine, articles, end }) {
  const size = ({ count, bytes }) => (count ? `${(bytes / 1000).toFixed(1)} kB（${count}）` : "0");
  const total = (kinds) => size(Object.values(kinds).reduce((sum, { count, bytes }) => ({ count: sum.count + count, bytes: sum.bytes + bytes }), { count: 0, bytes: 0 }));
  const row = (label, cell) => `| ${label} | ${articles.map(cell).join(" | ")} |`;
  const kinds = (title, pick) => [row(`**${title}**`, () => ""), ...KINDS.map(([kind]) => row(kind, (a) => size(pick(a)[kind]))), row("合計", (a) => total(pick(a)))];
  const table = [
    row("", ({ name }) => name), `|---|${"---|".repeat(articles.length)}`,
    ...kinds("開いただけ（押す前）", ({ first }) => first.before), ...kinds("初めて押してから、鳴り始めるまで", ({ first }) => first.pressed),
    ...kinds("2 度目に開いて押したとき", ({ second }) => second.pressed),
    row("**押してから鳴り始めるまで**", () => ""), row("初めて", ({ first }) => `${first.seconds.toFixed(2)} 秒`), row("2 度目", ({ second }) => `${second.seconds.toFixed(2)} 秒`),
    row("**鳴り始めた後までに、ブラウザーが出した要求（2 度の合計）**", ({ first, second }) => first.requests + second.requests),
    row("そのうち、配信元の外へ", ({ first, second }) => first.outside + second.outside), row("そのうち、chibi-yomi と Mecari のモデルへ", ({ first, second }) => first.readers + second.readers),
  ].join("\n");
  const sounds = ({ sounds: all }) => all.map(({ seconds, loudness }) => `${seconds.toFixed(2)} 秒（${loudness.toFixed(3)}）`).join("、");
  return `# 読者のブラウザーが読み込む量と、鳴り始めるまでの時間\n\n${table}\n\n大きさは圧縮なしのファイルの大きさで、（）は数。1 kB は 1,000 バイト。同じ機械の中で配っているので、時間に回線の分は入っていない（${machine}）。`
    + `声のモデルは、初めて押したときにブラウザーにしまわれ、2 度目は取りに行かない。コードは、このデモの配信がキャッシュの指示を出さないので、毎回取りに行く。`
    + `コードの中の chibi-runtime/js/yomi.mjs は、chibi-tts のコードが import する 2 kB のコードで、読み手のモデルではない。外への要求か、読み手のモデルへの要求が 1 つでもあれば、この測定は失敗する。\n\n`
    + `## 本物の声で鳴ったこと\n\n鳴らした音の長さと、大きさ（二乗平均の平方根。${SILENT} より大きいことを確かめた）。\n\n`
    + articles.map((a) => `- ${a.name}: ${a.first.sentences} 文目が鳴り始めるまで。${sounds(a.first)}`).join("\n")
    + `\n- 3 文の短いページ: 最後まで鳴り、\`ended\` が出た。${sounds(end)}\n`;
}

const files = [];
let site, browser;
try {
  const { out } = parseArgs({ options: { out: { type: "string", default: fileURLToPath(new URL("results", import.meta.url)) } } }).values;
  site = await serve({ served: (path, bytes) => files.push({ path, bytes }) });
  browser = await playwright.chromium.launch();
  const lengths = await Promise.all(ARTICLES.map(async (name) => (await readFile(new URL(`../demo/${name}.yomi.json`, import.meta.url))).length));
  const shortest = ARTICLES[lengths.indexOf(Math.min(...lengths))];
  const articles = [];
  for (const name of ARTICLES) {
    const context = await browser.newContext();
    // いちばん短い記事では、文が進むことも見る。
    const first = await listen(context, `${site.url}${name}.html`, files, name === shortest ? 4 : 1);
    const second = await listen(context, `${site.url}${name}.html`, files, 1);
    await context.close();
    articles.push({ name, first, second });
  }
  const results = { machine: `${cpus()[0].model}、${cpus().length} コア、Chromium ${browser.version()}`, articles, end: await toTheEnd(browser) };
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "load.json"), `${JSON.stringify(results, null, 2)}\n`);
  await writeFile(join(out, "load.md"), report(results));
  console.log(report(results));
} catch (error) {
  console.error(`測れませんでした: ${error.message}`);
  process.exitCode = 2;
} finally {
  await browser?.close();
  await site?.close();
}
