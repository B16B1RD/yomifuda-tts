import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { layer1 } from "chibi-runtime/tts";
import { parseHTML } from "linkedom";
import catalog from "../node_modules/chibi-runtime/js/catalog.mjs";
import { build, VIDEO } from "../demo/build.mjs";
import { ARTICLES, serveFiles } from "../demo/serve.mjs";
import { check } from "../src/check.mjs";
import { readingError } from "../web/readings.mjs";
import { files, publish, VOICE_PATH } from "../src/publish.mjs";
import { temporary } from "./fake.mjs";

test("デモの 3 本は、読みがすべて決まっていて、モデル無しで確かめて配れる", async (t) => {
  const dir = await temporary(t), voice = join(dir, "voice.gguf");
  await writeFile(voice, "声");
  for (const name of ARTICLES) {
    const page = fileURLToPath(new URL(`../demo/${name}.html`, import.meta.url)), lines = [];
    await check(page, { load() { throw new Error("モデルを読み込もうとした"); }, print: (line) => lines.push(line) });
    assert.match(lines[0], /一致 0、確認待ち 0$/, name);
    assert.equal(await publish(page, join(dir, "yomifuda"), { voice: async () => voice, print() {} }), 0);
  }
});

test("デモの配信は、置き場の中のファイルだけを、動く種類で配る", async (t) => {
  const dir = await temporary(t), root = join(dir, "demo") + sep;
  await mkdir(root);
  await writeFile(join(dir, "secret.txt"), "外");
  await writeFile(`${root}index.html`, "中");
  await writeFile(`${root}a.wasm`, "");
  const { url, close } = await serveFiles(root);
  t.after(close);
  const index = await fetch(url);
  assert.equal(await index.text(), "中");
  assert.match(index.headers.get("content-type"), /^text\/html; charset=utf-8/);
  assert.equal((await fetch(`${url}a.wasm`)).headers.get("content-type"), "application/wasm");
  for (const path of ["..%2fsecret.txt", "%2e%2e/secret.txt", "none.html", "%E3"]) assert.equal((await fetch(url + path)).status, 404, path);
});

test("デモの配信は、動画の途中へ移れるように、求められた範囲だけを返す", async (t) => {
  const root = await temporary(t) + sep;
  await writeFile(`${root}a.mp4`, "0123456789");
  const { url, close } = await serveFiles(root);
  t.after(close);
  const get = (range) => fetch(`${url}a.mp4`, { headers: range ? { Range: range } : {} });
  for (const [range, status, content, text] of [[null, 200, null, "0123456789"], ["bytes=4-", 206, "bytes 4-9/10", "456789"], ["bytes=2-3", 206, "bytes 2-3/10", "23"],
    ["bytes=8-99", 206, "bytes 8-9/10", "89"], ["bytes=10-", 416, "bytes */10", ""]]) {
    const response = await get(range);
    assert.deepEqual([response.status, response.headers.get("content-range"), await response.text()], [status, content, text], range);
  }
});

const PAGES = ["index", "video", ...ARTICLES].map((name) => `${name}.html`);
const LICENSE = "https://creativecommons.org/licenses/by/4.0";
// 記事ごとの、権利表示に要るもの。says と credits は、空白を除いた文と照らす。credits は、記事のページにだけある。リンクは、この URL で始まればよい。
const RIGHTS = {
  chawan: { says: [/寺田寅彦/, /保護期間[がは]?満了/], credits: [/日本の名随筆/, /砂場清隆/, /田中敬三/], links: [], source: "https://www.aozora.gr.jp" },
  kubernetes: { says: [/AbdelkoddousLhajouji/, /TakuyaHashimoto/, /TheKubernetesAuthors/], links: [LICENSE], source: "https://kubernetes.io/ja/blog/2025/10/20/seven-kubernetes-pitfalls-and-how-to-avoid" },
  opensource: { says: [/OpenSourceGuidesauthors/], links: [LICENSE], source: "https://opensource.guide/ja/finding-users" },
};
// 変えた点の表示。HTML にしたことと、読み上げを足したこと。
const CHANGES = [/HTML(に|化|へ)/, /足し|加え|追加/];
const plain = (element) => element.textContent.replace(/\s/g, "");

