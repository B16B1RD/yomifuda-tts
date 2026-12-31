// 読者のページと確認画面を、本物のブラウザーで押して確かめる。声は偽の worker が、短い音で代わりをする。
//   [TEST_BROWSER=firefox か webkit] npm run test:browser [-- <画面の写しの置き場>]
// 省くと Chromium。webkit は Playwright が組み立てた WebKit で、Safari そのものではない。
// firefox は音の出口が無いと鳴り始めず、時間切れになる。Linux の webkit は、PulseAudio の仮の出口（module-null-sink）につなぐと
// 音の時計がときどき止まって落ちるので、そのときは PULSE_SERVER=/nonexistent を付けて外す。
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, resolve, sep } from "node:path";
import { after, before, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { build } from "../demo/build.mjs";
import { ARTICLES, serveFiles } from "../demo/serve.mjs";
import { check, checkSite } from "../src/check.mjs";
import { publish, VOICE_PATH } from "../src/publish.mjs";
import { review, reviewSite } from "../src/review.mjs";
import { loadSite } from "../src/site.mjs";
import { collect } from "../web/text.mjs";
import { fakeReaders, site, temporary } from "./fake.mjs";

const BROWSER = process.env.TEST_BROWSER || "chromium";
if (!["chromium", "firefox", "webkit"].includes(BROWSER)) {
  console.error(`TEST_BROWSER="${BROWSER}" は使えません。chromium、firefox、webkit のどれかにしてください。`);
  process.exit(2);
}
let playwright;
try {
  playwright = createRequire(import.meta.url)("playwright");
} catch {
  console.error(`Playwright が無いので、ブラウザーのテストを流せません。npm install --no-save playwright && npx playwright install ${BROWSER} の後、もう一度実行してください。`);
  process.exit(2);
}

const FAKE_WORKER = `
onmessage = ({ data: { id, type, reading } }) => {
  if (type === "load") {
    postMessage({ type: "progress", fraction: 0.5 });
    return setTimeout(() => postMessage({ id, result: { voices: ["yamato", "shitora"] } }), 150);
  }
  const audio = Float32Array.from({ length: 24000 * 0.4 }, (_, i) => 0.1 * Math.sin(i / 10));
  postMessage({ id, result: { audio, sampleRate: 24000 } });
};`;
// 本物の worker.mjs に、重みの要らない声を渡す。音の長さで速さが、大きさで声と高さが分かる。
const FAKE_RUNTIME = `
export { layer1 } from "./layer1.mjs";
export const limitPeak = () => {};
const LOUDNESS = { yamato: 0.1, shitora: 0.2 };
export const load = async () => ({
  voices: Object.keys(LOUDNESS), maxTokens: 512, sampleRate: 24000, utterances: (reading) => [reading],
  synthesizer: { synthesize: (reading, _, voice, speed, shift) => new Float32Array(24000 * 0.4 / speed).fill(LOUDNESS[voice] * Math.exp(shift)) },
  synthesize(reading, { voice, speed }) { return this.synthesizer.synthesize(reading, null, voice, speed, 0); },
});`;
const ARTICLE = `<h1>人気の道</h1><p>今日は<a href="#x">晴<em>れ</em></a>。<ruby>東<rt>ひがし</rt></ruby>へ
行く。</p><p>まだ確かめていない文。</p><div style="height: 1500px"></div><p id="far">終わり。</p>`;
const ROWS = [
  { text: "人気の道", reading: "ニンキノ/ミチ。", by: "agreed" }, { text: "今日は晴れ。", reading: "キョ'ーワ/ハレ'。", by: "agreed" },
  { text: "東へ 行く。", reading: "ヒガシエ/イク。", by: "writer" },
  { text: "まだ確かめていない文。", by: "pending", candidates: { "chibi-yomi": "ア。", mecari: "イ。" } }, { text: "終わり。", reading: "オワリ。", by: "agreed" },
];
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };

// ほとんどが音の鳴り終わりを待つ時間なので、集めておいて、最後に並べて流す。
const tests = [], test = (...given) => tests.push(given);

let browser;
before(async () => { browser = await playwright[BROWSER].launch(); });
after(() => browser?.close());

const FAKE_FETCH = "export const fetchChecked = async () => null;";
/** 置いた chibi-runtime の tts.mjs を `runtime` に替え、偽の声のモデルを確かめずに受け取らせる。 */
async function fakeRuntime(out, runtime) {
  await writeFile(join(out, "chibi-runtime/js/tts.mjs"), runtime);
  await writeFile(join(out, "chibi-runtime/js/fetch.mjs"), FAKE_FETCH);
}

/** 配ったページを出し、要求の道筋を残す。`worker` は worker.mjs を、`runtime` は chibi-runtime の tts.mjs を差し替える。 */
async function serve(t, { worker = FAKE_WORKER, runtime = null, rows = ROWS } = {}) {
  const place = await site(t, ARTICLE), requests = [];
  await place.save(ROWS.map((row) => ({ ...row, reading: row.reading ?? "ア。", by: "writer" })));
  const voice = join(place.dir, "voice.gguf");
  await writeFile(voice, "偽の声");
  assert.equal(await publish(place.page, join(place.dir, "yomifuda"), { voice: async () => voice, print() {} }), 0);
  await place.save(rows);
  if (worker) await writeFile(join(place.dir, "yomifuda/worker.mjs"), worker);
  if (runtime) await fakeRuntime(join(place.dir, "yomifuda"), runtime);
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    requests.push(pathname);
    const body = await readFile(join(place.dir, pathname)).catch(() => null);
    response.writeHead(body ? 200 : 404, { "Content-Type": TYPES[extname(pathname)] ?? "application/octet-stream" }).end(body);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return { ...place, requests, url: `http://127.0.0.1:${server.address().port}/page.html` };
}

async function open(t, url, options = {}) {
  const context = await browser.newContext({ viewport: { width: 900, height: 600 }, ...options });
  const page = await context.newPage(), errors = [];
  // ページの中で受け止められなかったエラーは、そのテストの失敗にする。
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  page.warnings = [];
  // サーバーに届いたものではなく、ブラウザーが出したものを数える。よそへの要求も、失敗した要求も入る。
  page.requests = [];
  context.on("request", (request) => page.requests.push(request.url()));
  page.on("console", (message) => { if (message.type() === "warning") page.warnings.push(message.text()); });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(url);
  await page.evaluate(() => {
    globalThis.events = [];
    const player = document.querySelector("yomifuda-player");
    for (const name of ["playing", "paused", "ended", "sentence"]) player?.addEventListener(name, ({ detail }) => events.push(detail ? `${detail.index} ${detail.text}` : name));
  });
  return page;
}
const events = (page) => page.evaluate(() => globalThis.events);
const until = (page, name) => page.waitForFunction((wanted) => globalThis.events.includes(wanted), name);

test("押すまで何も取りに行かず、押すと確かめた文だけを順に読み、記事の DOM を変えない", async (t) => {
  const { url, requests } = await serve(t);
  const page = await open(t, url, { reducedMotion: "reduce" });
  await page.waitForLoadState("networkidle");
  const lazy = (path) => /yomi\.json|worker|chibi-runtime|models/.test(path);
  assert.deepEqual(requests.filter(lazy), []);
  const before = await page.locator("article").evaluate((node) => node.outerHTML);

  await page.getByRole("button", { name: "読み上げる" }).click();
  // 最後の文が鳴っている短い間に、まとめて見る。
  const last = await page.waitForFunction(() => {
    if (!globalThis.events.includes("4 終わり。")) return null;
    const { top, bottom } = document.getElementById("far").getBoundingClientRect();
    return { button: document.querySelector("yomifuda-player").shadowRoot.querySelector("button").textContent,
             inView: top >= 0 && bottom <= innerHeight, marked: Array.from(CSS.highlights.get("yomifuda") ?? [], String) };
  });
  // 画面の外にあった最後の文が、見える所に来ている。
  assert.deepEqual(await last.jsonValue(), { button: "一時停止", inView: true, marked: ["終わり。"] });
  await until(page, "ended");
  assert.deepEqual(await events(page), ["playing", "0 人気の道", "1 今日は晴れ。", "2 東へ 行く。", "4 終わり。", "ended"]);
  assert.equal(await page.getByRole("button").textContent(), "もう一度読み上げる");
  assert.equal(await page.evaluate(() => CSS.highlights.has("yomifuda")), false);
  assert.equal(await page.locator("article").evaluate((node) => node.outerHTML), before);
  assert.match(await page.locator("yomifuda-player").evaluate((node) => node.shadowRoot.textContent), /確かめていない 1 文は飛ばします/);
  assert.match(page.warnings.join("\n"), /まだ確かめていない文。/);

  await page.evaluate(() => { events.length = 0; });
  await page.getByRole("button").click();
  await until(page, "0 人気の道");
});

