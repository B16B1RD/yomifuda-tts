// 書き手の HTML と、その読みのファイル。読みのファイルは、ページの隣か、サイトの設定があれば原稿の側に置く。
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseHTML } from "linkedom";
import { VOICES } from "../web/model.mjs";
import { match, parse, serialize } from "../web/readings.mjs";
import { collect } from "../web/text.mjs";
import { Failure } from "./failure.mjs";

const USAGE = `<yomifuda-player for="記事の id" readings="article.yomi.json"></yomifuda-player>`;

/** 表示する道筋。いまの場所の下なら短く、外なら絶対の道筋で。 */
export function shown(path) {
  const short = relative(process.cwd(), path);
  return !short || short.startsWith("..") ? path : short;
}

function readingsPath(page, readings) {
  if (!readings) throw new Failure(`<yomifuda-player> に readings がありません。読みのファイルの場所を書いてください。\n${USAGE}`);
  const url = new URL(readings, pathToFileURL(page));
  if (url.protocol !== "file:" || /^[/\\]/.test(readings)) {
    throw new Failure(`readings="${readings}" は使えません。ページからの相対の道筋で書いてください（例: article.yomi.json）。`);
  }
  return fileURLToPath(url);
}

const ORIGIN = "http://localhost";
/** サイトのページに書いた参照の URL。 */
const siteUrl = (page, value, { dir, base }) => new URL(value, ORIGIN + base + relative(dir, page).split(sep).map(encodeURIComponent).join("/"));

/** ページが、publish の置く yomifuda.mjs を読み込むことを確かめる。base の書き忘れは、ここで分かる。外のサイトのものは見ない。 */
function checkScript(page, document, site) {
  for (const script of document.querySelectorAll("script[src]")) {
    const src = script.getAttribute("src");
    if (!/(^|\/)yomifuda\.mjs$/.test(src) || !URL.canParse(src, ORIGIN)) continue;
    const { origin, pathname } = siteUrl(page, src, site), right = `${site.base}yomifuda/yomifuda.mjs`;
    if (origin === ORIGIN && pathname !== right) {
      throw new Failure(`${shown(page)} の <script> の src="${src}" は、publish が置く場所（${right}）と違います。\n`
        + `yomifuda.config.json の base（いまは "${site.base}"）を、サイトを置く場所に合わせてください。https://example.com/my-blog/ に置くなら "/my-blog" です。`);
    }
  }
}

/**
 * サイトのページの、読みのファイルの場所 { readings: 原稿の側, served: 配る場所 }。readings の属性が指す URL の、サイトの中での道筋を、
 * 原稿の側の置き場でもそのまま使う。
 */
function siteReadings(page, readings, site) {
  const { dir, base, readings: root } = site;
  if (!readings) throw new Failure(`${shown(page)} の <yomifuda-player> に readings がありません。読みのファイルの URL を書いてください。\n${USAGE}`);
  const wrong = (reason) => { throw new Failure(`${shown(page)} の readings="${readings}" は使えません。${reason}`); };
  let path;
  try {
    const url = siteUrl(page, readings, site);
    if (url.origin !== ORIGIN) wrong("サイトの中の場所を書いてください。");
    if (!url.pathname.startsWith(base)) wrong(`サイトの base（${base}）で始まる場所を書いてください。base は yomifuda.config.json で変えられます。`);
    path = decodeURIComponent(url.pathname.slice(base.length));
  } catch (error) {
    if (error instanceof Failure) throw error;
    wrong("URL として読めません。");
  }
  // 名前が決まっていれば、使われなくなった読みを見つけられ、ほかのファイルを上書きすることもない。
  if (!path.endsWith(".yomi.json")) wrong("名前は .yomi.json で終わるものにしてください。");
  if (path.split(/[/\\]/).includes("..")) wrong("サイトの中の場所を書いてください。");
  return { readings: join(root, path), served: join(dir, path) };
}

/**
 * ページを読む。`site` は、サイトの設定（src/site.mjs）か null。
 * { page, title, sentences, voice, speed, pitch, readings: 読みのファイルの場所, served: それを配る場所, words: 語の読みのファイルの場所, entries: その行か null }
 */
export async function openPage(path, site = null) {
  const page = resolve(path);
  let html;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(page));
  } catch (error) {
    throw new Failure(error.code === "ENOENT" ? `ページがありません: ${path}` : `ページを UTF-8 の HTML として読めません: ${path}（${error.message}）`);
  }
  const { document } = parseHTML(html);
  const players = document.querySelectorAll("yomifuda-player");
  if (players.length !== 1) {
    throw new Failure(`${path} の <yomifuda-player> は ${players.length} 個です。ちょうど 1 つ置いてください。\n${USAGE}`);
  }
  const [player] = players;
  const id = player.getAttribute("for");
  const root = id && document.getElementById(id);
  if (!root) throw new Failure(`<yomifuda-player> の for="${id ?? ""}" の要素が ${path} にありません。読む範囲の id を書いてください。\n${USAGE}`);
  // 無い声のまま配ると、読者のページで初めて止まる。
  const voice = player.getAttribute("voice");
  if (voice !== null && !VOICES.includes(voice)) {
    throw new Failure(`${shown(page)} の <yomifuda-player> の voice="${voice}" という声はありません。${VOICES.join(" か ")} に書き換えてください。`);
  }
  if (site) checkScript(page, document, site);
  const written = player.getAttribute("readings");
  const { readings, served } = site ? siteReadings(page, written, site) : { readings: readingsPath(page, written) };
  const sentences = collect(root);
  if (!sentences.length) throw new Failure(`${path} の id="${id}" の中に、読む文がありません。`);
  let entries = null;
  if (existsSync(readings)) {
    try {
      entries = parse(await readFile(readings, "utf8"));
    } catch (error) {
      throw new Failure(`読みのファイルを使えません: ${shown(readings)}（${error.message}）\n直すか、消して check からやり直してください。`);
    }
  }
  return { page, title: document.title, sentences, voice, speed: player.getAttribute("speed"), pitch: player.getAttribute("pitch"),
           readings, served, words: site?.words ?? join(dirname(page), "yomifuda.words.tsv"), entries };
}

/** 文ごとの読みの行。無ければ null。 */
export const rowsOf = ({ sentences, entries }) => match(sentences, entries ?? []);

/** ページから見た、ファイルの相対の道筋。 */
export function fromPage({ page }, file) {
  const path = relative(dirname(page), file).split(sep).join("/");
  return path.startsWith(".") ? path : `./${path}`;
}

/** 途中で止まっても書きかけが残らないように、別の名前で書いてから置き換える。置き場のディレクトリが無ければ作る。 */
export async function replaceFile(path, content) {
  const part = `${path}.${process.pid}.part`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(part, content);
  await rename(part, path);
}

export const save = (readings, entries) => replaceFile(readings, serialize(entries));
