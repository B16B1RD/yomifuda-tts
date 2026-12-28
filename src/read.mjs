// 1 文を、chibi-yomi と Mecari の両方で読む。
import { layer1 } from "chibi-runtime/tts";
import { readingError, tidy } from "../web/readings.mjs";
import { spokenForm } from "./reading.mjs";

const JAPANESE = String.raw`[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]`;
const SPACE_BETWEEN = new RegExp(`(?<=${JAPANESE})\\s+(?=${JAPANESE})`, "gu");

/** 読み手に渡す文。HTML の改行から来た、日本語の文字どうしの間の空白は除く。 */
const plain = (text) => text.normalize("NFKC").replace(SPACE_BETWEEN, "");

/** 文末の印。最後の語より後ろの記号で決める（chibi-runtime の layer1 と同じ）。 */
function markOf(text) {
  const trailing = /[^\p{L}\p{N}]*$/u.exec(text)[0];
  return trailing.includes("?") ? "？" : trailing.includes("!") ? "！" : "。";
}

/** 長すぎる文を短くする。、などの後で、無ければ半分に（chibi-runtime の js/frontend.js の shorter と同じ）。 */
function shorter(text) {
  const pieces = text.split(/(?<=[、，,；;：:])/);
  if (pieces.length > 1) return pieces;
  const chars = [...text], half = Math.ceil(chars.length / 2);
  return chars.length < 2 ? [] : [chars.slice(0, half).join(""), chars.slice(half).join("")];
}

/** chibi-yomi の読み。文末の印は付かない。読めなければ null。 */
function readYomi(yomi, text) {
  const { tokens, long, too_long: tooLong } = JSON.parse(yomi.read(text));
  if (!tooLong) return spokenForm(tokens, long);
  const parts = shorter(text).map((part) => readYomi(yomi, part));
  return !parts.length || parts.includes(null) ? null : parts.filter(Boolean).join("_");
}

/** 読みのファイルに書ける形にする。chibi-tts が話せない読みは、読めなかったのと同じに扱う。 */
function finished(reading, mark) {
  if (!reading) return reading;
  const whole = tidy(reading) + mark;
  return readingError(whole, layer1) ? null : whole;
}

/** Mecari の読み。Mecari が断った文は、ほかの文を止めずに、読めなかったものとして書き手に回す。 */
function readMecari(mecari, text) {
  try {
    return mecari.reading(text);
  } catch {
    return null;
  }
}

/** 文の 2 つの読み。読むものが無ければ空、読めなければ null。 */
export function read({ yomi, mecari }, text) {
  const sentence = plain(text), mark = markOf(sentence);
  return { "chibi-yomi": finished(readYomi(yomi, sentence), mark), mecari: finished(readMecari(mecari, sentence), mark) };
}
