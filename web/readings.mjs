// 読みのファイル（*.yomi.json）の形と、文章との照合。ブラウザーと Node で共用する。

export const FORMAT = "yomifuda-readings 1";
const MARK = /[。？！?!]$/;

/** ファイルの中身を行の配列にする。形が違えば、理由の Error。 */
export function parse(json) {
  let file;
  try {
    file = JSON.parse(json);
  } catch (error) {
    throw new Error(`JSON として読めません（${error.message}）`);
  }
  if (file?.format !== FORMAT) throw new Error(`format が "${FORMAT}" ではありません`);
  if (!Array.isArray(file.sentences)) throw new Error("sentences の配列がありません");
  file.sentences.forEach((entry, i) => {
    const candidate = (name) => entry.candidates?.[name] === null || typeof entry.candidates?.[name] === "string";
    const right = typeof entry?.text === "string" && (entry.by === "pending" ? candidate("chibi-yomi") && candidate("mecari")
      && (entry.previous === undefined || (Array.isArray(entry.previous) && entry.previous.every((row) => typeof row?.text === "string" && typeof row.reading === "string")))
      : ["agreed", "writer"].includes(entry.by) && typeof entry.reading === "string");
    if (!right) throw new Error(`sentences の ${i + 1} 行目の形が違います`);
  });
  return file.sentences;
}

/** 行の配列をファイルの中身にする。差分が文ごとに見えるように、1 文を 1 行で書く。 */
export const serialize = (entries) => `{ "format": ${JSON.stringify(FORMAT)},\n  "sentences": [\n${
  entries.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n")}\n  ] }\n`;

/** 値を `text` ごとにまとめた Map。 */
export const byText = (items) => Map.groupBy(items, ({ text }) => text);

/**
 * 文ごとの読みの行。無ければ null。同じ文が何度も出るときは出た順に対応させる。出る回数がファイルと違い、行どうしの
 * 読みも違うときは、どれがどれか分からないので、その文はすべて null にする。
 */
export function match(sentences, entries) {
  const rows = byText(entries), wanted = byText(sentences), seen = new Map();
  const readingOf = ({ reading, candidates, previous }) => JSON.stringify([reading, candidates, previous]);
  return sentences.map(({ text }) => {
    const same = rows.get(text);
    if (!same) return null;
    const nth = seen.get(text) ?? 0;
    seen.set(text, nth + 1);
    if (same.length === wanted.get(text).length) return same[nth];
    return same.every((entry) => readingOf(entry) === readingOf(same[0])) ? same.find(({ by }) => by === "writer") ?? same[0] : null;
  });
}

/** 手で書いた読みの、全角の記号・ひらがな・空白を、ファイルの書き方にそろえる。 */
export const tidy = (reading) => reading.normalize("NFKC").replace(/\s/g, "").replaceAll("’", "'").replaceAll("?", "？").replaceAll("!", "！")
  .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

/** 読みを chibi-tts の音の並びにする。`layer1` は chibi-runtime のもの（置き場がブラウザーと Node で違うので受け取る）。 */
export function layerOf(reading, layer1) {
  if (!reading) return { symbols: [], pitch: [] };
  const [mark = ""] = MARK.exec(reading) ?? [];
  return layer1(mark ? reading.slice(0, -1) : reading, { sentence: mark });
}

/** 読みを使えない理由。使えれば undefined。空の読みは「読むものが無い文」で、使える。 */
export function readingError(reading, layer1) {
  if (!reading) return undefined;
  const wrong = /[^ァ-ヴヷ-ヺー'/_]/u.exec(reading.replace(/[。？！]$/, ""));
  if (wrong) return `「${wrong[0]}」は使えません。カタカナと、' （下がり目）、/ （句の境）、_ （休み）で書いてください。`;
  if (!/[。？！]$/.test(reading)) return "最後に文末の印（。か ？ か ！）を付けてください。";
  try {
    layerOf(reading, layer1);
  } catch (error) {
    if (/no vowel before/.test(error.message)) return "「ー」の前に、伸ばす音がありません。「ー」は句の初めや「ッ」だけの後には置けません。";
    if (/nothing to read/.test(error.message)) return "読むカナがありません。読まない文なら、空にしてください。";
    return `読みとして使えません（${error.message}）。`;
  }
  return undefined;
}