test("一時停止で止まり、続きから読む。キーボードだけで操作できる", async (t) => {
  const { url } = await serve(t);
  const page = await open(t, url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await until(page, "1 今日は晴れ。");
  await page.keyboard.press("Space");
  await until(page, "paused");
  assert.equal(await page.getByRole("button").textContent(), "続きを読み上げる");
  const stopped = await events(page);
  await page.waitForTimeout(900);
  assert.deepEqual(await events(page), stopped);
  await page.keyboard.press("Space");
  await until(page, "ended");
  assert.deepEqual((await events(page)).filter((event) => /^\d/.test(event)), ["0 人気の道", "1 今日は晴れ。", "2 東へ 行く。", "4 終わり。"]);
});

/** 配信元の外への要求と、読み手のモデルへの要求。 */
const unwanted = (page) => page.requests.filter((url) => new URL(url).origin !== new URL(page.url()).origin || /chibi[_-]yomi|mecari|words\.tsv/.test(url));

test("読み終わるまで、配信元の外にも、読み手のモデルにも要求を出さない", async (t) => {
  const { url } = await serve(t, { worker: null, runtime: FAKE_RUNTIME });
  const page = await open(t, url);
  await page.getByRole("button").click();
  await until(page, "ended");
  assert.ok(page.requests.some((path) => path.endsWith("/say.mjs")), "worker の import が数えられていない");
  assert.deepEqual(unwanted(page), []);
  // この数え方で、worker の中からの要求も、つながらない要求も見えること。
  // 1 番のような決まったポートは、Firefox と WebKit では要求として数えられないので、閉じたばかりのポートを使う。
  const closed = createServer();
  await new Promise((done) => closed.listen(0, "127.0.0.1", done));
  const { port } = closed.address();
  await new Promise((done) => closed.close(done));
  const missing = [new URL("/models/chibi-yomi/none", url).href, `http://127.0.0.1:${port}/none`];
  await page.evaluate((urls) => new Promise((done) => {
    const code = `Promise.allSettled(${JSON.stringify(urls)}.map((url) => fetch(url))).then(() => postMessage(0))`;
    new Worker(URL.createObjectURL(new Blob([code]))).onmessage = done;
  }), missing);
  assert.deepEqual(unwanted(page).filter((url) => !url.startsWith("blob:")).sort(), missing.sort());
});

/** FAKE_RUNTIME の声で鳴らした最後の音の [長さ, 大きさ] を、ページの `heard` に残す。 */
const measure = (page) => page.evaluate(() => {
  const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (when) {
    globalThis.heard = [this.buffer.duration, this.buffer.getChannelData(0)[0]].map((value) => Number(value.toFixed(3)));
    return start.call(this, when);
  };
});

test("voice と speed と pitch は声に届き、省くと、初めの声と普通の速さと元の高さになる", async (t) => {
  const { url } = await serve(t, { worker: null, runtime: FAKE_RUNTIME });
  const page = await open(t, url);
  await measure(page);
  const heard = async (attributes) => {
    await page.evaluate((wanted) => {
      const player = document.querySelector("yomifuda-player");
      for (const name of ["voice", "speed", "pitch"]) wanted[name] ? player.setAttribute(name, wanted[name]) : player.removeAttribute(name);
      globalThis.events.length = 0;
    }, attributes);
    await page.getByRole("button").click();
    await until(page, "ended");
    return page.evaluate(() => globalThis.heard);
  };
  assert.deepEqual(await heard({ voice: "shitora", speed: "2" }), [0.2, 0.2]);
  assert.deepEqual(await heard({ voice: "shitora", speed: "2", pitch: "1.5" }), [0.2, 0.3]);
  assert.deepEqual(await heard({}), [0.4, 0.1]);
});

// 鳴った音から、声と文と、高さを下げたかが分かる声。下げた声は、符号が逆になる。どの文も 0.6 秒。作るのに少し時間をかけ、作っている途中の切り替えも起こす。
const TELLING_RUNTIME = `
export { layer1 } from "./layer1.mjs";
export const limitPeak = () => {};
export const load = async () => ({
  voices: ["yamato", "shitora"], maxTokens: 512, sampleRate: 24000, utterances: (reading) => [reading],
  synthesizer: { synthesize(reading, _, voice, speed, shift) {
    for (const from = performance.now(); performance.now() - from < 40;);
    return new Float32Array(24000 * 0.6).fill((shift < 0 ? -1 : 1) * ((voice === "shitora" ? 0.5 : 0) + 0.1 * ["ニ", "キ", "ヒ", "オ"].indexOf(reading[0]) + 0.1));
  } },
  synthesize(reading, { voice, speed }) { return this.synthesizer.synthesize(reading, null, voice, speed, 0); },
});`;

/** 実際にスピーカーへ出た音と、worker に頼んだ文を残す。予約しただけの音や、途中で外した音は、出た音に入らない。 */
// Linux の WebKit は AudioWorklet を使うとページごと固まることがある（131 回鳴らして 10 回。使わなければ 150 回で 0 回）ので、画面のスレッドで聴く。
const hear = (page) => page.evaluate((onScreenThread) => {
  globalThis.levels = [];
  globalThis.asked = [];
  const { postMessage } = Worker.prototype;
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message.type === "say") asked.push([message.reading[0], message.voice, message.speed, message.pitch]);
    return postMessage.call(this, message, ...rest);
  };
  // 何も鳴っていない間も知らせる。同じ文を同じ声で鳴らし直したとき、2 つに分かれて残る。
  // 音の境目を含む分は、どの音か決められないので数えない。
  const levelOf = (samples) => (samples.every((x) => Math.abs(x - samples[0]) < 0.01) ? Math.round(samples[0] * 10) : null);
  // 音声のスレッドで聴く。画面のスレッドで聴くと、混んだときに聴きもらして、鳴り続けた 1 文が 2 つに割れて残る。
  const EAR = `const levelOf = ${levelOf};
  registerProcessor("ear", class extends AudioWorkletProcessor {
    process([[samples]]) {
      this.port.postMessage(samples ? { level: levelOf(samples), seconds: samples.length / sampleRate } : { level: 0, seconds: 0 });
      return true;
    }
  });`;
  const { connect } = AudioNode.prototype;
  const listen = async (context) => {
    if (onScreenThread) {
      const ear = context.screenEar = context.createScriptProcessor(1024, 1, 1);
      // 混んで聴きもらした分があっても長さが縮まないように、前に聴いた時からの秒数を数える。
      let before = null;
      ear.onaudioprocess = ({ inputBuffer, playbackTime }) => {
        levels.push({ level: levelOf(inputBuffer.getChannelData(0)), seconds: playbackTime - (before ?? playbackTime) });
        before = playbackTime;
      };
      connect.call(context.ear, ear);
      return connect.call(ear, context.destination);
    }
    await context.audioWorklet.addModule(URL.createObjectURL(new Blob([EAR], { type: "text/javascript" })));
    const ear = new AudioWorkletNode(context, "ear", { numberOfOutputs: 0 });
    ear.port.onmessage = ({ data }) => levels.push(data);
    connect.call(context.ear, ear);
  };
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) connect.call(this, this.context.ear, ...rest);
    return connect.call(this, to, ...rest);
  };
  globalThis.AudioContext = class extends AudioContext {
    // 同じ context の音は、1 つの耳でまとめて聴く。音が鳴り始める前に、耳の用意は済む。
    ear = new GainNode(this);
    constructor() {
      super();
      listen(this);
    }
  };
}, BROWSER === "webkit");
/** 聞こえた順の [声, 何番目の文, 終わりまで鳴ったか]。高さを下げた声は、名の前に「低い」が付く。 */
async function heard(page) {
  const runs = [];
  let before = 0;
  for (const { level, seconds } of await page.evaluate(() => globalThis.levels)) {
    if (level && level === before) runs.at(-1).seconds += seconds;
    else if (level) runs.push({ level, seconds });
    before = level;
  }
  return runs.map(({ level, seconds }) => [(level < 0 ? "低い " : "") + (Math.abs(level) > 5 ? "shitora" : "yamato"), (Math.abs(level) - 1) % 5, seconds > 0.5]);
}
/** 続けて、同じ時に属性を変える。 */
const set = (page, ...changes) => page.locator("yomifuda-player").evaluate((player, all) => { for (const [name, value] of all) player.setAttribute(name, value); }, changes);
const setVoice = (page, voice) => set(page, ["voice", voice]);
/** worker に頼んだ文の並び。`readings` は、文の頭の字を並べたもの。 */
const asks = (readings, ...options) => Array.from(readings, (reading) => [reading, ...options]);
/** 色の付いた文と、進みの表示。 */
const shown = (page) => page.locator("yomifuda-player").evaluate((player) => [Array.from(CSS.highlights.get("yomifuda") ?? [], String).join("").replace(/\s/g, ""), player.shadowRoot.querySelector("#progress").textContent]);
const whole = (voice, from = 0) => [0, 1, 2, 3].slice(from).map((sentence) => [voice, sentence, true]);
const TOLD = ["0 人気の道", "1 今日は晴れ。", "2 東へ 行く。", "4 終わり。"];
async function telling(t) {
  const { url, requests } = await serve(t, { worker: null, runtime: TELLING_RUNTIME });
  const page = await open(t, url);
  await hear(page);
  return { page, requests };
}

