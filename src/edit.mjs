// 確認画面で、読みをクリックで直すための計算。src/review/review.mjs がブラウザーで使う。
import { align, compared, units } from "./reading.mjs";

const markOf = (reading) => /[。？！]$/.exec(reading)?.[0] ?? "";
const written = (some) => some.map(({ kana, marks }) => kana + marks).join("");
const breakOf = ({ marks }) => marks.replaceAll("'", "");
/** 句の境に当たるモーラの番号。初めと終わりも入る。 */
const edgesOf = (all) => [0, ...all.flatMap((unit, i) => (i + 1 < all.length && breakOf(unit) ? [i + 1] : [])), all.length];

/** 音のそろったモーラの番号の組。 */
const pairsOf = (a, b) => align(...[a, b].map((reading) => compared(reading).map(String)));

/**
 * 2 つの読みの句の境のうち、同じ所にあるもの [[a の番号, b の番号]]。どちらの番号も、必ず増える。境のすぐ前かすぐ後の音が
 * そろっている所だけを、同じ所とみなす。
 */
function cuts(a, b, pairs = pairsOf(a, b)) {
  const [left, right] = [a, b].map(units);
  const partner = new Map(pairs), edges = new Set(edgesOf(right)), end = [left.length, right.length], out = [[0, 0]];
  for (const i of edgesOf(left)) {
    const j = [partner.get(i - 1) + 1, partner.get(i)].find((place) => edges.has(place));
    const [beforeI, beforeJ] = out.at(-1);
    if (i > beforeI && j > beforeJ && i < end[0] && j < end[1]) out.push([i, j]);
  }
  return [...out, end];
}

/** 話される音。句ごとの、音素と、下がる所と、後ろの区切り。layer1 と同じで、句の 2 つ目からの ' は効かない。 */
function spoken(some) {
  const phrases = [];
  some.forEach((unit, i) => {
    if (!i || breakOf(some[i - 1])) phrases.push({ phones: [], fall: 0 });
    const phrase = phrases.at(-1);
    phrase.phones.push(unit.phones.join());
    if (unit.marks.includes("'")) phrase.fall ||= phrase.phones.length;
    phrase.after = breakOf(unit);
  });
  return JSON.stringify(phrases);
}

/** 続いたモーラを、もう一方と音の違う所とそうでない所に分ける。[{ text, differs }]。`same` は、音のそろったモーラの番号。 */
function marked(some, from, same) {
  const out = [];
  some.forEach((unit, i) => {
    const differs = !same.has(from + i), last = out.at(-1);
    if (last?.differs === differs) last.text += written([unit]);
    else out.push({ text: written([unit]), differs });
  });
  return out;
}

/**
 * 2 つの候補を、句の境のそろう所で分ける。[{ texts: [a の部分, b の部分], marked: それぞれの、音の違う所, differs: 話すと違うか }]
 * 句の途中では分けないので、どちらを選んでも、下がる所と区切りは、その候補のとおりになる。
 */
export function chunks(a, b) {
  const pairs = pairsOf(a, b), places = cuts(a, b, pairs), all = [a, b].map(units), same = [0, 1].map((side) => new Set(pairs.map((pair) => pair[side])));
  return places.slice(1).map((to, k) => {
    const parts = all.map((some, side) => some.slice(places[k][side], to[side]));
    return { texts: parts.map(written), marked: parts.map((some, side) => marked(some, places[k][side], same[side])), differs: spoken(parts[0]) !== spoken(parts[1]) };
  });
}

/** `chunks(a, b)` の部分ごとの、`reading` の中の場所 [初め, 終わり]。手で書き換えて、場所が分からなくなった部分は null。 */
function placesIn(reading, a, b) {
  const known = [a, b].map((candidate) => new Map(cuts(reading, candidate).map(([at, of]) => [of, at])));
  const at = cuts(a, b).map((cut) => {
    const found = new Set(cut.map((of, side) => known[side].get(of)).filter((place) => place !== undefined));
    return found.size === 1 ? [...found][0] : null;
  });
  return at.slice(1).map((to, k) => (at[k] !== null && to !== null && at[k] < to ? [at[k], to] : null));
}

/** `chunks(a, b)` の部分ごとの、`reading` がどちらの候補と同じに話すか [a と同じか, b と同じか]。場所が分からなければ null。 */
export function chosen(reading, a, b) {
  const all = units(reading), parts = chunks(a, b);
  return placesIn(reading, a, b).map((place, k) => place && parts[k].texts.map((text) => spoken(units(text)) === spoken(all.slice(...place))));
}

/** `reading` の `k` 番目の部分だけを、候補 a（side が 0）か b（1）のものにした読み。 */
export function choose(reading, a, b, k, side) {
  const all = units(reading), [from, to] = placesIn(reading, a, b)[k];
  return written(all.slice(0, from)) + chunks(a, b)[k].texts[side] + written(all.slice(to)) + markOf(reading);
}

/** 読みの句 [[{ kana, at: 何番目のモーラか, fall: この後で下がるか, high: 高く話すか, after: 後ろの区切り }]]。 */
export function phrases(reading) {
  const all = units(reading), edges = edgesOf(all);
  return edges.slice(1).map((to, k) => {
    const some = all.slice(edges[k], to), fall = some.findIndex(({ marks }) => marks.includes("'"));
    return some.map((unit, i) => ({ kana: unit.kana, at: edges[k] + i, fall: i === fall, after: breakOf(unit),
                                    high: fall === 0 ? i === 0 : i > 0 && (fall < 0 || i <= fall) }));
  });
}

/** モーラを書き換えた読み。`change` は、句ごとに [{ kana, fall, after }] を受け取って直す。 */
function rewritten(reading, change) {
  const all = phrases(reading);
  change(all);
  return written(all.flat().map(({ kana, fall, after }) => ({ kana, marks: (fall ? "'" : "") + after }))) + markOf(reading);
}

/** `at` 番目のモーラの後で、声が下がるようにした読み。もう下がっていれば、その句を平らにする。 */
export const moveFall = (reading, at) => rewritten(reading, (all) => {
  const phrase = all.find((some) => some.some((mora) => mora.at === at));
  for (const mora of phrase) mora.fall = mora.at === at && !mora.fall;
});

/** `at` 番目のモーラの後ろの区切りを、無し・句の境・休みの順に変えた読み。区切りを外してつないだ句では、先の下がる所だけを残す。 */
export const nextBreak = (reading, at) => rewritten(reading, (all) => {
  const k = all.findIndex((some) => some.at(-1).at >= at), mora = all[k].find((one) => one.at === at);
  mora.after = { "": "/", "/": "_" }[mora.after] ?? "";
  if (!mora.after && all[k].some(({ fall }) => fall)) for (const next of all[k + 1]) next.fall = false;
});
