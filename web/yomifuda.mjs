// <yomifuda-player for="article" readings="article.yomi.json" voice="shitora" speed="1" pitch="1"></yomifuda-player>
// 書き手が確かめた読みで、記事を読み上げる。押されるまでは、読みのファイルも声のモデルも取りに行かない。
// 読み上げを始めた後は、記事の文を押すと、そこから読む。
import { match, parse } from "./readings.mjs";
import { collect } from "./text.mjs";
import { bufferOf, Voice } from "./voice.mjs";

const HIGHLIGHT = "yomifuda";
// 読んでいる文の色。記事の要素は変えないので、文書全体のスタイルに足す。明暗どちらの地でも読める薄い色にする。
const highlightStyle = new CSSStyleSheet();
highlightStyle.replaceSync(`::highlight(${HIGHLIGHT}) { background-color: rgb(255 190 0 / 0.35); }`);

// 押しても文へ移らない所。押したときの働きが、もうある。
const ACTIVE = "a[href], area, button, input, select, textarea, label, summary, audio, video, iframe, [contenteditable], [onclick], "
  + "[role=button], [role=link], [role=checkbox], [role=switch], [role=tab], [role=menuitem], [role=option], yomifuda-player";
const HINT = "文を押すと、そこから読みます";

const STYLE = `
  :host { display: block; margin-block: 1em; font: inherit; color: inherit; }
  :host([hidden]) { display: none; }
  div { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5em 1em; }
  button { font: inherit; color: inherit; background: transparent; cursor: pointer; min-height: 2.75em; padding: 0.4em 1.2em;
    border: 1px solid color-mix(in srgb, currentColor 45%, transparent); border-radius: 0.5em; }
  button:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
  button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  button[aria-disabled="true"] { cursor: progress; opacity: 0.6; }
  span { font-size: 0.875em; }
  span:empty { display: none; }
  #progress { font-variant-numeric: tabular-nums; }
`;

const LABELS = { idle: "読み上げる", loading: "準備中", playing: "一時停止", paused: "続きを読み上げる", ended: "もう一度読み上げる", failed: "もう一度試す" };

function rangeOf({ node, start, end }) {
  const range = new Range();
  range.setStart(node, start);
  range.setEnd(node, end);
  return range;
}

/** 画面の (x, y) にある文の番号。無ければ -1。行の間やルビを押しても、いちばん近い文にする。文字の高さの半分より離れた余白は、文としない。 */
function sentenceAt(sentences, x, y) {
  let nearest = -1, shortest = Infinity;
  sentences.forEach(({ pieces }, i) => {
    for (const { left, right, top, bottom, height } of pieces.flatMap((piece) => [...rangeOf(piece).getClientRects()])) {
      const distance = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
      if (distance <= height / 2 && distance < shortest) [nearest, shortest] = [i, distance];
    }
  });
  return nearest;
}

class YomifudaPlayer extends HTMLElement {
  static observedAttributes = ["voice", "speed", "pitch"];
  #state = "idle";
  // いまの読み上げ。止めたり失敗したり声や速さや高さを変えたりすると差し替わり、前の読み上げの続きは何もしない。
  #run = null;
  #button; #status; #progress; #skipped;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${STYLE}</style><div role="group" aria-label="記事の読み上げ"><button type="button"></button>`
      + `<span id="status" role="status"></span><span id="progress"></span><span id="skipped"></span></div>`;
    this.#button = shadow.querySelector("button");
    [this.#status, this.#progress, this.#skipped] = shadow.querySelectorAll("span");
    this.#button.addEventListener("click", () => this.#press());
    this.#show("idle");
  }

  disconnectedCallback() {
    this.#stop();
    this.#show("idle");
  }

  /** 読んでいる途中で声か速さか高さが変わったら、いまの文の頭から読み直す。読み始める前なら、始めるときに新しい値が使われる。 */
  attributeChangedCallback(_, before, after) {
    if (before === after || !this.#run?.out) return;
    this.#run.out.disconnect();
    this.#read({ ...this.#run });
  }

  #show(state, status = "") {
    this.#state = state;
    this.#button.textContent = LABELS[state];
    this.#button.setAttribute("aria-disabled", String(state === "loading"));
    this.#status.textContent = status;
    if (state !== "playing" && state !== "paused") this.#progress.textContent = "";
  }