test("読み上げの途中で声や速さや高さを変えると、いまの文の頭から新しい声で読み、前の声はもう鳴らない。変えなかったものは保つ", async (t) => {
  const { page, requests } = await telling(t);
  await set(page, ["speed", "1.5"]);
  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  await page.waitForTimeout(150);
  await setVoice(page, "yamato");
  assert.deepEqual(await shown(page), ["今日は晴れ。", "2 / 4 文"]);
  await until(page, TOLD[2]);
  assert.deepEqual(await shown(page), ["東へ行く。", "3 / 4 文"]);
  await page.waitForTimeout(150);
  await set(page, ["speed", "0.8"]);
  assert.deepEqual(await shown(page), ["東へ行く。", "3 / 4 文"]);
  // 最後の文でも変えられる。
  await until(page, TOLD[3]);
  await page.waitForTimeout(150);
  await set(page, ["pitch", "0.8"]);
  assert.deepEqual(await shown(page), ["終わり。", "4 / 4 文"]);
  await until(page, "ended");
  assert.deepEqual(await heard(page), [["shitora", 0, true], ["shitora", 1, false], ["yamato", 1, true], ["yamato", 2, false], ["yamato", 2, true], ["yamato", 3, false], ["低い yamato", 3, true]]);
  // 作り直すのは、いまの文から後だけ。
  assert.deepEqual(await page.evaluate(() => asked), [...asks("ニキヒオ", "shitora", 1.5, 1), ...asks("キヒオ", "yamato", 1.5, 1), ...asks("ヒオ", "yamato", 0.8, 1), ...asks("オ", "yamato", 0.8, 0.8)]);
  assert.deepEqual(await events(page), ["playing", ...TOLD, "ended"]);
  // 声のモデルを動かす worker は、1 つを使い続ける。
  assert.equal(requests.filter((path) => path.endsWith("/worker.mjs")).length, 1);
});

test("一時停止中に声と速さと高さを変えても止まったままで、続きは、いまの文の頭から新しい声で読む", async (t) => {
  const { page } = await telling(t);
  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  await page.waitForTimeout(150);
  await page.getByRole("button").click();
  await until(page, "paused");
  await set(page, ["voice", "yamato"], ["speed", "1.2"], ["pitch", "0.8"]);
  await page.waitForTimeout(900);
  assert.equal(await page.getByRole("button").textContent(), "続きを読み上げる");
  assert.deepEqual(await events(page), ["playing", TOLD[0], TOLD[1], "paused"]);
  assert.ok((await heard(page)).every(([voice]) => voice === "shitora"));
  await page.getByRole("button").click();
  await until(page, "ended");
  assert.deepEqual(await heard(page), [["shitora", 0, true], ["shitora", 1, false], ...whole("低い yamato", 1)]);
  assert.deepEqual(await page.evaluate(() => asked), [...asks("ニキヒオ", "shitora", 1, 1), ...asks("キヒオ", "yamato", 1.2, 0.8)]);
});

test("止まっているときと準備中に声を変えると、次に読み始めるときの声になる。押すまでは何も取りに行かない", async (t) => {
  const { page, requests } = await telling(t);
  await page.waitForLoadState("networkidle");
  const opened = requests.length;
  await setVoice(page, "yamato");
  await page.waitForTimeout(300);
  assert.equal(requests.length, opened);
  assert.equal(await page.getByRole("button").textContent(), "読み上げる");
  // 準備中に 4 度変える。押した直後、声のモデルの読み込み中、読み込みが済んで声を読む直前、初めの文の声を作っている間。
  await page.evaluate(() => {
    const player = document.querySelector("yomifuda-player"), button = player.shadowRoot.querySelector("button"), { postMessage } = Worker.prototype, { getAttribute } = player;
    globalThis.changed = [];
    const change = (voice) => { changed.push(button.textContent); player.setAttribute("voice", voice); };
    player.getAttribute = function (name) {
      if (name === "voice") {
        delete player.getAttribute;
        change("shitora");
      }
      return getAttribute.call(this, name);
    };
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message.type === "load") change("yamato");
      if (message.type === "say") {
        setTimeout(change, 10, "yamato");
        Worker.prototype.postMessage = postMessage;
      }
      return postMessage.call(this, message, ...rest);
    };
    button.click();
    change("shitora");
  });
  await until(page, "ended");
  assert.deepEqual(await page.evaluate(() => changed), Array(4).fill("準備中"));
  // 読みもモデルも、取り直さない。
  for (const file of ["/article.yomi.json", "/worker.mjs"]) assert.equal(requests.filter((path) => path.endsWith(file)).length, 1, file);
  assert.deepEqual(await heard(page), whole("yamato"));
  assert.deepEqual(await events(page), ["playing", ...TOLD, "ended"]);

  await page.evaluate(() => { levels.length = 0; events.length = 0; });
  const read = requests.length;
  await setVoice(page, "shitora");
  await page.waitForTimeout(300);
  assert.equal(requests.length, read);
  assert.equal(await page.getByRole("button").textContent(), "もう一度読み上げる");
  await page.getByRole("button").click();
  await until(page, "ended");
  assert.deepEqual(await heard(page), whole("shitora"));
});

