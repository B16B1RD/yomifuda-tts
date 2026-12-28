// 書き手が決めた語の読み。ページの隣の yomifuda.words.tsv と、文の中のルビ。
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tidy } from "../web/readings.mjs";
import { Failure } from "./failure.mjs";
import { replaceFile, shown } from "./page.mjs";
import { morasOf, oneMora, withBars } from "./reading.mjs";

const HEADER = "chibi-yomi-words 3";
const JAPANESE = String.raw`[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]`;
const SPACE_BETWEEN = new RegExp(`(?<=${JAPANESE})\\s+(?=${JAPANESE})`, "gu");

/** 読み手に渡す文。HTML の改行から来た、日本語の文字どうしの間の空白は除く。 */
export const plain = (text) => text.normalize("NFKC").replace(SPACE_BETWEEN, "");

// 語の見つけ方は、chibi-yomi の words.py に合わせる。Mecari に渡す文でも、同じ所を同じ語とみなすため。
const LATIN = "A-Za-zÀ-ÖØ-öø-ɏḀ-ỿ\\u0300-\\u036f";
const LETTERS = new RegExp(`[${LATIN}]+`, "g");
const INSIDE = new RegExp(`^[0-9${LATIN}]{2}$`);
const insideRun = (text, at) => INSIDE.test(text.slice(Math.max(0, at - 1), at + 1));
// 英字 4 文字以上の語と、空白でつないだ英語の句は、大文字と小文字を問わない。
const isEnglish = (word) => /^([A-Za-z]{4,}|[A-Za-z]+( [A-Za-z]+)+)$/.test(word);
const keyOf = (word) => (isEnglish(word) ? word.toLowerCase() : word);

/**
 * 語とその読みを使えない理由。使えれば undefined。chibi-yomi の word_error と同じ決まり。word_error はモデルを読み込まないと
 * 呼べないので、ここで見る。
 */
export function wordError(word, reading) {
  if (!word || word !== word.trim() || /[\t\r\n]/.test(word)) return "語が空か、前後に空白があります。";
  const [before, after, more] = reading.split("'"), kana = before + (after ?? "");
  if (more !== undefined || !/^[ァ-ヴヷ-ヺー]+$/.test(kana)) return `読み「${reading}」は使えません。カタカナと ー で書き、' （下がり目）は 1 つまでにしてください。`;
  if ("ァィゥェォャュョヮ".includes(kana[0])) return `読み「${reading}」は、小さいカナでは始められません。`;
  if (before && after && oneMora(before.at(-1), after[0])) return `読み「${reading}」の ' は、「${before.at(-1)}${after[0]}」の間には置けません。`;
  try {
    morasOf(kana);
  } catch {
    return `読み「${reading}」の「ー」の前に、伸ばす音がありません。`;
  }
  return undefined;
}

export const wordsPath = ({ page }) => join(dirname(page), "yomifuda.words.tsv");

/** ページの隣の語の読み [[語, 読み]]。ファイルが無ければ空。 */
export async function loadWords(page) {
  const path = wordsPath(page);
  if (!existsSync(path)) return [];
  const fail = (line, reason) => { throw new Failure(`${shown(path)} の ${line} 行目を使えません。${reason}`); };
  let lines;
  try {
    lines = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path)).split(/\r\n|\n|\r/);
  } catch (error) {
    throw new Failure(`${shown(path)} を UTF-8 のファイルとして読めません（${error.message}）`);
  }
  if (lines.at(-1) === "") lines.pop();
  if (lines[0] !== HEADER) fail(1, `最初の行は「${HEADER}」にしてください。`);
  return lines.slice(1).map((line, i) => {
    const parts = line.split("\t").map((part) => part.normalize("NFKC"));
    if (parts.length !== 2) fail(i + 2, "語、タブ、読みの順に書いてください。");
    const error = wordError(...parts);
    if (error) fail(i + 2, error);
    return parts;
  });
}

/** 語の読みを 1 つ書き足す。同じ語があれば置き換える。 */
export async function saveWord(page, word, reading) {
  const words = new Map((await loadWords(page)).map((row) => [keyOf(row[0]), row]));
  words.set(keyOf(word), [word, reading]);
  await replaceFile(wordsPath(page), `${[HEADER, ...Array.from(words.values(), (row) => row.join("\t"))].join("\n")}\n`);
}

/** 文の中のルビを、その文だけの語の読みにする。カナでないルビと、使えない読みは無視する。 */
export function rubyWords({ rubies }) {
  const readings = new Map();
  for (const { base, reading } of rubies) {
    const word = plain(base), kana = tidy(reading);
    if (!/^[ァ-ヺー]+$/.test(kana) || wordError(word, kana)) continue;
    // 「追う」のように う で終わる語の ウ は、長音ではない。
    const spoken = word.endsWith("う") && kana.endsWith("ウ") ? `${withBars(kana.slice(0, -1))}ウ` : withBars(kana);
    readings.set(word, [...(readings.get(word) ?? []), spoken]);
  }
  // 同じ語に違うルビが付いた文では、語の読みを 1 つに決められない。
  return Array.from(readings).filter(([, all]) => all.every((one) => one === all[0])).map(([word, [reading]]) => [word, reading]);
}

/** `text`（plain にした文）の中の `words`（後のものが先のものに勝つ）。左から、いちばん長い語を取る。[{ start, end, reading }] */
export function findWords(text, words) {
  const readings = new Map(words.map(([word, reading]) => [keyOf(word), reading]));
  const longest = Math.max(0, ...Array.from(readings.keys(), (key) => key.length));
  // 英語の語は、英字の連なりの全体にだけ当てる。
  const starts = new Set(), ends = new Set();
  for (const { 0: run, index } of text.matchAll(LETTERS)) {
    starts.add(index);
    ends.add(index + run.length);
  }
  const found = [];
  for (let at = 0; at < text.length; at++) {
    for (let end = Math.min(at + longest, text.length); end > at; end--) {
      const written = text.slice(at, end), english = isEnglish(written);
      const reading = readings.get(keyOf(written));
      if (reading === undefined || (english ? !starts.has(at) || !ends.has(end) : insideRun(text, at) || insideRun(text, end))) continue;
      found.push({ start: at, end, reading });
      at = end - 1;
      break;
    }
  }
  return found;
}

/** 文に当たった語と、その読み [[語, 読み]]。読みのファイルに残し、語の読みが変わったことを見分ける。 */
export function usedWords(text, words) {
  const written = plain(text);
  return findWords(written, words).map(({ start, end, reading }) => [written.slice(start, end), reading]);
}

/** 語を、その読みのカナに置き換えた文。語の読みを受け取らない Mecari に渡す。 */
export function replaceWords(text, words) {
  let out = "", at = 0;
  for (const { start, end, reading } of findWords(text, words)) {
    out += text.slice(at, start) + reading.replace("'", "");
    at = end;
  }
  return out + text.slice(at);
}
