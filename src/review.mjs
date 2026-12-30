// yomifuda review: 確認待ちの文の読みを決める画面を、このパソコンの中だけに出す。
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { layer1 } from "chibi-runtime/tts";
import { byText, readingError, tidy } from "../web/readings.mjs";
import { checkPage, checkPages } from "./check.mjs";
import { Failure } from "./failure.mjs";
import { loadReaders, voiceModel } from "./models.mjs";
import { openPage, rowsOf, save, shown } from "./page.mjs";
import { files, VOICE_PATH } from "./publish.mjs";
import { differences } from "./reading.mjs";
import { openSite } from "./site.mjs";
import { saveWord, wordError } from "./words.mjs";

const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".json": "application/json" };
const screen = (name) => fileURLToPath(new URL(`review/${name}`, import.meta.url));

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** 2 つの候補を、もう一方と音の違う所が分かる形にする。読めなかった候補は null。 */
function shownCandidates({ mecari, "chibi-yomi": yomi }) {
  const whole = (reading) => [{ text: reading, differs: false }];
  const [a, b] = mecari === null || yomi === null ? [whole(mecari), whole(yomi)] : differences(mecari, yomi);
  return { mecari: mecari === null ? null : { reading: mecari, parts: a }, "chibi-yomi": yomi === null ? null : { reading: yomi, parts: b } };
}

/** 画面に出す 1 ページ分。`path` は、decide に返してもらう、ページの名前。 */
function stateOf(page) {
  const rows = rowsOf(page), seen = new Map();
  return {
    path: page.page, title: page.title || shown(page.page), voice: page.voice, speed: page.speed, pitch: page.pitch,
    sentences: page.sentences.map(({ text }, i) => {
      const nth = seen.get(text) ?? 0;
      seen.set(text, nth + 1);
      const { by = null, reading, candidates, previous } = rows[i] ?? {};
      return { text, nth, by, reading, previous, candidates: candidates && shownCandidates(candidates) };
    }),
  };
}

/** `text` の `nth` 番目の行だけを、書き手の読みにする。画面を開いた後にページやファイルが変わっていたら、書かない。 */
async function decide({ known, site }, { page: path, text, nth, reading: written }) {
  // 画面に出したページのほかは、開きも書きもしない。
  if (!known.has(path)) throw new Refused(400, "このページは、画面に出ていません。画面を読み込み直してください。");
  if (typeof text !== "string" || !Number.isInteger(nth) || typeof written !== "string") throw new Refused(400, "text・nth・reading が要ります。");
  const reading = tidy(written);
  const error = readingError(reading, layer1);
  if (error) throw new Refused(422, error);
  const page = await openPage(path, site);
  const entries = page.entries ?? [];
  const rows = byText(entries).get(text) ?? [];
  if (!rows[nth] || rows.length !== byText(page.sentences).get(text)?.length) {
    throw new Refused(409, `この文は、画面を開いた後に変わりました。yomifuda check ${site ? "" : `${shown(page.page)} `}をやり直してから、画面を読み込み直してください。`);
  }
  await save(page.readings, entries.map((entry) => (entry === rows[nth] ? { text, reading, by: "writer" } : entry)));
  return { reading };
}

/** 語の読みを書き足し、その語のある文と確認待ちの文を読み直す。新しい画面の中身と、check の知らせを返す。 */
async function addWord(target, { word: written, reading: kana }, load) {
  if (typeof written !== "string" || typeof kana !== "string") throw new Refused(400, "word・reading が要ります。");
  const word = written.normalize("NFKC").trim(), reading = tidy(kana);
  const error = wordError(word, reading);
  if (error) throw new Refused(422, error);
  const [page] = await target.open();
  await saveWord(page, word, reading);
  let results;
  try {
    // 画面を開いた後にページの文を消していれば、ここで、決めた読みが外れることがある。
    results = await target.check(load);
  } catch (failure) {
    throw new Refused(500, `語は足しましたが、読み直せませんでした。${failure.message}`);
  }
  return { ...await target.state(), notice: results.map(({ notice }) => notice).filter(Boolean).join("\n") };
}