test("続けて何度声や速さや高さを変えても、最後の声だけで、どの文も 1 度ずつ終わりまで読む", async (t) => {
  const { page } = await telling(t);
  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  await page.evaluate(async () => {
    const player = document.querySelector("yomifuda-player");
    for (const wait of [0, 0, 30, 0, 70, 10, 0, 50, 0]) {
      player.setAttribute("voice", player.getAttribute("voice") === "shitora" ? "yamato" : "shitora");
      if (wait) await new Promise((done) => setTimeout(done, wait));
    }
    levels.length = 0;
  });
  await until(page, "ended");
  assert.deepEqual(await heard(page), whole("yamato", 1));
  assert.deepEqual(await events(page), ["playing", ...TOLD, "ended"]);

  // 途中の値の音は作らない。作ると、その分だけ黙る。
  await page.evaluate(() => { events.length = 0; });
  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  await page.evaluate(() => { asked.length = 0; });
  await set(page, ["pitch", "1.2"], ["voice", "shitora"], ["speed", "1.2"], ["pitch", "1.1"], ["pitch", "1"], ["voice", "yamato"], ["speed", "0.9"], ["pitch", "0.9"], ["voice", "shitora"], ["pitch", "0.8"]);
  await until(page, "ended");
  assert.deepEqual(await page.evaluate(() => asked), asks("キヒオ", "shitora", 0.9, 0.8));

  // 間をあけて変えても、前に頼んだ音を待つ間に差し替わった分は頼まない。待たないと、変えるたびに 2 文ずつ頼んでしまう。
  await page.evaluate(() => { events.length = 0; });
  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  const pitches = ["1.2", "1.1", "1", "0.9", "1.2", "1.1", "1", "0.9"];
  await page.evaluate(async (all) => {
    asked.length = 0;
    for (const pitch of all) {
      document.querySelector("yomifuda-player").setAttribute("pitch", pitch);
      await new Promise((done) => setTimeout(done, 15));
    }
  }, pitches);
  await until(page, "ended");
  const all = await page.evaluate(() => asked);
  assert.deepEqual(all.slice(-3), asks("キヒオ", "shitora", 0.9, 0.9));
  assert.ok(all.length <= pitches.length * 1.5, `${pitches.length} 回変えて、${all.length} 文を頼んだ`);
});

test("同じ声と速さと高さを入れ直しても、読み直さない。無い声にすると、理由を出して止まる", async (t) => {
  const { page } = await telling(t);
  await set(page, ["speed", "1"], ["pitch", "1"]);
  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  await page.waitForTimeout(150);
  await set(page, ["voice", "shitora"], ["speed", "1"], ["pitch", "1"]);
  await until(page, "ended");
  assert.deepEqual(await heard(page), whole("shitora"));

  await page.evaluate(() => { events.length = 0; });
  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  await setVoice(page, "hanako");
  await page.getByRole("button", { name: "もう一度試す" }).waitFor();
  assert.match(await page.getByRole("status").textContent(), /読み上げられませんでした.*hanako.*yamato、shitora/);
  await page.waitForTimeout(100);
  await page.evaluate(() => { levels.length = 0; });
  await page.waitForTimeout(700);
  assert.deepEqual(await heard(page), []);
});

/** 記事の中の `text` の真ん中を [x, y] ずらした所を押す。`press` は、押し方。 */
async function pressText(page, text, [dx, dy] = [0, 0], press = (x, y) => page.mouse.click(x, y)) {
  const [x, y] = await page.locator("article").evaluate((root, wanted) => {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), range = new Range();
    while (!texts.nextNode().data.includes(wanted));
    range.setStart(texts.currentNode, texts.currentNode.data.indexOf(wanted));
    range.setEnd(texts.currentNode, range.startOffset + wanted.length);
    const { left, top, width, height } = range.getBoundingClientRect();
    return [left + width / 2, top + height / 2];
  }, text);
  await press(x + dx, y + dy);
}

test("読み上げている間に記事の文を押すと、その文から読み、前の音はもう鳴らない。始める前と終わった後は、押しても何も起きない", async (t) => {
  const { page, requests } = await telling(t);
  await page.waitForLoadState("networkidle");
  const before = await page.locator("article").evaluate((node) => node.outerHTML), opened = requests.length;
  const sheets = await page.evaluate(() => document.adoptedStyleSheets.length);
  await pressText(page, "行く。");
  await page.waitForTimeout(300);
  assert.equal(requests.length, opened);
  assert.equal(await page.getByRole("button").textContent(), "読み上げる");

  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  await page.waitForTimeout(150);
  assert.match(await page.getByRole("status").textContent(), /文を押すと/);
  // 前へ戻り、先へ進む。
  await page.evaluate(() => { events.length = 0; });
  await pressText(page, "気の");
  // 声ができる前から、押した文に色が付く。
  assert.equal((await shown(page))[0], "人気の道");
  await until(page, TOLD[0]);
  assert.deepEqual(await shown(page), ["人気の道", "1 / 4 文"]);
  await page.waitForTimeout(150);
  await pressText(page, "行く。");
  await until(page, "ended");
  assert.deepEqual(await heard(page), [["shitora", 0, true], ["shitora", 1, false], ["shitora", 0, false], ...whole("shitora", 2)]);
  assert.deepEqual(await events(page), [TOLD[0], ...TOLD.slice(2), "ended"]);
  assert.equal(await page.locator("article").evaluate((node) => node.outerHTML), before);
  // 残るのは、読んでいる文の色のスタイルだけ。
  assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), sheets + 1);

  await page.evaluate(() => { scrollTo(0, 0); levels.length = 0; });
  await pressText(page, "行く。");
  await page.waitForTimeout(300);
  assert.deepEqual(await heard(page), []);
  assert.equal(await page.getByRole("button").textContent(), "もう一度読み上げる");
  // もう一度始めると、また初めから読む。
  await page.evaluate(() => { events.length = 0; });
  await page.getByRole("button").click();
  await until(page, TOLD[0]);
});

test("一時停止中に文を押すと、そこから読み始める。声の読み込み中に押すと、初めからその文を読む", async (t) => {
  const { page } = await telling(t);
  await page.getByRole("button").click();
  await until(page, TOLD[1]);
  await page.waitForTimeout(150);
  await page.getByRole("button").click();
  await until(page, "paused");
  await pressText(page, "気の");
  await until(page, "ended");
  assert.deepEqual(await heard(page), [["shitora", 0, true], ["shitora", 1, false], ...whole("shitora")]);
  assert.deepEqual(await events(page), ["playing", TOLD[0], TOLD[1], "paused", "playing", ...TOLD, "ended"]);

  const { url } = await serve(t), slow = await open(t, url);
  await slow.getByRole("button").click();
  await slow.getByText("声を読み込んでいます").waitFor();
  await pressText(slow, "行く。");
  assert.equal(await slow.getByRole("button").textContent(), "準備中");
  await until(slow, "ended");
  assert.deepEqual(await events(slow), ["playing", ...TOLD.slice(2), "ended"]);
});

