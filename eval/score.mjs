// 読み手の答えを正解と比べる。正解の読み方と比べ方は、chibi-yomi の evalsets.py と evaluate.py に合わせる。
import { align, iu, morasOf, morasOfReading, normalized, sameMoras } from "../src/reading.mjs";

const MORA_END = new Set(["a", "i", "u", "e", "o", "N", "cl"]);

/** jsut-label の e2e の記号（^-m-i-[-z-u-o-#-…-$）を、モーラごとの音素にする。 */
export function morasOfSymbols(symbols) {
  const out = [];
  let mora = [];
  for (const token of symbols.split("-")) {
    if ("^$?#_[]".includes(token)) continue;
    mora.push(/^[AIUEO]$/.test(token) ? token.toLowerCase() : token);
    if (MORA_END.has(mora[mora.length - 1])) {
      out.push(mora);
      mora = [];
    }
  }
  if (mora.length) throw new Error(`母音の無いモーラがあります: ${mora.join("-")}`);
  return out;
}

/** JSUT の、`ids` の文。{ id, text, moras: 正解 } */
export function jsutRows(kana, phoneme, ids) {
  const texts = new Map(), symbols = new Map();
  let id;
  for (const line of kana.split(/\r?\n/)) {
    if (line.startsWith("BASIC5000_")) id = line.replace(/:$/, "");
    else if (line.trim().startsWith("text_level0:")) texts.set(id, line.slice(line.indexOf(":") + 1).trim().normalize("NFC"));
  }
  for (const line of phoneme.split(/\r?\n/)) {
    if (line.startsWith("BASIC5000_")) symbols.set(line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim());
  }
  return ids.map((key) => {
    if (!texts.has(key) || !symbols.has(key)) throw new Error(`jsut-label に ${key} がありません`);
    return { id: key, text: texts.get(key), moras: morasOfSymbols(symbols.get(key)) };
  });
}

/** ITA の *_transcript_ruby_utf8.txt の文。{ id, text, moras: 正解 } */
export function itaRows(file) {
  return file.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const colon = line.indexOf(":"), comma = line.lastIndexOf(",");
    const answer = line.slice(comma + 1);
    const kana = answer.normalize("NFKC").replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/[^ァ-ヺー]/g, "");
    return { id: line.slice(0, colon), text: line.slice(colon + 1, comma).normalize("NFC").replace(/\([^)]*\)/g, ""), moras: morasOfReading(kana) };
  });
}

// 音素 -> カナ。同じ音のカナがいくつもあれば、ふつうの方（ジ、ズ、オ）にする。
const KANA = new Map();
const letters = Array.from({ length: 0x30fa - 0x30a1 + 1 }, (_, i) => String.fromCharCode(0x30a1 + i));
const large = letters.filter((c) => !"ァィゥェォャュョヮヂヅヰヱヲ".includes(c));
for (const kana of [...large, ...large.flatMap((c) => Array.from("ャュョァィゥェォ", (small) => c + small))]) {
  let moras;
  try {
    moras = morasOf(kana);
  } catch {
    continue;                          // ヵ のように、読まないカナ
  }
  if (moras.length === 1 && !KANA.has(moras[0].join())) KANA.set(moras[0].join(), kana);
}

/** 2 つのモーラの並びの、`rule` で比べて違う所だけ（ニンキ→ヒトケ）。片方に無い所は、直前のモーラを付けて示す。 */
export function shortDiff(a, b, rule) {
  const pairs = [...align(rule(a).map(String), rule(b).map(String)), [a.length, b.length]];
  const kana = (moras) => moras.map((mora) => KANA.get(mora.join())).join("");
  const out = [];
  let i = 0, j = 0;
  for (const [nextA, nextB] of pairs) {
    if (nextA > i || nextB > j) {
      const back = (nextA === i || nextB === j) && i && j ? 1 : 0;
      out.push(`${kana(a.slice(i - back, nextA)) || "（なし）"}→${kana(b.slice(j - back, nextB)) || "（なし）"}`);
    }
    [i, j] = [nextA + 1, nextB + 1];
  }
  return out.join("、");
}

/** `a` を `b` にするのに、モーラをいくつ抜き、足し、替えればよいか。 */
export function distance(a, b) {
  const [from, to] = [a.map(String), b.map(String)];
  let row = Array.from({ length: to.length + 1 }, (_, j) => j);
  for (const [i, mora] of from.entries()) {
    const next = [i + 1];
    to.forEach((other, j) => next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (mora === other ? 0 : 1))));
    row = next;
  }
  return row.at(-1);
}

/**
 * 比べ方。どれも、正解と比べるときにも、2 つの読みを比べるときにも使う。片方でだけ イウ と ユウ を同じとみなすと、食い違いに
 * ならない「言う」が見逃しに数えられてしまう。iu は両方を同じとみなす（ITA の evaluate.py の比べ方）、apart は別とみなす（JSUT の
 * evaluate.py の比べ方）、strict は長音もそろえない。
 */
export const RULES = { iu: (moras) => iu(normalized(moras)), apart: normalized, strict: (moras) => moras };

/** `answers` は `rows` と同じ順の { "chibi-yomi", mecari }（読めなければ null）。食い違った文（pending）が、書き手が見る文になる。 */
export function score(rows, answers, rule) {
  const same = (a, b) => a !== null && b !== null && sameMoras(rule(a), rule(b));
  const moras = (reading) => (reading === null ? null : morasOfReading(reading));
  const judged = rows.map((row, i) => {
    const yomi = moras(answers[i]["chibi-yomi"]), mecari = moras(answers[i].mecari);
    return { ...row, ...answers[i], yomi, wrong: !same(yomi, row.moras), mecariWrong: !same(mecari, row.moras), pending: !same(yomi, mecari) };
  });
  const count = (test) => judged.filter(test).length;
  return {
    sentences: rows.length,
    wrong: count(({ wrong }) => wrong),
    found: count(({ wrong, pending }) => wrong && pending),
    pending: count(({ pending }) => pending),
    // 食い違った文で、正しかったのはどちらか。
    onlyMecari: count(({ pending, wrong, mecariWrong }) => pending && wrong && !mecariWrong),
    onlyYomi: count(({ pending, wrong }) => pending && !wrong),
    neither: count(({ pending, wrong, mecariWrong }) => pending && wrong && mecariWrong),
    mecariWrong: count(({ mecariWrong }) => mecariWrong),
    missed: judged.filter(({ wrong, pending }) => wrong && !pending)
      .map(({ id, yomi, moras }) => ({ id, difference: shortDiff(yomi, moras, rule) })),
  };
}
