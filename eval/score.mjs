// 読み手の答えを正解と比べる。正解の読み方と比べ方は、chibi-yomi の evalsets.py と evaluate.py に合わせる。
import { iu, morasOfReading, normalized, sameMoras } from "../src/reading.mjs";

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

/** JSUT の、`ids` の文。{ id, text, answer, moras } */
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
    return { id: key, text: texts.get(key), answer: symbols.get(key), moras: morasOfSymbols(symbols.get(key)) };
  });
}

/** ITA の *_transcript_ruby_utf8.txt の文。{ id, text, answer, moras } */
export function itaRows(file) {
  return file.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const colon = line.indexOf(":"), comma = line.lastIndexOf(",");
    const answer = line.slice(comma + 1);
    const kana = answer.normalize("NFKC").replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/[^ァ-ヺー]/g, "");
    return { id: line.slice(0, colon), text: line.slice(colon + 1, comma).normalize("NFC").replace(/\([^)]*\)/g, ""), answer, moras: morasOfReading(kana) };
  });
}

/** 比べ方。evaluate.py は、イウ と ユウ を ITA でだけ同じとみなす。strict は長音もそろえない。 */
export const RULES = { jsut: normalized, ita: (moras) => iu(normalized(moras)), strict: (moras) => moras };

/**
 * `answers` は `rows` と同じ順の { "chibi-yomi", mecari }（読めなければ null）。`right` は正解との比べ方、`agree` は 2 つの
 * 読みの比べ方。食い違った文（pending）が、書き手が見る文になる。
 */
export function score(rows, answers, { right, agree }) {
  const same = (rule, a, b) => a !== null && b !== null && sameMoras(rule(a), rule(b));
  const moras = (reading) => (reading === null ? null : morasOfReading(reading));
  const judged = rows.map((row, i) => {
    const yomi = moras(answers[i]["chibi-yomi"]), mecari = moras(answers[i].mecari);
    return { ...row, ...answers[i], wrong: !same(right, yomi, row.moras), mecariWrong: !same(right, mecari, row.moras), pending: !same(agree, yomi, mecari) };
  });
  const count = (test) => judged.filter(test).length;
  return {
    sentences: rows.length,
    wrong: count(({ wrong }) => wrong),
    found: count(({ wrong, pending }) => wrong && pending),
    pending: count(({ pending }) => pending),
    mecariWrong: count(({ mecariWrong }) => mecariWrong),
    missed: judged.filter(({ wrong, pending }) => wrong && !pending)
      .map(({ id, text, answer, "chibi-yomi": yomi, mecari }) => ({ id, text, answer, "chibi-yomi": yomi, mecari })),
  };
}
