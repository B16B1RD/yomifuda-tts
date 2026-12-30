// サイト全体の設定（yomifuda.config.json）と、作られた HTML の中の、読み上げの付いたページ。
// 作られた HTML の置き場は、サイトを作り直すたびに空になるので、読みは原稿の側に置き、publish で配る場所に写す。
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { Failure } from "./failure.mjs";
import { openPage, shown } from "./page.mjs";

export const CONFIG = "yomifuda.config.json";
const EXAMPLE = `{ "site": "dist", "readings": "yomi" }`;
const inside = (dir, path) => {
  const way = relative(dir, path);
  return way !== ".." && !way.startsWith(`..${sep}`) && resolve(dir, way) === resolve(path);
};
const slashed = (path) => path.split(sep).join("/");

/**
 * `dir` の設定を読む。無ければ null。
 * { dir: 作られた HTML の置き場, base: サイトの URL の道筋（/ で終わる）, readings: 原稿の側の読みの置き場, words: 語の読みのファイル }
 */
export async function loadSite(dir = process.cwd()) {
  const file = join(dir, CONFIG);
  if (!existsSync(file)) return null;
  const fail = (reason) => { throw new Failure(`${shown(file)} を使えません。${reason}\n例: ${EXAMPLE}`); };
  let config;
  try {
    config = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    fail(`JSON として読めません（${error.message}）。`);
  }
  if (typeof config !== "object" || config === null || Array.isArray(config)) fail("{ } の中に書いてください。");
  const { site, readings, base = "/", ...others } = config;
  const [other] = Object.keys(others);
  if (other !== undefined) fail(`"${other}" という項目はありません。書けるのは site・readings・base です。`);
  for (const [name, value] of Object.entries({ site, readings, base })) {
    if (typeof value !== "string" || !value) fail(`"${name}" に文字列を書いてください。`);
  }
  if (!base.startsWith("/") || /[?#]/.test(base)) fail(`"base" は / で始まる道筋にしてください（例: "/my-blog"）。`);
  const from = resolve(dir, site), to = resolve(dir, readings);
  if (inside(from, to) || inside(to, from)) {
    fail(`"site" と "readings" は、どちらも相手の中に置けません。site の中のファイルは、サイトを作り直すと消えます。`);
  }
  return { dir: from, base: new URL(base.endsWith("/") ? base : `${base}/`, "http://localhost").pathname, readings: to, words: join(to, "yomifuda.words.tsv") };
}

/** `path` がサイトのページなら `site`。違えば null（ページの隣の読みのファイルを使う）。 */
export const siteOf = (site, path) => (site && inside(site.dir, resolve(path)) ? site : null);

/** サイトの中のファイルの URL の道筋。 */
export const urlOf = (site, file) => site.base + slashed(relative(site.dir, file)).split("/").map(encodeURIComponent).join("/");

/** `dir` の下の、`end` で終わる名前のファイル。 */
async function filesUnder(dir, end) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile() && entry.name.endsWith(end)).map((entry) => join(entry.parentPath, entry.name)).sort();
}

/** 読み上げの付いたページを全部開く。1 つも無いときは、確かめたつもりで公開しないように、失敗にする。 */
export async function openSite(site) {
  if (!existsSync(site.dir)) throw new Failure(`${shown(site.dir)} がありません。先にサイトを作ってください（Astro なら npx astro build）。`);
  const pages = [], owners = new Map();
  for (const file of await filesUnder(site.dir, ".html")) {
    if (!/<yomifuda-player[\s>]/i.test(await readFile(file, "utf8"))) continue;
    const page = await openPage(file, site), owner = owners.get(page.readings);
    if (owner) {
      throw new Failure(`${shown(owner)} と ${shown(file)} が、同じ読みのファイル ${shown(page.readings)} を使っています。\n`
        + "readings は、ページごとに違うものにしてください。");
    }
    owners.set(page.readings, file);
    pages.push(page);
  }
  if (!pages.length) throw new Failure(`${shown(site.dir)} に、<yomifuda-player> のあるページがありません。`);
  return pages;
}

/** 原稿の側にあって、どのページも使っていない読みのファイル。 */
export async function unusedReadings(site, pages) {
  const used = new Set(pages.map(({ readings }) => readings));
  return existsSync(site.readings) ? (await filesUnder(site.readings, ".yomi.json")).filter((file) => !used.has(file)) : [];
}
