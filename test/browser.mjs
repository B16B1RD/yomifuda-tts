// 読者のページと確認画面を、本物の Chromium で押して確かめる。声は偽の worker が、短い音で代わりをする。
//   npm run test:browser [-- <画面の写しの置き場>]
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";
import test, { after, before } from "node:test";
import { parseHTML } from "linkedom";
import { check } from "../src/check.mjs";
import { publish } from "../src/publish.mjs";
import { review } from "../src/review.mjs";
import { collect } from "../web/text.mjs";
import { fakeReaders, site } from "./fake.mjs";

let playwright;
try {
  playwright = createRequire(import.meta.url)("playwright");
} catch {
  console.error("Playwright が無いので、ブラウザのテストを流せません。npm install --no-save playwright && npx playwright install chromium の後、もう一度実行してください。");
  process.exit(2);
}

const FAKE_WORKER = `
onmessage = ({ data: { id, type, reading } }) => {
  if (type === "load") {
    postMessage({ type: "progress", fraction: 0.5 });
    return setTimeout(() => postMessage({ id, result: { voices: ["yamato", "mio"] } }), 150);
  }
  const audio = Float32Array.from({ length: 24000 * 0.4 }, (_, i) => 0.1 * Math.sin(i / 10));
  postMessage({ id, result: { audio, sampleRate: 24000 } });
};`;
// 本物の worker.mjs に、重みの要らない声を渡す。音の長さで速さが、大きさで声が分かる。
const FAKE_RUNTIME = `
export { layer1 } from "./layer1.mjs";
export const limitPeak = () => {};
const LOUDNESS = { yamato: 0.1, mio: 0.2 };
export const load = async () => ({
  voices: Object.keys(LOUDNESS), maxTokens: 512, sampleRate: 24000, utterances: (reading) => [reading],
  synthesize: (reading, { voice, speed }) => new Float32Array(24000 * 0.4 / speed).fill(LOUDNESS[voice]),
});`;
const ARTICLE = `<h1>人気の道</h1><p>今日は<a href="#x">晴<em>れ</em></a>。<ruby>東<rt>ひがし</rt></ruby>へ
行く。</p><p>まだ確かめていない文。</p><div style="height: 1500px"></div><p id="far">終わり。</p>`;
const ROWS = [
  { text: "人気の道", reading: "ニンキノ/ミチ。", by: "agreed" }, { text: "今日は晴れ。", reading: "キョ'ーワ/ハレ'。", by: "agreed" },
  { text: "東へ 行く。", reading: "ヒガシエ/イク。", by: "writer" },
  { text: "まだ確かめていない文。", by: "pending", candidates: { "chibi-yomi": "ア。", mecari: "イ。" } }, { text: "終わり。", reading: "オワリ。", by: "agreed" },
];
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };

let browser;
before(async () => { browser = await playwright.chromium.launch(); });
after(() => browser?.close());

/** 配ったページを出し、要求の道筋を残す。`worker` は worker.mjs を、`runtime` は chibi-runtime の tts.mjs を差し替える。 */
async function serve(t, { worker = FAKE_WORKER, runtime = null, rows = ROWS } = {}) {
  const place = await site(t, ARTICLE), requests = [];
  await place.save(ROWS.map((row) => ({ ...row, reading: row.reading ?? "ア。", by: "writer" })));
  const voice = join(place.dir, "voice.gguf");
  await writeFile(voice, "偽の声");
  assert.equal(await publish(place.page, join(place.dir, "yomifuda"), { voice: async () => voice, print() {} }), 0);
  await place.save(rows);
  if (worker) await writeFile(join(place.dir, "yomifuda/worker.mjs"), worker);
  if (runtime) await writeFile(join(place.dir, "yomifuda/chibi-runtime/js/tts.mjs"), runtime);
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
  t.after(() => context.close());
  const page = await context.newPage();
  page.warnings = [];
  // サーバーに届いたものではなく、ブラウザが出したものを数える。よそへの要求も、失敗した要求も入る。
  page.requests = [];
  context.on("request", (request) => page.requests.push(request.url()));
  page.on("console", (message) => { if (message.type() === "warning") page.warnings.push(message.text()); });
  page.on("pageerror", (error) => { throw error; });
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
  await until(page, "4 終わり。");
  assert.equal(await page.getByRole("button").textContent(), "一時停止");
  // 画面の外にあった最後の文が、見える所に来ている。
  assert.ok(await page.locator("#far").evaluate((node) => { const { top, bottom } = node.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; }));
  assert.deepEqual(await page.evaluate(() => Array.from(CSS.highlights.get("yomifuda"), String)), ["終わり。"]);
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
  const missing = [new URL("/models/chibi-yomi/none", url).href, "http://127.0.0.1:1/none"];
  await page.evaluate((urls) => new Promise((done) => {
    const code = `Promise.allSettled(${JSON.stringify(urls)}.map((url) => fetch(url))).then(() => postMessage(0))`;
    new Worker(URL.createObjectURL(new Blob([code]))).onmessage = done;
  }), missing);
  assert.deepEqual(unwanted(page).filter((url) => !url.startsWith("blob:")).sort(), missing.sort());
});

test("voice と speed は声に届き、省くと、初めの声と普通の速さになる", async (t) => {
  const { url } = await serve(t, { worker: null, runtime: FAKE_RUNTIME });
  const page = await open(t, url);
  const heard = async (attributes) => {
    await page.evaluate((wanted) => {
      const player = document.querySelector("yomifuda-player"), { start } = AudioBufferSourceNode.prototype;
      for (const name of ["voice", "speed"]) wanted[name] ? player.setAttribute(name, wanted[name]) : player.removeAttribute(name);
      globalThis.events.length = 0;
      AudioBufferSourceNode.prototype.start = function (when) {
        globalThis.heard = [this.buffer.duration, this.buffer.getChannelData(0)[0]].map((value) => Number(value.toFixed(3)));
        return start.call(this, when);
      };
    }, attributes);
    await page.getByRole("button").click();
    await until(page, "ended");
    return page.evaluate(() => globalThis.heard);
  };
  assert.deepEqual(await heard({ voice: "mio", speed: "2" }), [0.2, 0.2]);
  assert.deepEqual(await heard({}), [0.4, 0.1]);
});

test("声が壊れていれば理由を出して、もう一度試せる。そこまでに、読み手のモデルを取りに行かない", async (t) => {
  const { url, requests } = await serve(t, { worker: null });
  const page = await open(t, url);
  await page.getByRole("button").click();
  await page.getByRole("button", { name: "もう一度試す" }).waitFor();
  assert.match(await page.getByRole("status").textContent(), /読み上げられませんでした.*chibi-tts-int4\.gguf/);
  assert.ok(requests.includes("/yomifuda/models/chibi-tts/chibi-runtime/chibi-tts-int4.gguf"));
  assert.ok(requests.some((path) => path.endsWith("chibi_tts_bg.wasm")));
  assert.deepEqual(unwanted(page), []);
});

test("読みのファイルが無い、確かめた文が無い、声の名前が違うときは、理由を出す", async (t) => {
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
  await says(other, /hanako.*yamato、mio/);
});

test("ブラウザでも Node でも、同じ文に切れる", async (t) => {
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

test("確認画面は、すべての文に切り替えて、一致した文も直せる。聴けないときは理由を出す", async (t) => {
  const { url, entries } = await reviewed(t);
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
