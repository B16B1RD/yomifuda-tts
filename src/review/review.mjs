// 確認画面。読みを決める相手は src/review.mjs、声は読者のページと同じ worker.mjs。
import { layer1 } from "/yomifuda/chibi-runtime/js/layer1.mjs";
import { readingError, tidy } from "/yomifuda/readings.mjs";
import { bufferOf, Voice } from "/yomifuda/voice.mjs";

const list = document.getElementById("list"), count = document.getElementById("count"), all = document.getElementById("all");
const BY = { agreed: "2 つの読みが一致", writer: "書き手が決めた読み", pending: "確認待ち" };
const NAMES = { "chibi-yomi": "chibi-yomi", mecari: "Mecari" };

const element = (name, props = {}, ...children) => {
  const node = Object.assign(document.createElement(name), props);
  node.append(...children);
  return node;
};

let page;
let voice = null, context = null, playing = null;

/** 読者のページと同じ声で聴く。声のモデルは、初めて聴くときに読み込む。 */
async function listen(reading, tell) {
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
    const sound = await voice.made.say(reading, { voice: page.voice ?? undefined, speed: Number(page.speed ?? 1) });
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

function card(sentence, i) {
  const { text, nth, candidates } = sentence;
  const message = element("p", { className: "message", id: `message-${i}` });
  message.setAttribute("role", "status");
  const tell = (words, error = false) => {
    message.textContent = words;
    message.classList.toggle("error", error);
  };
  const input = element("input", { type: "text", spellcheck: false, autocomplete: "off",
                                   value: sentence.reading ?? candidates?.["chibi-yomi"]?.reading ?? candidates?.mecari?.reading ?? "" });
  input.setAttribute("aria-label", `読み: ${text}`);
  input.setAttribute("aria-describedby", message.id);
  const form = element("form");

  const radios = [];
  const choices = Object.entries(candidates ?? {}).map(([name, candidate]) => {
    if (!candidate) return element("p", { className: "choice" }, element("span", { className: "name", textContent: NAMES[name] }), "読めませんでした");
    const { reading, parts } = candidate;
    const radio = element("input", { type: "radio", name: "candidate", checked: input.value === reading });
    radio.addEventListener("change", () => { input.value = reading; tell(""); });
    radios.push([radio, reading]);
    const kana = element("span", { className: "kana" }, ...parts.map((part) => (part.differs ? element("mark", { textContent: part.text }) : part.text)));
    if (!reading) kana.textContent = "（読むものが無い）";
    const button = element("button", { type: "button", textContent: "聴く" });
    button.setAttribute("aria-label", `${NAMES[name]} の読みを聴く`);
    button.addEventListener("click", () => listen(reading, tell));
    return element("div", { className: "choice" },
                   element("label", {}, radio, element("span", { className: "name", textContent: NAMES[name] }), kana), button);
  });

  input.addEventListener("input", () => {
    const reading = tidy(input.value);
    for (const [radio, value] of radios) radio.checked = value === reading;
    tell(readingError(reading, layer1) ?? "", true);
  });
  const hear = element("button", { type: "button", textContent: "この読みを聴く" });
  hear.addEventListener("click", () => listen(tidy(input.value), tell));
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    listen(tidy(input.value), tell);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const response = await fetch("/api/decide", { method: "POST", headers: { "Content-Type": "application/json" },
                                                  body: JSON.stringify({ text, nth, reading: input.value }) })
      .catch(() => ({ ok: false, json: () => ({ error: "yomifuda review が止まっています。もう一度実行してください。" }) }));
    const answer = await response.json();
    if (!response.ok) {
      tell(answer.error, true);
      input.focus();
      return;
    }
    Object.assign(sentence, { by: "writer", reading: answer.reading, candidates: undefined });
    const next = form.nextElementSibling ?? form.previousElementSibling;
    if (all.checked) form.replaceWith(card(sentence, i));
    else form.remove();
    tally();
    if (next) next.querySelector("input[type=text]").focus();
    else all.focus();
  });

  const around = (other) => element("p", { className: "around", textContent: other?.text ?? "" });
  form.append(around(page.sentences[i - 1]), element("p", { className: "text", textContent: text }), around(page.sentences[i + 1]),
              ...choices, element("div", { className: "edit" }, input, element("button", { type: "submit", textContent: "この読みで決める" }), hear), message);
  if (all.checked) form.prepend(element("p", { className: "around", textContent: BY[sentence.by] }));
  return form;
}

function tally() {
  const waiting = page.sentences.filter(({ by }) => by === "pending").length, unread = page.sentences.filter(({ by }) => by === null).length;
  count.textContent = (waiting ? `確認待ちは、あと ${waiting} 文です。` : "確認待ちはありません。")
    + (unread ? `ほかに、まだ読んでいない文が ${unread} つあります。yomifuda check をやり直してください。` : "");
}

function draw() {
  list.replaceChildren(...page.sentences.flatMap((sentence, i) => (
    sentence.by && (all.checked || sentence.by === "pending") ? [card(sentence, i)] : [])));
  tally();
}

all.addEventListener("change", draw);
const response = await fetch("/api/state");
page = await response.json();
if (response.ok) {
  document.getElementById("title").textContent = page.title;
  draw();
} else {
  count.textContent = page.error;
}