/** 確認の相手。`open` は、いまのページを全部開く。`check` は、その読みのファイルを作り直す。 */
function targetOf(site, open, check) {
  const target = { site, open, check, known: new Set() };
  target.state = async () => {
    const pages = (await open()).map(stateOf);
    for (const { path } of pages) target.known.add(path);
    return { pages };
  };
  return target;
}

/** 1 つのページの確認画面を出し、{ url, close } を返す。 */
export async function review(path, { site = null, ...options } = {}) {
  const page = await openPage(path, site);
  if (!page.entries) throw new Failure(`読みのファイルがありません: ${shown(page.readings)}\n先に yomifuda check ${shown(page.page)} を実行してください。`);
  return show(targetOf(site, async () => [await openPage(path, site)], async (load) => [await checkPage(path, { load, site })]), options);
}

/** サイトの全部のページの確認画面を出し、{ url, close } を返す。 */
export async function reviewSite(site, options = {}) {
  if (!(await openSite(site)).some(({ entries }) => entries)) throw new Failure(`読みのファイルがありません: ${shown(site.readings)}\n先に yomifuda check を実行してください。`);
  return show(targetOf(site, () => openSite(site), (load) => checkPages(site, { load })), options);
}

/** 確認画面を出す。`voice` は声のモデルの場所を、`load` は 2 つの読み手を返す。 */
async function show(target, { voice = voiceModel, load = loadReaders, print = console.log }) {
  await target.state();
  const assets = await files();
  const statics = new Map([["/", screen("index.html")], ["/review.mjs", screen("review.mjs")], ["/review.css", screen("review.css")],
                           ...Array.from(assets, ([to, from]) => [`/yomifuda/${to}`, from])]);
  let hosts;
  // 続けて決めたときに、前の書き込みを読み落とさないように、1 つずつ書く。
  let writing = Promise.resolve();
  // 2 つの読み手は、初めて語を足したときに読み込んで、使い回す。
  let readers = null;
  const loadOnce = async () => (readers ??= await load());
  const posts = { "/api/decide": (body) => decide(target, body), "/api/word": (body) => addWord(target, body, loadOnce) };

  async function answer(request) {
    // ほかのサイトのページが、名前の解決を差し替えて（DNS rebinding）ここを読み書きするのを防ぐ。
    if (!hosts.includes(request.headers.host)) throw new Refused(403, "この宛先への要求は受け付けません。");
    const { pathname } = new URL(request.url, "http://localhost");
    if (request.method === "POST" && Object.hasOwn(posts, pathname)) {
      // application/json の POST は、ほかのサイトのページからは許しなしに送れない。
      if (!/^application\/json\s*(;|$)/i.test(request.headers["content-type"] ?? "")) throw new Refused(415, "application/json で送ってください。");
      let body;
      try {
        body = JSON.parse(Buffer.concat(await request.toArray()).toString("utf8")) ?? {};
      } catch {
        throw new Refused(400, "JSON として読めません。");
      }
      const done = writing.then(() => posts[pathname](body));
      writing = done.catch(() => {});
      return { type: ".json", body: JSON.stringify(await done) };
    }
    if (request.method !== "GET") throw new Refused(405, "この操作はありません。");
    if (pathname === "/api/state") return { type: ".json", body: JSON.stringify(await target.state()) };
    const file = pathname === `/yomifuda/${VOICE_PATH}` ? await voice() : statics.get(pathname);
    if (!file) throw new Refused(404, "ありません。");
    return { type: extname(file), body: await readFile(file) };
  }

  const server = createServer(async (request, response) => {
    const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "frame-ancestors 'none'" };
    try {
      const { type, body } = await answer(request);
      response.writeHead(200, { ...headers, "Content-Type": TYPES[type] ?? "application/octet-stream", "Content-Length": Buffer.byteLength(body) }).end(body);
    } catch (error) {
      if (!(error instanceof Refused)) console.error(error.message);
      response.writeHead(error.status ?? 500, { ...headers, "Content-Type": TYPES[".json"] }).end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise((done, failed) => server.once("error", failed).listen(0, "127.0.0.1", done));
  const { port } = server.address();
  hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const url = `http://127.0.0.1:${port}/`;
  print(`確認画面: ${url}\nブラウザーで開いてください。終わったら Ctrl+C で止めます。`);
  return { url, close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }) };
}