const BASE = "https://example.com/yomifuda-tts/";
/** ページ `name` に書いた参照の、公開物の中の道筋。サイトの外なら null。 */
function inside(name, value) {
  const { href, pathname } = new URL(value, BASE + name);
  return href.startsWith(BASE) ? decodeURIComponent(pathname.slice(new URL(BASE).pathname.length)) || "index.html" : null;
}

/** 偽の声で組み立てた公開物。{ out, paths, pages }。pages は、ページの名 -> document。 */
async function built(t) {
  const dir = await temporary(t), out = join(dir, "site"), voice = join(dir, "voice.gguf");
  await writeFile(voice, "声");
  await mkdir(out);
  await writeFile(join(out, "old.html"), "前に作ったもの");
  await build(out, { voice: async () => voice });
  const entries = await readdir(out, { recursive: true, withFileTypes: true });
  const paths = entries.filter((entry) => entry.isFile()).map((entry) => relative(out, join(entry.parentPath, entry.name)).split(sep).join("/")).sort();
  const pages = new Map();
  for (const name of PAGES) pages.set(name, parseHTML(await readFile(join(out, name), "utf8")).document);
  return { out, paths, pages };
}

test("公開物には、読者に要るファイルだけがある", async (t) => {
  const { out, paths } = await built(t);
  const wanted = [...PAGES, "article.css", "compare.mjs", "voice.mjs", ...VIDEO.filter((name) => !PAGES.includes(name)), ...ARTICLES.map((name) => `${name}.yomi.json`), ...[...(await files()).keys(), VOICE_PATH].map((path) => `yomifuda/${path}`)];
  assert.deepEqual(paths, wanted.sort());
  // upload-pages-artifact は、ドットで始まる名のファイルを送らない。
  assert.deepEqual(paths.filter((path) => /(^|\/)\./.test(path)), []);
  // 読みのファイルの中身は、その記事のもの。
  for (const name of ARTICLES.map((article) => `${article}.yomi.json`)) {
    assert.ok((await readFile(join(out, name))).equals(await readFile(new URL(`../demo/${name}`, import.meta.url))), `${name} の中身が、demo/ のものと違う`);
  }
});

test("公開物のページの参照は、サイトの下の道筋に置いても、公開物の中のファイルに届く", async (t) => {
  const { paths, pages } = await built(t);
  for (const [name, document] of pages) {
    const reached = [];
    for (const element of document.querySelectorAll("[href], [src], [readings]")) {
      for (const attribute of ["href", "src", "poster", "readings"].filter((key) => element.hasAttribute(key))) {
        const value = element.getAttribute(attribute), { origin, protocol } = new URL(value, BASE + name);
        // よそのページへのリンクと canonical はよい。読み込むものは、よそに置かない。data: は、何も取りに行かない。
        if (protocol === "data:" || element.matches('link[rel="canonical"]') || (origin !== new URL(BASE).origin && element.localName === "a")) continue;
        const path = inside(name, value);
        assert.ok(paths.includes(path), `${name} の ${attribute}="${value}" が、公開物の中に届かない`);
        reached.push({ element, path });
      }
    }
    // 読み上げは、module の script と、記事の読みを指す yomifuda-player で動く。声と高さと速さの欄は voice.mjs で、トップの聴き比べは compare.mjs で動く。
    const needed = name === "index.html" ? [['script[type="module"]', "compare.mjs"], ...ARTICLES.map((article) => ["a", `${article}.html`]), ["a", "video.html"]]
      : name === "video.html" ? [["video", "video.mp4"], ["video", "video.jpg"], ["track", "video.vtt"]]
      : [['script[type="module"]', "yomifuda/yomifuda.mjs"], ['script[type="module"]', "voice.mjs"], ["yomifuda-player", name.replace(".html", ".yomi.json")]];
    for (const [selector, path] of [["link", "article.css"], ...needed]) {
      assert.ok(reached.some((to) => to.path === path && to.element.matches(selector)), `${name} の ${selector} から、${path} を参照していない`);
    }
  }
});

