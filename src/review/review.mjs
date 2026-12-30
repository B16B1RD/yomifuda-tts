// 確認画面。読みを決める相手は src/review.mjs、声は読者のページと同じ worker.mjs。
import { layer1 } from "/yomifuda/chibi-runtime/js/layer1.mjs";
import { readingError, tidy } from "/yomifuda/readings.mjs";
import { bufferOf, Voice } from "/yomifuda/voice.mjs";

const wordForm = document.getElementById("word");
const list = document.getElementById("list"), count = document.getElementById("count"), all = document.getElementById("all");
const where = document.getElementById("where"), chosenPage = document.getElementById("page");
const BY = { agreed: "2 つの読みが一致", writer: "書き手が決めた読み", pending: "確認待ち" };
const NAMES = { "chibi-yomi": "chibi-yomi", mecari: "Mecari" };

const element = (name, props = {}, ...children) => {
  const node = Object.assign(document.createElement(name), props);
  node.append(...children);
  return node;
};

/** src/review.mjs の stateOf の配列。1 つのページを確かめるときも、サイトの全部のページを確かめるときもある。 */
let pages;
let voice = null, context = null, playing = null;

/** src/review.mjs に書いてもらう。{ ok, answer: 返事か { error } } */
async function post(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!response) return { ok: false, answer: { error: "yomifuda review が止まっています。もう一度実行してください。" } };
  return { ok: response.ok, answer: await response.json() };
}

/** 読者の `page` と同じ声と速さと高さで聴く。声のモデルは、初めて聴くときに読み込む。 */
async function listen(page, reading, tell) {
  const error = readingError(reading, layer1);
  if (error) return tell(error, true);
  if (!reading) return tell("空の読みは、読まずに飛ばします。");
  context ??= new AudioContext();
  playing?.stop();
  try {
    if (!voice) {
      tell("声を読み込んでいます…");
      const made = new Voice(() => {});
      voice = { made, loaded: made.load() };
    }
    await voice.loaded;
    const sound = await voice.made.say(reading, { voice: page.voice ?? undefined, speed: Number(page.speed ?? 1), pitch: Number(page.pitch ?? 1) });
    playing?.stop();
    playing = new AudioBufferSourceNode(context, { buffer: bufferOf(context, sound) });
    playing.connect(context.destination);
    playing.start();
    tell("");
  } catch (failure) {
    voice?.made.close();
    voice = null;
    tell(`聴けませんでした。${failure.message}`, true);
  }
}

let cards = 0;
function card(page, i) {
  const sentence = page.sentences[i];
  const { text, nth, candidates, previous = [] } = sentence;
  const message = element("p", { className: "message", id: `message-${cards++}` });
  message.setAttribute("role", "status");
  const tell = (words, error = false) => {
    message.textContent = words;
    message.classList.toggle("error", error);
  };
  // 同じ文に前に決めた読みがあれば、それを初めに入れておく。いくつもあれば、どれがこの文のものか分からないので、選んでもらう。
  const decided = new Set(previous.filter((row) => row.text === text).map(({ reading }) => reading));
  let unchosen = decided.size > 1;
  // 無ければ Mecari を選んでおく。食い違った文では、Mecari のほうが正しいことがずっと多い（README の「測った結果」）。
  const first = unchosen ? "" : [...decided][0] ?? candidates?.mecari?.reading ?? candidates?.["chibi-yomi"]?.reading ?? "";
  const input = element("input", { type: "text", spellcheck: false, autocomplete: "off", defaultValue: sentence.reading ?? first });
  input.setAttribute("aria-label", `読み: ${text}`);
  input.setAttribute("aria-describedby", message.id);
  const form = element("form");
  form.dataset.key = JSON.stringify([page.path, text, nth]);

  const radios = [];
  /** 欄と同じ読みの候補を選んだ印にする。2 つの候補が同じ読みなら、いま選んでいる方か、先の方。 */
  const mark = () => {
    const same = radios.filter(([, value]) => !unchosen && value === tidy(input.value)).map(([radio]) => radio);
    const chosen = same.find((radio) => radio.checked) ?? same[0];
    for (const [radio] of radios) radio.checked = radio === chosen;
  };
  const edited = () => {
    unchosen = false;
    const reading = tidy(input.value);
    mark();
    tell(readingError(reading, layer1) ?? "", true);
  };
  const fill = (reading) => {
    input.value = reading;
    edited();
  };
  const choices = Object.entries(candidates ?? {}).map(([name, candidate]) => {
    if (!candidate) return element("p", { className: "choice" }, element("span", { className: "name", textContent: NAMES[name] }), "読めませんでした");
    const { reading, parts } = candidate;
    const radio = element("input", { type: "radio", name: "candidate" });
    radio.addEventListener("change", () => fill(reading));
    radios.push([radio, reading]);
    const kana = element("span", { className: "kana" }, ...parts.map((part) => (part.differs ? element("mark", { textContent: part.text }) : part.text)));
    if (!reading) kana.textContent = "（読むものが無い）";
    const button = element("button", { type: "button", textContent: "聴く" });
    button.setAttribute("aria-label", `${NAMES[name]} の読みを聴く`);
    button.addEventListener("click", () => listen(page, reading, tell));
    return element("div", { className: "choice" },
                   element("label", {}, radio, element("span", { className: "name", textContent: NAMES[name] }), kana), button);
  });
  mark();

  const before = previous.map((row) => {
    const button = element("button", { type: "button", textContent: "欄に入れる" });
    button.setAttribute("aria-label", `前に決めた読みを欄に入れる: ${row.reading || "読まない"}`);
    button.addEventListener("click", () => {
      fill(row.reading);
      input.focus();
    });
    const kana = element("span", { className: "kana", textContent: row.reading || "（読まない）" });
    if (row.text !== text) kana.append(element("span", { className: "old", textContent: `直す前の文: ${row.text}` }));
    return element("div", { className: "choice" }, element("div", {}, element("span", { className: "name", textContent: "前に決めた読み" }), kana), button);
  });

  input.addEventListener("input", edited);
  const hear = element("button", { type: "button", textContent: "この読みを聴く" });
  hear.addEventListener("click", () => listen(page, tidy(input.value), tell));
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    listen(page, tidy(input.value), tell);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (unchosen) return tell("この文には、前に決めた読みがいくつもあります。どれかを選ぶか、欄に書いてください。", true);
    const { ok, answer } = await post("/api/decide", { page: page.path, text, nth, reading: input.value });
    if (!ok) {
      tell(answer.error, true);
      input.focus();
      return;
    }
    Object.assign(sentence, { by: "writer", reading: answer.reading, candidates: undefined, previous: undefined });
    const forms = [...list.querySelectorAll("form")], at = forms.indexOf(form), next = forms[at + 1] ?? forms[at - 1];
    const section = form.parentElement;
    if (all.checked) form.replaceWith(card(page, i));
    else form.remove();
    if (!section.querySelector("form")) section.remove();
    tally();
    if (next) next.querySelector("input[type=text]").focus();
    else all.focus();
  });

  const around = (other) => element("p", { className: "around", textContent: other?.text ?? "" });
  form.append(around(page.sentences[i - 1]), element("p", { className: "text", textContent: text }), around(page.sentences[i + 1]),
              ...choices, ...before, element("div", { className: "edit" }, input, element("button", { type: "submit", textContent: "この読みで決める" }), hear), message);
  if (all.checked) form.prepend(element("p", { className: "around", textContent: BY[sentence.by] }));
  return form;
}

