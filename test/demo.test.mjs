import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseHTML } from "linkedom";
import { build } from "../demo/build.mjs";
import { ARTICLES, serveFiles } from "../demo/serve.mjs";
import { check } from "../src/check.mjs";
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

const PAGES = ["index", ...ARTICLES].map((name) => `${name}.html`);
const LICENSE = "https://creativecommons.org/licenses/by/4.0/";
// 記事ごとの、権利表示に要るもの。
const RIGHTS = {
  chawan: { says: [/寺田寅彦/, /保護期間が?満了/] },
  kubernetes: { says: [/Abdelkoddous Lhajouji/, /Takuya Hashimoto/, /The Kubernetes Authors/], license: LICENSE },
  opensource: { says: [/Open Source Guides authors/], license: LICENSE },
};

/** 偽の声で組み立てた公開物。{ paths, pages }。pages は、ページの名 -> document。 */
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
  return { paths, pages };
}

test("公開物には、読者に要るファイルだけがある", async (t) => {
  const { paths } = await built(t);
  const wanted = [...PAGES, "article.css", ...ARTICLES.map((name) => `${name}.yomi.json`), ...[...(await files()).keys(), VOICE_PATH].map((path) => `yomifuda/${path}`)];
  assert.deepEqual(paths, wanted.sort());
  // upload-pages-artifact は、ドットで始まる名のファイルを送らない。
  assert.deepEqual(paths.filter((path) => /(^|\/)\./.test(path)), []);
});

test("公開物のページの参照は、サイトの下の道筋に置いても、公開物の中のファイルに届く", async (t) => {
  const { paths, pages } = await built(t), base = "https://example.com/yomifuda-tts/";
  for (const [name, document] of pages) {
    const reached = [];
    for (const element of document.querySelectorAll("[href], [src], [readings]")) {
      for (const attribute of ["href", "src", "readings"].filter((key) => element.hasAttribute(key))) {
        const value = element.getAttribute(attribute), { origin, pathname, href } = new URL(value, base + name);
        // よそのページへのリンクはよい。読み込むものは、よそに置かない。
        if (origin !== new URL(base).origin && element.localName === "a") continue;
        const path = href.startsWith(base) ? decodeURIComponent(pathname.slice(new URL(base).pathname.length)) || "index.html" : null;
        assert.ok(paths.includes(path), `${name} の ${attribute}="${value}" が、公開物の中に届かない`);
        reached.push(path);
      }
    }
    const needed = name === "index.html" ? ARTICLES.map((article) => `${article}.html`) : ["yomifuda/yomifuda.mjs", name.replace(".html", ".yomi.json")];
    assert.deepEqual(["article.css", ...needed].filter((path) => !reached.includes(path)), [], `${name} から参照していない`);
  }
});

test("どのページにも、非公式の派生であることと、記事の権利表示がある", async (t) => {
  const { pages } = await built(t);
  const links = (element) => Array.from(element.querySelectorAll("a"), (a) => a.getAttribute("href"));
  for (const [name, document] of pages) {
    const footer = document.querySelector("footer");
    assert.ok(footer, `${name} にフッターが無い`);
    assert.match(footer.textContent, /非公式/, name);
    assert.match(footer.textContent, /Simulacra Inc\./, name);
    for (const url of ["https://github.com/simulacra-inc/chibi-tts", "https://github.com/B16B1RD/yomifuda-tts"]) assert.ok(links(footer).includes(url), `${name} のフッターに ${url} へのリンクが無い`);
    // トップでは、その記事へのリンクのある項目に、権利表示がある。
    const places = name === "index.html" ? ARTICLES.map((article) => [article, document.querySelector(`a[href="${article}.html"]`).closest("li")]) : [[name.replace(".html", ""), footer]];
    for (const [article, place] of places) {
      for (const pattern of RIGHTS[article].says) assert.match(place.textContent, pattern, `${name} の ${article}`);
      if (RIGHTS[article].license) assert.ok(links(place).includes(RIGHTS[article].license), `${name} の ${article} に、CC BY 4.0 へのリンクが無い`);
    }
  }
});