  #tell(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  async #press() {
    if (this.#state === "loading") return;
    if (this.#state === "playing") {
      this.#show("paused", HINT);
      await this.#run.context.suspend();
      this.#tell("paused");
    } else if (this.#state === "paused") {
      await this.#resume();
    } else {
      this.#start();
    }
  }

  async #resume() {
    this.#show("playing", HINT);
    await this.#run.context.resume();
    this.#tell("playing");
  }

  /** 読み上げの間だけ、記事の文を押せるようにする。押した文から読む。 */
  #listen(run, root) {
    // iPhone では、押すのを待つ要素の全体が、押すたびに灰色に光る。文に付く色で分かるので、記事では光らせず、リンクなどは元のままにする。
    const quiet = new CSSStyleSheet(), article = `#${CSS.escape(root.id)}`;
    quiet.replaceSync(`${article} { -webkit-tap-highlight-color: transparent; } ${article} :is(${ACTIVE}) { -webkit-tap-highlight-color: initial; }`);
    document.adoptedStyleSheets.push(quiet);
    const off = run.off = new AbortController(), { signal } = off;
    signal.addEventListener("abort", () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== quiet); });
    // 選んだ文字は、click が届く前に外れることがあるので、押し始めに見ておく。
    const selecting = () => getSelection()?.isCollapsed === false;
    let selected = false;
    root.addEventListener("pointerdown", () => { selected = selecting(); }, { signal });
    root.addEventListener("click", (event) => {
      const wasSelected = selected;
      selected = false;
      if (event.defaultPrevented || event.detail > 1 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      // 文字を選ぶためや、選んだ文字を外すために押したときは、移らない。
      if (wasSelected || selecting() || event.target.closest(ACTIVE)) return;
      const pressed = sentenceAt(this.#run.sentences, event.clientX, event.clientY);
      // 読みを確かめていない文なら、その次の読める文から。
      const at = pressed < 0 ? -1 : this.#run.queue.findIndex(({ index }) => index >= pressed);
      if (at >= 0) this.#jump(at);
    }, { signal });
  }

  /** `at` 番目の文から読む。一時停止していても読み始める。 */
  #jump(at) {
    const run = this.#run;
    // 声ができるのを待つ間も、押した文が分かるように、先に色を付ける。
    this.#mark(run.queue[at].pieces);
    // まだ声を読み込んでいるなら、読み始める所だけを変える。
    if (!run.out) {
      run.at = at;
      return;
    }
    run.out.disconnect();
    this.#read({ ...run, at, marked: -1 });
    if (this.#state === "paused") this.#resume();
  }

  #stop() {
    this.#run?.off?.abort();
    this.#run?.voice?.close();
    this.#run?.context?.close();
    this.#run = null;
    CSS.highlights?.delete(HIGHLIGHT);
  }

  #start() {
    this.#show("loading", "読みを読み込んでいます");
    this.#skipped.textContent = "";
    this.#read({});
  }

  /** いまの読み上げを `run` に差し替え、最後まで読む。 */
  async #read(run) {
    this.#run = run;
    try {
      if (!run.queue) await this.#prepare(run);
      // 差し替わる前に頼んだ音は取り消せない。作り終わるのを待ち、その間にまた差し替わったら、何も頼まない。
      await run.last;
      if (run !== this.#run) return;
      const voice = this.getAttribute("voice") ?? run.voices[0];
      if (!run.voices.includes(voice)) throw new Error(`voice="${voice}" という声はありません（${run.voices.join("、")}）`);
      await this.#play(run, { voice, speed: this.#ratio("speed", "普通の速さ"), pitch: this.#ratio("pitch", "元の高さ") });
      if (run !== this.#run) return;
      this.#stop();
      this.#show("ended", "読み終わりました");
      this.#tell("ended");
    } catch (error) {
      if (run !== this.#run) return;
      this.#stop();
      this.#show("failed", `読み上げられませんでした。${error.message}`);
      console.error("yomifuda-tts:", error);
    }
  }

  /** 1 をふつうとする比の属性。省くと 1。 */
  #ratio(name, usual) {
    const given = this.getAttribute(name), ratio = Number(given ?? 1);
    if (!(ratio > 0 && ratio < Infinity)) throw new Error(`${name}="${given}" は使えません。1 が${usual}です`);
    return ratio;
  }

  /** 読む文と声のモデルをそろえる。`at` は次に読み始める文、`marked` は色を付けて知らせた文の番号。 */
  async #prepare(run) {
    // 音を鳴らす許しは、押されたその場で作った AudioContext にだけ出る。
    run.context = new AudioContext();
    const root = document.getElementById(this.getAttribute("for"));
    const { sentences, queue } = await this.#sentences(root);
    if (run !== this.#run) return;
    Object.assign(run, { sentences, queue, at: 0, marked: -1 });
    this.#listen(run, root);
    this.#status.textContent = "声を読み込んでいます";
    run.voice = new Voice((fraction) => { this.#progress.textContent = `${Math.round(fraction * 100)}%`; });
    run.voices = (await run.voice.load()).voices;
  }

  /** 記事のすべての文と、そのうち読む文 { index, text, pieces, reading }。確かめられていない文は推測で読まずに除き、その数を示す。 */
  async #sentences(root) {
    if (!root) throw new Error(`for="${this.getAttribute("for")}" の要素がページにありません`);
    const url = new URL(this.getAttribute("readings"), document.baseURI);
    // 文章だけが新しく、読みのファイルが古いキャッシュのまま、という食い違いを防ぐ。
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) throw new Error(`読みのファイルを読み込めません（${response.status}）`);
    const entries = parse(await response.text());
    const sentences = collect(root);
    const rows = match(sentences, entries);
    const skipped = sentences.filter((_, i) => rows[i]?.reading === undefined);
    if (skipped.length) {
      this.#skipped.textContent = `読みを確かめていない ${skipped.length} 文は飛ばします`;
      console.warn(`yomifuda-tts: 読みを確かめていないので飛ばす文\n${skipped.map(({ text }) => text).join("\n")}`);
    }
    const queue = sentences.map((sentence, index) => ({ ...sentence, index, reading: rows[index]?.reading })).filter(({ reading }) => reading);
    if (!queue.length) throw new Error("読みを確かめた文がありません");
    return { sentences, queue };
  }

  async #play(run, options) {
    const { context, voice, queue } = run;
    // 声や速さや高さを変えたときに、鳴っている音も予約した音も、ここを外すだけで止まる。
    const out = run.out = new GainNode(context);
    out.connect(context.destination);
    const sounds = Array(run.at);
    // 読んでいる文の 2 つ先まで作っておく。失敗は、その文の番が来たときに受け取る。
    const make = (until) => {
      while (sounds.length < Math.min(until, queue.length)) {
        const sound = voice.say(queue[sounds.length].reading, options);
        run.last = sound.catch(() => {});
        sounds.push(sound);
      }
    };
    let end = 0, before = null;
    for (let i = run.at; i < queue.length; i++) {
      make(i + 2);
      const source = new AudioBufferSourceNode(context, { buffer: bufferOf(context, await sounds[i]) });
      if (run !== this.#run) return;
      sounds[i] = null;
      source.connect(out);
      const start = Math.max(end, context.currentTime + 0.02);
      source.start(start);
      end = start + source.buffer.duration;
      const finished = new Promise((resolve) => {
        source.onended = () => {
          run.at = i + 1;
          resolve();
        };
      });
      await before;
      if (run !== this.#run) return;
      before = finished;
      // 声や速さや高さを変えて読み直す文は、もう知らせてある。
      if (run.marked === i) continue;
      run.marked = i;
      if (this.#state === "loading") {
        this.#show("playing", HINT);
        this.#tell("playing");
      }
      const { index, text, pieces } = queue[i];
      this.#progress.textContent = `${i + 1} / ${queue.length} 文`;
      this.#mark(pieces);
      this.#tell("sentence", { index, text });
    }
    await before;
  }

  /** 読んでいる文に色を付け、画面の外なら見える所へ送る。 */
  #mark(pieces) {
    const ranges = pieces.map(rangeOf);
    if (CSS.highlights) {
      if (!document.adoptedStyleSheets.includes(highlightStyle)) document.adoptedStyleSheets.push(highlightStyle);
      CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
    }
    const boxes = ranges.map((range) => range.getBoundingClientRect());
    const top = Math.min(...boxes.map((box) => box.top)), bottom = Math.max(...boxes.map((box) => box.bottom));
    if (top >= 0 && bottom <= innerHeight) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 画面より長い文は、頭が見えるようにする。
    const target = Math.min((top + bottom - innerHeight) / 2, top - innerHeight / 8);
    scrollBy({ top: target, behavior: still ? "instant" : "smooth" });
  }
}

customElements.define("yomifuda-player", YomifudaPlayer);