test("リンク、文字の選択、修飾キー、余白では、文へ移らない。ルビや行の間は近い文に、確かめていない文は次の文に移る", async (t) => {
  const { url } = await serve(t, { worker: FAKE_WORKER.replace("0.4", "3") }), page = await open(t, url, { hasTouch: true });
  await page.addStyleTag({ content: "article { line-height: 2; }" });
  await page.getByRole("button").click();
  await until(page, TOLD[0]);
  const stays = async (what, act) => {
    await page.evaluate(() => { events.length = 0; });
    await act();
    await page.waitForTimeout(120);
    assert.deepEqual(await events(page), [], what);
  };
  const moves = async (to, act) => {
    await page.evaluate(() => { events.length = 0; });
    await act();
    await until(page, to);
    assert.deepEqual(await events(page), [to]);
  };
  const select = (text) => page.locator("article").evaluate((root, wanted) => {
    const node = [...root.querySelector("p").childNodes].find(({ data }) => data?.includes(wanted));
    getSelection().setBaseAndExtent(node, 0, node, 1);
  }, text);
  await stays("リンク", () => pressText(page, "れ"));
  assert.match(page.url(), /#x$/);
  await page.evaluate(() => scrollTo(0, 0));
  await stays("Shift", () => pressText(page, "行く。", [0, 0], async (x, y) => { await page.keyboard.down("Shift"); await page.mouse.click(x, y); await page.keyboard.up("Shift"); }));
  await page.evaluate(() => getSelection().removeAllRanges());
  await stays("ドラッグで選ぶ", () => pressText(page, "行く。", [0, 0], async (x, y) => {
    await page.mouse.move(x - 15, y);
    await page.mouse.down();
    await page.mouse.move(x + 15, y, { steps: 4 });
    await page.mouse.up();
  }));
  await select("今日");
  await stays("選んだ文字を外す", () => pressText(page, "行く。"));
  await page.evaluate(() => getSelection().removeAllRanges());
  await stays("行の右の余白", () => pressText(page, "行く。", [300, 0]));
  await stays("ページが受け止めた押し", async () => {
    await page.evaluate(() => document.querySelector("article p").addEventListener("click", (event) => event.preventDefault(), { once: true }));
    await pressText(page, "行く。");
  });
  await moves(TOLD[2], () => pressText(page, "ひがし"));
  await moves(TOLD[1], () => pressText(page, "今日は", [0, 12]));
  await moves(TOLD[2], () => pressText(page, "行く。", [0, 0], (x, y) => page.touchscreen.tap(x, y)));
  // 続きを読んだだけで着く文にならないように、離れた所から押す。
  await moves(TOLD[0], () => pressText(page, "気の"));
  await moves(TOLD[3], () => pressText(page, "まだ確かめ"));
});

/** 偽の声で組み立てたデモの公開物を配り、その URL を返す。 */
async function demo(t) {
  const dir = await temporary(t), out = join(dir, "site"), model = join(dir, "voice.gguf");
  await writeFile(model, "偽の声");
  await build(out, { voice: async () => model });
  await fakeRuntime(join(out, "yomifuda"), FAKE_RUNTIME);
  const { url, close } = await serveFiles(out + sep);
  t.after(close);
  return url;
}

test("デモの記事では、声と高さと速さを欄で選べ、欄はスクロールしても残り、狭い画面でもはみ出さない", async (t) => {
  const url = await demo(t);
  for (const name of ARTICLES) {
    const page = await open(t, `${url}${name}.html`, { viewport: { width: 360, height: 640 } });
    const player = page.locator("yomifuda-player"), select = page.getByRole("combobox", { name: "声", exact: true }), button = page.getByRole("button");
    assert.deepEqual(await select.locator("option").allTextContents(), ["shitora", "yamato"]);
    const height = page.getByRole("combobox", { name: "高さ", exact: true });
    assert.deepEqual(await height.locator("option").evaluateAll((all) => all.map(({ text, value }) => [text, value])),
                     [["高い", "1.2"], ["少し高い", "1.1"], ["そのまま", "1"], ["少し低い", "0.9"], ["低い", "0.8"], ["かなり低い", "0.7"]]);
    assert.equal(await height.inputValue(), "1");
    assert.equal(await player.getAttribute("pitch"), "1");
    const pace = page.getByRole("combobox", { name: "速さ", exact: true });
    assert.deepEqual(await pace.locator("option").evaluateAll((all) => all.map(({ text, value }) => [text, value])),
                     [["ゆっくり", "0.8"], ["少しゆっくり", "0.9"], ["ふつう", "1"], ["少し速い", "1.2"], ["速い", "1.4"]]);
    assert.equal(await pace.inputValue(), "1");
    assert.equal(await player.getAttribute("speed"), "1");
    assert.equal(await select.inputValue(), "shitora");
    assert.equal(await player.getAttribute("voice"), "shitora");
    // キーボードだけで、ボタンの次の欄へ進んで選ぶ。
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await until(page, "playing");
    await page.keyboard.press("Tab");
    await page.keyboard.press("y");
    assert.equal(await select.inputValue(), "yamato");
    assert.equal(await player.getAttribute("voice"), "yamato");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowDown");
    assert.equal(await player.getAttribute("pitch"), "0.9");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowDown");
    assert.equal(await player.getAttribute("speed"), "1.2");
    // 高さと速さを選んだ後に声を選び直しても、高さと速さは残る。
    await select.selectOption("shitora");
    const given = () => player.evaluate((node) => ["voice", "pitch", "speed"].map((name) => node.getAttribute(name)));
    const chosen = async () => [await select.inputValue(), await height.inputValue(), await pace.inputValue()];
    assert.deepEqual([await given(), await chosen()], [["shitora", "0.9", "1.2"], ["shitora", "0.9", "1.2"]]);
    await button.click();
    await until(page, "paused");

    await page.evaluate(() => scrollTo({ top: document.body.scrollHeight / 2, behavior: "instant" }));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} が横にはみ出す`);
    const boxes = [await button.boundingBox(), await select.boundingBox(), await height.boundingBox(), await pace.boundingBox()];
    for (const box of boxes) assert.ok(box.x >= 0 && box.x + box.width <= 360 && box.y >= 0 && box.y + box.height <= 200, `${name} ${JSON.stringify(box)}`);
    const apart = (a, b) => a.x + a.width <= b.x || a.y + a.height <= b.y;
    assert.ok(boxes.every((box, i) => boxes.slice(i + 1).every((next) => apart(box, next))), `${name} のボタンと欄が重なる`);

    // 欄の値をブラウザーが戻しても戻さなくても、欄と声はそろっている。
    const agree = async () => assert.deepEqual(await given(), await chosen(), name);
    await page.reload();
    await agree();
    await select.selectOption("yamato");
    await height.selectOption("低い");
    await pace.selectOption("ゆっくり");
    await page.goto(`${url}index.html`);
    await page.goBack();
    await agree();
  }
});

/** デモのトップの、聴き比べのボタンの名の終わり。 */
const COMPARED = ["自動の読み（chibi-yomi）", "自動の読み（Mecari）", "書き手が確かめた読み"];

test("デモのトップでは、押したボタンの読みだけを同じ声で聴け、押すまで声のモデルを取りに行かない", async (t) => {
  const page = await open(t, `${await demo(t)}index.html`, { viewport: { width: 320, height: 640 } });
  await page.waitForLoadState("networkidle");
  assert.deepEqual(page.requests.filter((url) => /worker|chibi-runtime|models|yomi\.json/.test(url)), []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横にはみ出す");
  await hear(page);
  await page.evaluate(() => {
    const { postMessage } = Worker.prototype;
    globalThis.readings = [];
    globalThis.workers = new Set();
    Worker.prototype.postMessage = function (message, ...rest) {
      workers.add(this);
      if (message.type === "say") readings.push([message.reading, message.voice, message.speed]);
      return postMessage.call(this, message, ...rest);
    };
  });
  const button = (name, label) => page.getByRole("button", { name: `${label} ${name}`, exact: true });
  const wanted = await page.locator(".compare button").evaluateAll((all) => all.map((one) => [one.dataset.reading, "shitora", 1]));
  for (const name of COMPARED) {
    await button(name, "聴く").click();
    await button(name, "止める").waitFor();
    await button(name, "聴く").waitFor();            // 鳴り終わると戻る
  }
  assert.deepEqual(await page.evaluate(() => readings), wanted);
  assert.deepEqual((await heard(page)).length, 3);
  assert.equal(await page.evaluate(() => workers.size), 1);

  // 鳴っている間に別のボタンを押すと、前の声は止まる。同じボタンなら、止まるだけ。
  await button(COMPARED[0], "聴く").click();
  await button(COMPARED[0], "止める").waitFor();
  await button(COMPARED[2], "聴く").click();
  await button(COMPARED[0], "聴く").waitFor();
  await button(COMPARED[2], "止める").click();
  await button(COMPARED[2], "聴く").waitFor();
  await page.waitForTimeout(100);
  await page.evaluate(() => { levels.length = 0; });
  await page.waitForTimeout(600);
  assert.deepEqual(await heard(page), []);
});

test("デモのトップの聴き比べは、声を読み込めなければ理由を出し、押し直せる", async (t) => {
  const page = await open(t, `${await demo(t)}index.html`);
  await page.route("**/worker.mjs", (route) => route.abort());
  const button = page.locator(".compare button").first(), status = page.locator("#compare-status");
  await button.click();
  await page.waitForFunction(() => /聴けませんでした/.test(document.querySelector("#compare-status").textContent));
  assert.equal(await button.textContent(), "聴く");
  await page.unroute("**/worker.mjs");
  await button.click();
  await page.waitForFunction(() => document.querySelector(".compare button").textContent === "止める");
  assert.equal(await status.textContent(), "");
});

// 画面の幅、高さ、ブラウザーの文字の大きさ、そのとき上に残すか。
// ここに無い大きさでは、失敗したときの帯が 4 割を超えることがある（390x844 で文字 150% なら 47%）。
const SCREENS = [[360, 640, 100, true], [320, 640, 100, true], [390, 844, 100, true], [844, 390, 100, true], [1280, 800, 100, true], [1280, 800, 200, true],
  [320, 568, 100, true], [375, 553, 100, true], [640, 360, 100, true],
  [360, 640, 150, false], [360, 640, 200, false], [180, 320, 100, false], [240, 427, 100, false], [360, 530, 100, false], [844, 340, 100, false]];

test("デモの記事の操作の帯は、SCREENS のどの大きさでも、はみ出さず、ボタンをつぶさず、画面の 4 割より多くは覆わない", async (t) => {
  const url = await demo(t);
  const playing = await open(t, `${url}kubernetes.html`), failed = await open(t, `${url}kubernetes.html`);
  await playing.getByRole("button").click();
  await until(playing, "playing");
  await playing.getByRole("button").click();
  await until(playing, "paused");
  await failed.route("**/worker.mjs", (route) => route.abort());
  await failed.getByRole("button").click();
  await failed.getByRole("button", { name: "もう一度試す" }).waitFor();
  // ブラウザーの文字の大きさを変える CDP は Chromium にしか無いので、ほかでは 100% の画面だけを見る。
  if (BROWSER !== "chromium") t.diagnostic(`${BROWSER} では、文字が 100% の画面だけを見る`);
  for (const page of [playing, failed]) {
    const settings = BROWSER === "chromium" ? await page.context().newCDPSession(page) : null;
    for (const [width, height, percent, stays] of SCREENS) {
      if (!settings && percent !== 100) continue;
      await page.setViewportSize({ width, height });
      await settings?.send("Page.setFontSizes", { fontSizes: { standard: 16 * percent / 100 } });
      await page.evaluate(() => scrollTo({ top: document.body.scrollHeight / 2, behavior: "instant" }));
      const seen = await page.evaluate(() => {
        const bar = document.querySelector(".listen").getBoundingClientRect(), button = document.querySelector("yomifuda-player").shadowRoot.querySelector("button");
        return { rem: parseFloat(getComputedStyle(document.documentElement).fontSize), wide: document.documentElement.scrollWidth, top: bar.top, bar: bar.height,
                 lines: button.offsetHeight / parseFloat(getComputedStyle(button).lineHeight) };
      });
      const where = `${width}x${height} 文字 ${percent}% ${await page.getByRole("button").textContent()} ${JSON.stringify(seen)}`;
      assert.equal(seen.rem, 16 * percent / 100, where);
      assert.ok(seen.wide <= width, where);
      assert.ok(seen.lines < 3, where);
      if (stays) assert.ok(seen.top === 0 && seen.bar <= height * 0.4, where);
      else assert.ok(seen.top + seen.bar < 0, where);
    }
  }
});

test("声が壊れていれば理由を出して、もう一度試せる。そこまでに、読み手のモデルを取りに行かない", async (t) => {
  const { url, requests } = await serve(t, { worker: null });
  const page = await open(t, url);
  await page.getByRole("button").click();
  await page.getByRole("button", { name: "もう一度試す" }).waitFor();
  assert.match(await page.getByRole("status").textContent(), /読み上げられませんでした.*chibi-tts-shitora-int4\.gguf/);
  assert.ok(requests.includes(`/yomifuda/${VOICE_PATH}`));
  // .wasm は、声のモデルを確かめた後に取りに行く。本物の chibi-runtime を動かしたことは、tts.mjs で見る。
  assert.ok(requests.includes("/yomifuda/chibi-runtime/js/tts.mjs"));
  assert.deepEqual(unwanted(page), []);
});

test("読みのファイルが無い、確かめた文が無い、声の名前や速さや高さが違う、音の出口を作れないときは、理由を出して、押し直せる", async (t) => {
  const says = async (page, message) => {
    await page.getByRole("button").click();
    await page.getByRole("button", { name: "もう一度試す" }).waitFor();
    assert.match(await page.getByRole("status").textContent(), message);
  };
  const { url } = await serve(t, { rows: [] });
  const page = await open(t, url);
  await says(page, /確かめた文がありません/);
  await page.locator("yomifuda-player").evaluate((node) => node.setAttribute("readings", "none.json"));
  await says(page, /読みのファイルを読み込めません（404）/);
  const other = await open(t, (await serve(t)).url);
  await other.locator("yomifuda-player").evaluate((node) => node.setAttribute("voice", "hanako"));
  await says(other, /hanako.*yamato、shitora/);
  await setVoice(other, "shitora");
  for (const name of ["speed", "pitch"]) {
    for (const value of ["0", "-1", "Infinity", "low", ""]) {
      await set(other, [name, value]);
      await says(other, new RegExp(`${name}="${value}" は使えません`));
    }
    await set(other, [name, "1"]);
  }
  await other.evaluate(() => {
    const usual = AudioContext;
    globalThis.AudioContext = class { constructor() { globalThis.AudioContext = usual; throw new Error("音を出せません"); } };
  });
  await says(other, /読み上げられませんでした.*音を出せません/);
  await other.getByRole("button").click();
  await until(other, "ended");
});

test("ブラウザーでも Node でも、同じ文に切れる", async (t) => {
  const { url, page: file } = await serve(t);
  const page = await open(t, url);
  const inBrowser = await page.evaluate(async () => (await import("/yomifuda/text.mjs")).collect(document.getElementById("article")).map(({ text }) => text));
  const { document } = parseHTML(await readFile(file, "utf8"));
  assert.deepEqual(inBrowser, collect(document.getElementById("article")).map(({ text }) => text));
  assert.deepEqual(inBrowser, ROWS.map(({ text }) => text));
});

test("文は切れ目なく続けて鳴り、鳴り始めるときに知らせる", async (t) => {
  const { url } = await serve(t);
  const page = await open(t, url);
  await page.evaluate(() => {
    globalThis.starts = [];
    globalThis.told = [];
    const { start } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (when) {
      starts.push(when);
      globalThis.audio = this.context;
      return start.call(this, when);
    };
    document.querySelector("yomifuda-player").addEventListener("sentence", () => told.push(audio.currentTime));
  });
  await page.getByRole("button").click();
  await until(page, "ended");
  const { starts, told } = await page.evaluate(() => ({ starts, told }));
  assert.equal(starts.length, 4);
  // 偽の worker の音は、どれも 0.4 秒。
  for (let i = 1; i < 4; i++) {
    assert.ok(Math.abs(starts[i] - starts[i - 1] - 0.4) < 0.001, `${starts}`);
    assert.ok(told[i] >= starts[i] - 0.05 && told[i] < starts[i] + 0.3, `${starts} / ${told}`);
  }
});

async function reviewed(t, { article = "<p>前の文。人気のない道。</p><p>市場へ行く。後の文。</p>", rows } = {}) {
  const place = await site(t, article);
  if (rows) await place.save(rows);
  const known = { "前の文。": ["マ'エノ/ブ'ン", "まえのぶん"], "人気のない道。": ["ニンキノ/ナ'イ/ミチ", "ひとけのないみち"],
                  "市場へ行く。": ["{市場:シジョウ}エ/イク", "いちばえいく"], "イチバへ行く。": ["", "いちばえいく"], "後の文。": ["ア'トノ/ブ'ン", "あとのぶん"] };
  await check(place.page, { load: async () => fakeReaders(known), print() {} });
  const { url, close } = await review(place.page, { print() {}, voice: async () => { throw new Error("偽の声はありません"); }, load: async () => fakeReaders(known) });
  t.after(close);
  return { ...place, url };
}

test("確認画面は確認待ちの文だけを出し、キーボードだけで次々に決められる", async (t) => {
  const { url, entries } = await reviewed(t);
  const page = await open(t, url);
  await page.locator("#list form").first().waitFor();
  assert.deepEqual(await page.locator("#list form .text").allTextContents(), ["人気のない道。", "市場へ行く。"]);
  assert.deepEqual(await page.locator("#list form").first().locator(".around").allTextContents(), ["前の文。", "市場へ行く。"]);
  assert.deepEqual(await page.locator("#list form").first().locator("mark").allTextContents(), ["ヒトケ", "ニンキ"]);

  // 初めから Mecari の読みが選ばれている。
  assert.ok(await page.getByLabel("Mecari", { exact: false }).first().isChecked());
  await page.getByLabel("読み: 人気のない道。").press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("#list form").length === 1);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "読み: 市場へ行く。");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("市場");
  assert.match(await page.locator("#list form .message").textContent(), /「市」は使えません/);
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#list form").count(), 1);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("いちばえ/いく。");
  await page.keyboard.press("Enter");
  await page.getByText("確認待ちはありません。").waitFor();
  assert.deepEqual((await entries()).map(({ reading, by }) => [reading, by]), [["マ'エノ/ブ'ン。", "agreed"], ["ヒトケノナイミチ。", "writer"], ["イチバエ/イク。", "writer"], ["ア'トノ/ブ'ン。", "agreed"]]);
});

test("確認画面は、候補の違う所だけを選べ、声の下がる所と区切りを、マウスでもキーボードでも動かせる", async (t) => {
  const { url, entries } = await reviewed(t);
  const page = await open(t, url);
  const form = page.locator("#list form").first(), input = form.locator("input[type=text]"), board = form.getByRole("group", { name: "声の下がる所と区切り" });
  const pressed = () => form.locator(".part").evaluateAll((all) => all.map((node) => [node.textContent, node.getAttribute("aria-pressed"), node.disabled]));
  // Mecari は区切りを付けないので、ノ と ミ の前の境がそろわず、文の全体が 1 つの違う所になる。
  assert.deepEqual(await pressed(), [["ヒトケノナイミチ", "true", false], ["ニンキノ/ナ'イ/ミチ", "false", false]]);
  await input.fill("ニンキノ/ナイミチ。");
  assert.deepEqual((await pressed()).map(([, on, off]) => [on, off]), [["false", false], ["false", false]]);
  await form.getByRole("button", { name: "chibi-yomi の ニンキノ/ナ'イ/ミチ を使う" }).click();
  assert.equal(await input.inputValue(), "ニンキノ/ナ'イ/ミチ。");
  assert.ok(await form.getByLabel("chibi-yomi", { exact: false }).first().isChecked());

  // 下がる所を動かし、もう一度押して平らにする。句の境は、休み、区切り無しの順に変わる。
  await board.getByRole("button", { name: "2 番目の「ン」の後で下げる" }).click();
  assert.equal(await input.inputValue(), "ニン'キノ/ナ'イ/ミチ。");
  assert.equal(await form.locator(":checked").count(), 0);
  assert.equal(await board.locator(".mora[aria-pressed=true]").first().textContent(), "ン");
  await page.keyboard.press("Enter");
  assert.equal(await input.inputValue(), "ニンキノ/ナ'イ/ミチ。");
  for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "Enter"]) await page.keyboard.press(key);
  assert.equal(await input.inputValue(), "ニンキノ_ナ'イ/ミチ。");
  await page.keyboard.press("Space");
  assert.equal(await input.inputValue(), "ニンキノナ'イ/ミチ。");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "4 番目の「ノ」の後の区切り: 無し");
  // Tab で止まるのは、並びの中の 1 か所だけ。
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "読み: 人気のない道。");

  // 書いている途中の読みでは、押せない。置けない区切りは、欄を変えずに理由を出す。
  await input.fill("ニンキ");
  assert.equal(await board.evaluate((node) => node.inert), true);
  assert.ok((await pressed()).every(([, , off]) => off));
  await input.fill("ミッチー。");
  await board.getByRole("button", { name: "3 番目の「チ」の後の区切り: 無し" }).click();
  await form.getByText(/ここには区切りを置けません/).waitFor();
  assert.equal(await input.inputValue(), "ミッチー。");
  await board.getByRole("button", { name: "1 番目の「ミ」の後で下げる" }).click();
  await form.getByRole("button", { name: "この読みで決める" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#list form").length === 1);
  assert.deepEqual((await entries())[1], { text: "人気のない道。", reading: "ミ'ッチー。", by: "writer" });
});

test("確認画面で語を選んで読みを足すと、読み直して確認待ちが減り、書きかけの読みは残る", async (t) => {
  const { url, dir, entries } = await reviewed(t);
  const page = await open(t, url);
  const first = page.getByLabel("読み: 人気のない道。");
  await page.getByLabel("chibi-yomi", { exact: false }).first().check();
  assert.equal(await first.inputValue(), "ニンキノ/ナ'イ/ミチ。");
  await first.fill("ひとけの/とちゅう");
  await page.locator("#list form .text").last().evaluate((node) => {
    const range = new Range();
    range.setStart(node.firstChild, 0);
    range.setEnd(node.firstChild, 2);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  const word = page.getByLabel("語", { exact: true }), reading = page.getByLabel("読み", { exact: true }), message = page.locator("#word .message");
  await page.waitForFunction(() => document.querySelector("[name=word]").value === "市場");
  await reading.fill("市場");
  await reading.press("Enter");
  await message.getByText(/「市場」は使えません/).waitFor();
  assert.equal(await page.locator("#list form").count(), 2);
  await reading.fill("イ'チバ");
  await reading.press("Enter");
  await message.getByText("「市場」の読みを足しました。確認待ちは 1 文減って、あと 1 文です。").waitFor();
  assert.deepEqual(await page.locator("#list form .text").allTextContents(), ["人気のない道。"]);
  assert.equal(await first.inputValue(), "ひとけの/とちゅう");
  assert.equal(await word.inputValue(), "");
  assert.equal(await readFile(join(dir, "yomifuda.words.tsv"), "utf8"), "chibi-yomi-words 3\n市場\tイ'チバ\n");
  const { by, reading: saved } = (await entries())[2];
  assert.ok(by === "agreed" && saved.startsWith("イ'チバエ/"), saved);
});

test("確認画面を開いた後に、決めた文をページから消して語を足すと、外れた読みを知らせる", async (t) => {
  const { url, write } = await reviewed(t, { rows: [{ text: "人気のない道。", reading: "ヒトケ'ノ/ナ'イ/ミチ。", by: "writer" }] });
  const page = await open(t, url);
  const add = async (word, reading) => {
    await page.getByLabel("語", { exact: true }).fill(word);
    await page.getByLabel("読み", { exact: true }).fill(reading);
    await page.getByLabel("読み", { exact: true }).press("Enter");
    await page.getByText(`「${word}」の読みを足しました。`).waitFor();
    return page.locator("#word .message").innerText();
  };
  assert.doesNotMatch(await add("市場", "イ'チバ"), /外しました|undefined/);
  await write("<p>前の文。</p><p>市場へ行く。後の文。</p>");
  assert.match(await add("道", "ミチ"), /次の 1 件は、.*外しました。.*\n人気のない道。\n *ヒトケ'ノ\/ナ'イ\/ミチ。$/);
});

test("確認画面で同じ文の 2 つ目を決めると、2 つ目の行だけが変わる", async (t) => {
  const { url, entries } = await reviewed(t, { article: "<p>市場へ行く。前の文。市場へ行く。</p>" });
  const page = await open(t, url);
  await page.getByLabel("読み: 市場へ行く。").nth(1).fill("イ'チバエ/イク。");
  await page.getByLabel("読み: 市場へ行く。").nth(1).press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("#list form").length === 1);
  assert.deepEqual((await entries()).map(({ by, reading }) => [by, reading]), [["pending", undefined], ["agreed", "マ'エノ/ブ'ン。"], ["writer", "イ'チバエ/イク。"]]);
});

test("確認画面は、前に決めた読みを見せて欄に入れられ、同じ文の読みが 1 つならはじめから入れ、いくつもあれば選ぶまで決めない", async (t) => {
  const writer = (text, reading) => ({ text, reading, by: "writer" });
  const { url, entries } = await reviewed(t, {
    article: "<p>前の文。</p><p>市場へ行く。</p><p>人気のない道。</p><p>イチバへ行く。</p><p>後の文。</p>",
    rows: [writer("前の文。", "ゼ'ンノ/ブ'ン。"), writer("前の文。", "マエノ/ブン。"), writer("市場へ行く。", "イ'チバエ/イク。"), writer("人気のない、道。", "ヒトケ'ノ/ナ'イ/ミチ。"),
           writer("イチバへ行く。", "イ'チバエ/イク。"), writer("後の文。", "ア'トノ/ブ'ン。"), { text: "後の文。", reading: "ノチノ/ブ'ン。", by: "agreed" }],
  });
  const page = await open(t, url);
  await page.locator("#list form").first().waitFor();
  assert.deepEqual(await page.locator("#list form .text").allTextContents(), ["前の文。", "人気のない道。", "後の文。"]);
  const [several, edited, same] = ["前の文。", "人気のない道。", "後の文。"].map((text) => page.locator("#list form", { has: page.getByLabel(`読み: ${text}`) }));
  assert.equal(await same.locator("input[type=text]").inputValue(), "ア'トノ/ブ'ン。");

  assert.equal(await several.locator("input[type=text]").inputValue(), "");
  assert.equal(await several.locator(":checked").count(), 0);
  await several.locator("input[type=text]").press("Enter");
  await several.getByText(/前に決めた読みがいくつもあります/).waitFor();
  assert.equal((await entries())[0].by, "pending");
  await several.getByRole("button", { name: "前に決めた読みを欄に入れる: マエノ/ブン。" }).click();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("#list form").length === 2);

  assert.match(await edited.textContent(), /直す前の文: 人気のない、道。/);
  assert.equal(await edited.locator("input[type=text]").inputValue(), "ヒトケノナイミチ。");
  await edited.getByRole("button", { name: /前に決めた読みを欄に入れる/ }).click();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("#list form").length === 1);
  assert.deepEqual((await entries()).slice(0, 3), [writer("前の文。", "マエノ/ブン。"), writer("市場へ行く。", "イ'チバエ/イク。"), writer("人気のない道。", "ヒトケ'ノ/ナ'イ/ミチ。")]);
});

test("確認画面は、すべての文に切り替えて、一致した文も直せる。聴くと、ページの声と速さと高さで鳴り、聴けないときは理由を出す", async (t) => {
  const { url, entries, page: file } = await reviewed(t);
  await writeFile(file, (await readFile(file, "utf8")).replace('voice="shitora"', 'voice="shitora" speed="2" pitch="1.5"'));
  const page = await open(t, url);
  await page.getByLabel("すべての文を出す").check();
  assert.equal(await page.locator("#list form").count(), 4);
  const last = page.locator("#list form").last();
  await last.locator("input[type=text]").fill("ノチノ/ブ'ン。");
  await last.getByRole("button", { name: "この読みで決める" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#list form")[3]?.textContent.includes("書き手が決めた読み"));
  assert.deepEqual((await entries())[3], { text: "後の文。", reading: "ノチノ/ブ'ン。", by: "writer" });
  t.mock.method(console, "error", () => {});
  await page.getByRole("button", { name: "この読みを聴く" }).first().click();
  await page.getByText(/聴けませんでした/).waitFor();
  for (const [name, body] of [["tts", FAKE_RUNTIME], ["fetch", FAKE_FETCH]]) {
    await page.route(`**/chibi-runtime/js/${name}.mjs`, (route) => route.fulfill({ contentType: "text/javascript", body }));
  }
  await measure(page);
  await page.getByRole("button", { name: "この読みを聴く" }).first().click();
  await page.waitForFunction(() => globalThis.heard);
  assert.deepEqual(await page.evaluate(() => globalThis.heard), [0.2, 0.3]);
});

test("サイトの確認画面は、ページごとに見出しを付けて出し、ページをまたいで次へ進み、1 つのページにも絞れる", async (t) => {
  const dir = await temporary(t), article = "<p>市場へ行く。</p>";
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "yomifuda.config.json"), JSON.stringify({ site: "dist", readings: "yomi" }));
  for (const [name, title] of [["a", "一つ目"], ["b", "二つ目"], ["c", "三つ目"]]) {
    await writeFile(join(dir, `dist/${name}.html`), `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head><body>
      <yomifuda-player for="article" readings="/${name}.yomi.json"></yomifuda-player><article id="article">${article}</article></body></html>`);
  }
  const place = await loadSite(dir), load = async () => fakeReaders({ "市場へ行く。": ["シジョウエ/イク", "いちばえいく"] });
  await checkSite(place, { load, print() {} });
  const { url, close } = await reviewSite(place, { print() {}, voice: async () => { throw new Error("偽の声はありません"); }, load });
  t.after(close);
  const page = await open(t, url), headings = () => page.locator("#list h2").allTextContents();
  await page.locator("#list form").first().waitFor();
  assert.deepEqual(await headings(), ["一つ目", "二つ目", "三つ目"]);
  await page.locator("#list form input[type=text]").first().press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("#list form").length === 2);
  assert.deepEqual(await headings(), ["二つ目", "三つ目"]);
  assert.equal(await page.evaluate(() => document.activeElement.closest("section")?.querySelector("h2").textContent), "二つ目");
  const where = page.getByLabel("ページ", { exact: true });
  assert.deepEqual(await where.locator("option").allTextContents(), ["全部のページ", "一つ目（確認待ち 0）", "二つ目（確認待ち 1）", "三つ目（確認待ち 1）"]);
  await where.selectOption({ index: 3 });
  assert.deepEqual(await headings(), ["三つ目"]);
  await page.locator("#list form input[type=text]").press("Enter");
  await page.getByText("確認待ちは、あと 1 文です。").waitFor();
  const by = async (name) => JSON.parse(await readFile(join(dir, `yomi/${name}.yomi.json`), "utf8")).sentences[0].by;
  assert.deepEqual([await by("a"), await by("b"), await by("c")], ["writer", "pending", "writer"]);
});

test("明るい地でも暗い地でも、画面を写せる", async (t) => {
  const out = process.argv[2] && resolve(process.argv[2]);
  if (!out) return t.skip("置き場を渡したときだけ写す");
  await mkdir(out, { recursive: true });
  const { url } = await serve(t), { url: screen } = await reviewed(t);
  for (const colorScheme of ["light", "dark"]) {
    const page = await open(t, url, { colorScheme });
    await page.addStyleTag({ content: ":root { color-scheme: light dark; } body { max-width: 40rem; margin: 2rem auto; line-height: 1.8; }" });
    await page.screenshot({ path: join(out, `player-idle-${colorScheme}.png`) });
    await page.getByRole("button").click();
    await until(page, "1 今日は晴れ。");
    await page.screenshot({ path: join(out, `player-playing-${colorScheme}.png`) });
    const checking = await open(t, screen, { colorScheme });
    await checking.locator("#list form").first().waitFor();
    await checking.screenshot({ path: join(out, `review-${colorScheme}.png`), fullPage: true });
  }
});

// Chromium のほかは、6 つ並べると混んで、文が鳴っている間に終わるはずの操作が間に合わないことがある。
describe(BROWSER, { concurrency: BROWSER === "chromium" ? 6 : 2 }, () => { for (const given of tests) it(...given); });
