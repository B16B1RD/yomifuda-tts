// 読みの音を、モーラ（拍）の並びとして扱う。chibi-yomi の返事の書き換えと、2 つの読みの比べ方。

// morasOf は chibi-runtime の exports に無い。版を固定しているので、ファイルを直接読む。
export const { morasOf } = await import(new URL("layer1.mjs", import.meta.resolve("chibi-runtime/tts")));

const SMALL = "ァィゥェォャュョヮ";
const VOWELS = { a: "ア", i: "イ", u: "ウ", e: "エ", o: "オ" };
const vowelOf = (phones) => phones?.findLast((phone) => phone in VOWELS);
export const oneMora = (kana, small) => kana.length === 1 && kana !== "ー" && SMALL.includes(small) && morasOf(kana + small).length === 1;
// 前の母音を伸ばす音になりうる、オ段の後の ウ と、エ段の後の イ。
const lengthens = (before, phones) => phones.length === 1 && ["ou", "ei"].includes(before + phones[0]);

/** 読みのモーラ { kana, marks: 後ろの ' / _, first: 句の初めか, phones }。文末の印は除く。 */
function units(reading) {
  return reading.replace(/[。？！]/g, "").split(/(?<=[/_])/).flatMap((phrase) => {
    const phones = morasOf(phrase.replace(/['/_]/g, ""));
    const out = [];
    for (const char of phrase) {
      const last = out[out.length - 1];
      if ("'/_".includes(char)) {
        if (last) last.marks += char;
      } else if (last && oneMora(last.kana, char)) {
        last.kana += char;
      } else {
        out.push({ kana: char, marks: "", first: !last, phones: phones[out.length] });
      }
    }
    return out;
  });
}

/**
 * chibi-yomi の `tokens` と `long` を、`long` 無しで同じ音になる読みにする（キョ'ウワ -> キョ'ーワ）。
 * 同じ音かは chibi-runtime の layer1 で決まる。
 */
export function spokenForm(tokens, long) {
  const all = units(tokens);
  let before, carried;
  return all.map(({ kana, marks, first, phones }, j) => {
    const lengthened = long[j] && lengthens(before, phones);
    const spoken = lengthened ? before : vowelOf(phones);
    // layer1 の ー は、同じ句の中の直前の母音を伸ばす。句の初めや、直前の母音が変わった所では、母音のカナで書く。
    const bar = !first && carried === spoken;
    if (lengthened || (kana === "ー" && phones[0] !== "N")) kana = bar ? "ー" : VOWELS[spoken];
    before = spoken;
    carried = spoken ?? (first ? undefined : carried);
    return kana + marks;
  }).join("");
}

/** 読みの音。モーラごとの音素の配列。 */
export const morasOfReading = (reading) => units(reading).map(({ phones }) => phones);

/** トウキョウ と トーキョー を同じにする。chibi-yomi の evaluate.py の normalized と同じ。 */
export function normalized(moras) {
  let before;
  return moras.map((phones) => {
    const mora = lengthens(before, phones) ? [before] : phones;
    before = vowelOf(mora);
    return mora;
  });
}

/** イウ と ユウ を同じにする。evaluate.py の iu と同じ。 */
export const iu = (moras) => moras.map((mora, k) => (mora.join() === "i" && moras[k + 1]?.join() === "u" ? ["y", "u"] : mora));

export const sameMoras = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const compared = (reading) => iu(normalized(morasOfReading(reading)));

/** 2 つの読みの音が同じか。句・休み・文末・アクセントの違いは数えない。読めなかった（null）ものは、何とも同じでない。 */
export const sameReading = (a, b) => a !== null && b !== null && sameMoras(compared(a), compared(b));

/**
 * chibi-yomi の読みの イウ のうち、Mecari が ユー と読んだ所を ユー にする。chibi-tts はカナのとおりに話すので、イウ のままだと
 * 「言う」が「イ・ウ」と聞こえる。2 つの読みは、`sameReading` で同じもの。
 */
export function withYu(reading, mecari) {
  const a = normalized(morasOfReading(reading)).map(String), b = normalized(morasOfReading(mecari)).map(String);
  const all = units(reading), said = (k) => a[k] === "i" && a[k + 1] === "u" && b[k] === "y,u";
  return all.map(({ kana, marks, first }, k) => {
    if (said(k)) kana = "ユ";
    else if (k && said(k - 1)) kana = first ? "ウ" : "ー";      // 句の初めに ー は置けない
    return kana + marks;
  }).join("") + (/[。？！]$/.exec(reading)?.[0] ?? "");
}

/** ふつうの仮名づかいの読み（さんこくふう）を、長音を ー にした読みにする。語の読みは、カナのとおりに話されるため。 */
export function withBars(kana) {
  let before;
  return units(kana).map(({ kana: written, phones }) => {
    const long = lengthens(before, phones);
    before = vowelOf(phones);
    return long ? "ー" : written;
  }).join("");
}

/**
 * 2 つの並びで、できるだけ多くの値をそろえたときの、同じ値の番号の組 [[a の番号, b の番号]]。数が同じなら、違う所がなるべく
 * ひと続きになるものを選ぶ（シジョーエイキ と イチバエイキ で、離れた イ どうしをそろえない）。
 */
export function align(a, b) {
  const table = () => Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  // a の i 番目、b の j 番目から後ろの点数。そろえた数が多いほど高く、同じなら、違う所のかたまりが少ないほど高い。
  // `inside` は、直前も違う所だったとき。`outside` は、そうでないとき。
  const inside = table(), outside = table(), one = a.length + b.length + 1;
  const matched = (i, j) => (i < a.length && j < b.length && a[i] === b[j] ? outside[i + 1][j + 1] + one : -Infinity);
  for (let i = a.length; i >= 0; i--) {
    for (let j = b.length; j >= 0; j--) {
      if (i === a.length && j === b.length) continue;
      const skipped = Math.max(inside[i + 1]?.[j] ?? -Infinity, inside[i][j + 1] ?? -Infinity);
      inside[i][j] = Math.max(matched(i, j), skipped);
      outside[i][j] = Math.max(matched(i, j), skipped - 1);
    }
  }
  const out = [];
  for (let i = 0, j = 0, score = outside; i < a.length && j < b.length;) {
    if (matched(i, j) === score[i][j]) {
      out.push([i++, j++]);
      score = outside;
    } else {
      if (inside[i][j + 1] >= inside[i + 1][j]) j += 1;
      else i += 1;
      score = inside;
    }
  }
  return out;
}

/** 2 つの読みを、それぞれ、もう一方と音の違う所とそうでない所に分ける。[[{ text, differs }], [{ text, differs }]] */
export function differences(...readings) {
  const pairs = align(...readings.map((reading) => compared(reading).map(String)));
  return readings.map((reading, side) => {
    const same = new Set(pairs.map((pair) => pair[side])), out = [];
    units(reading).forEach(({ kana, marks }, i) => {
      const differs = !same.has(i), last = out[out.length - 1];
      if (last?.differs === differs) last.text += kana + marks;
      else out.push({ text: kana + marks, differs });
    });
    const mark = /[。？！]$/.exec(reading)?.[0];
    if (mark) out.push({ text: mark, differs: false });
    return out;
  });
}