const sentencesOf = (some) => some.flatMap(({ sentences }) => sentences);
const waitingIn = (some) => sentencesOf(some).filter(({ by }) => by === "pending").length;

function tally() {
  const waiting = waitingIn(pages), unread = sentencesOf(pages).filter(({ by }) => by === null).length;
  pages.forEach((page, i) => { chosenPage.options[i + 1].textContent = `${page.title}（確認待ち ${waitingIn([page])}）`; });
  count.textContent = (waiting ? `確認待ちは、あと ${waiting} 文です。` : "確認待ちはありません。")
    + (unread ? `ほかに、まだ読んでいない文が ${unread} つあります。yomifuda check をやり直してください。` : "");
}

function draw() {
  const path = chosenPage.value;
  chosenPage.replaceChildren(new Option("全部のページ", ""), ...pages.map((page) => new Option(page.title, page.path, false, page.path === path)));
  where.hidden = pages.length === 1;
  list.replaceChildren(...pages.filter((page) => !chosenPage.value || page.path === chosenPage.value).flatMap((page) => {
    const forms = page.sentences.flatMap(({ by }, i) => (by && (all.checked || by === "pending") ? [card(page, i)] : []));
    return forms.length ? [element("section", {}, ...(pages.length > 1 ? [element("h2", { textContent: page.title })] : []), ...forms)] : [];
  }));
  tally();
}

/** 語の読みを足して、文を読み直す。 */
async function addWord(event) {
  event.preventDefault();
  const { word, reading } = wordForm.elements, button = wordForm.querySelector("button"), message = wordForm.querySelector(".message");
  const tell = (words, error = false) => {
    message.textContent = words;
    message.classList.toggle("error", error);
  };
  if (button.disabled) return;
  button.disabled = true;
  tell("読み直しています…");
  const { ok, answer } = await post("/api/word", { word: word.value, reading: reading.value });
  button.disabled = false;
  if (!ok) return tell(answer.error, true);
  const before = waitingIn(pages);
  // 手で書きかけた読みは、描き直しても残す。候補のままの欄は、新しい候補にする。
  const drafts = new Map(Array.from(list.querySelectorAll("form"), (form) => [form.dataset.key, form.querySelector("input[type=text]"), form.querySelector(":checked")])
    .filter(([, input, chosen]) => !chosen && input.value !== input.defaultValue).map(([key, input]) => [key, input.value]));
  pages = answer.pages;
  draw();
  for (const form of list.querySelectorAll("form")) {
    if (!drafts.has(form.dataset.key)) continue;
    const input = form.querySelector("input[type=text]");
    input.value = drafts.get(form.dataset.key);
    input.dispatchEvent(new Event("input"));
  }
  const left = waitingIn(pages), less = before - left;
  tell(`「${word.value.trim()}」の読みを足しました。確認待ちは ${less > 0 ? `${less} 文減って` : less < 0 ? `${-less} 文増えて` : "減らず"}、あと ${left} 文です。${answer.notice && `\n${answer.notice}`}`);
  wordForm.reset();
  word.focus();
}

wordForm.addEventListener("submit", addWord);
document.addEventListener("selectionchange", () => {
  const selection = getSelection(), chosen = selection.toString().trim();
  const within = (node) => node?.parentElement?.closest(".text");
  if (chosen && within(selection.anchorNode) && within(selection.anchorNode) === within(selection.focusNode)) wordForm.elements.word.value = chosen;
});
all.addEventListener("change", draw);
chosenPage.addEventListener("change", draw);
const response = await fetch("/api/state");
const first = await response.json();
if (response.ok) {
  ({ pages } = first);
  if (pages.length === 1) document.getElementById("title").textContent = pages[0].title;
  draw();
} else {
  count.textContent = first.error;
}