test("どのページにも、非公式の派生であることと、記事の権利表示がある", async (t) => {
  const { pages } = await built(t);
  const links = (element) => Array.from(element.querySelectorAll("a[href]"), (a) => a.getAttribute("href"));
  for (const [name, document] of pages) {
    const footer = document.querySelector("footer"), top = name === "index.html";
    assert.ok(footer, `${name} にフッターが無い`);
    assert.match(plain(footer), /非公式/, name);
    assert.match(plain(footer), /SimulacraInc\./, name);
    for (const url of ["https://github.com/simulacra-inc/chibi-tts", "https://github.com/B16B1RD/yomifuda-tts"]) assert.ok(links(footer).some((href) => href.startsWith(url)), `${name} のフッターに ${url} へのリンクが無い`);
    for (const article of top ? ARTICLES : name === "video.html" ? [] : [name.replace(".html", "")]) {
      const { says, credits = [], links: urls, source } = RIGHTS[article];
      // トップでは、その記事へのリンクのある項目に、権利表示がある。元の記事と変えた点は、記事のページにだけある。
      const place = top ? Array.from(document.querySelectorAll("li")).find((item) => links(item).some((href) => inside(name, href) === `${article}.html`)) : footer;
      assert.ok(place, `${name} に、${article}.html へのリンクのある項目が無い`);
      for (const pattern of top ? says : [...says, ...credits, ...CHANGES]) assert.match(plain(place), pattern, `${name} の ${article}`);
      for (const url of top ? urls : [...urls, source]) assert.ok(links(place).some((href) => href.startsWith(url)), `${name} の ${article} に、${url} へのリンクが無い`);
    }
  }
});

test("トップに書いた声のモデルの大きさは、取りに行くファイルと同じ", async (t) => {
  const { pages } = await built(t), { files: models } = catalog.models.find((model) => model.name === "chibi-tts");
  const size = models.filter(({ type }) => type === "int4").reduce((sum, file) => sum + file.size, 0);
  assert.match(plain(pages.get("index.html").body), new RegExp(`(?<![\\d.])${(size / 1e6).toFixed(1).replace(".", "\\.")}MB`));
});

test("トップの聴き比べは、同じ文の 3 つの読みで、ルビと声に渡す読みがそろっている", async (t) => {
  const { pages } = await built(t), rows = Array.from(pages.get("index.html").querySelectorAll(".compare li"));
  // 音は、書き方の違い（オとヲ、伸ばす音）をそろえて比べる。
  const kana = (text) => text.replace(/[ァ-ヴ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/['/_。]/g, "").replaceAll("を", "お").replaceAll("ょー", "ょう");
  const seen = rows.map((row) => {
    const reading = row.querySelector("button").getAttribute("data-reading"), line = row.querySelector(".line");
    assert.equal(readingError(reading, layer1), undefined, reading);
    const rubies = Array.from(line.querySelectorAll("ruby"), (ruby) => [ruby.querySelector("rt").textContent, ruby.getAttribute("class")]);
    for (const [ruby] of rubies) assert.ok(kana(reading).includes(ruby), `${reading} に ${ruby} が無い`);
    line.querySelectorAll("rt").forEach((rt) => rt.remove());
    assert.equal(line.textContent, "人気のない道を歩いて、市場へ行きました。");
    return rubies;
  });
  const [ninki, hitoke, ichiba, shijo] = [["にんき", "wrong"], ["ひとけ", "right"], ["いちば", "right"], ["しじょう", "wrong"]];
  assert.deepEqual(seen, [[ninki, ichiba], [hitoke, shijo], [hitoke, ichiba]]);
});
