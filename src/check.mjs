// yomifuda check: 新しい文・変わった文・確認待ちの文だけを 2 つの読み手で読み、食い違う文を確認待ちにする。
import { byText } from "../web/readings.mjs";
import { openPage, rowsOf, save, shown } from "./page.mjs";
import { read } from "./read.mjs";
import { sameReading, withYu } from "./reading.mjs";
import { loadReaders } from "./models.mjs";
import { openSite, unusedReadings } from "./site.mjs";
import { loadWords, rubyWords, usedWords } from "./words.mjs";

/**
 * 読んだ文の行。2 つの読みの音が同じなら確かめたことにし、違えば書き手に回す。`previous`（書き手が前に決めた読み）があれば、
 * 同じでも回す。書き手が直すのは 2 つの読みが同じ間違いをした文でもあるので、一致では決められない。
 */
export function entryOf(text, words, candidates, previous = []) {
  const { "chibi-yomi": yomi, mecari } = candidates;
  if (previous.length) return { text, by: "pending", candidates, previous };
  if (!sameReading(yomi, mecari)) return { text, by: "pending", candidates };
  const used = usedWords(text, words);
  return { text, reading: withYu(yomi, mecari), by: "agreed", ...(used.length && { words: used }) };
}

/** 文だけに使う語の読み。ルビは、辞書より先に使う。 */
export const wordsOf = (dictionary, sentence) => [...dictionary, ...rubyWords(sentence)];

/** 前の行をそのまま使えるか。書き手が決めた読みは変えない。一致した読みは、読んだときと語の読みが違えば読み直す。 */
function settled(entry, words) {
  if (!entry || entry.by === "pending") return false;
  return entry.by === "writer" || JSON.stringify(entry.words ?? []) === JSON.stringify(usedWords(entry.text, words));
}

/** 書き手が決めた読み。まだ決め直していない行は、その前に決めたもの。 */
const decisions = ({ by, text, reading, previous = [] }) => (by === "writer" ? [{ text, reading }] : previous);
const sameDecision = ({ text, reading }) => JSON.stringify([text, reading]);
const distinct = (decided) => Array.from(new Map(decided.map((row) => [sameDecision(row), row])).values());

/**
 * 文ごとの、書き手が前に決めた読み。対応する行（`rows`）が無い文では、その文の代わりに外れた行のもの。同じ文の行があれば
 * その全部、無ければ、前後のいちばん近い対応の付いた行にはさまれた所で消えた行を、外れた行とみなす。
 */
function previousOf(sentences, entries, rows) {
  const before = byText(entries), now = byText(sentences);
  const more = (text) => (before.get(text)?.length ?? 0) - (now.get(text)?.length ?? 0);
  // 数の変わった文は、どの行が残ったのか決められないので、場所の目印にしない。
  const places = new Map(entries.map((entry, i) => [entry, i])), at = rows.map((row) => (row && !more(row.text) ? places.get(row) : null));
  const marks = new Set(at);
  const between = (i) => {
    const from = at.slice(0, i).findLast((place) => place !== null) ?? -1, to = at.slice(i + 1).find((place) => place !== null) ?? entries.length;
    if (from < to) return entries.slice(from + 1, to);
    // 順番を入れ替えた所では、前後の行のもとの場所から、どちらの向きにも、次の目印まで見る。
    const reach = (start, step) => {
      const out = [];
      for (let k = start + step; k >= 0 && k < entries.length && !marks.has(k); k += step) out.push(entries[k]);
      return out;
    };
    return [from, to].flatMap((place) => [...reach(place, 1), ...reach(place, -1)]);
  };
  return sentences.map(({ text }, i) => {
    if (rows[i]) return rows[i].previous;
    return distinct((before.get(text) ?? between(i).filter((entry) => more(entry.text) > 0)).flatMap(decisions));
  });
}

/**
 * 書き手が決めた読みのうち、新しい行のどれにも、決めた読みとしても `previous` としても残らなかったものの知らせ。無ければ空。
 * 消した文や動かした文の読みがどの文のものかは、場所からは決めきれないので、引き継げなかったものは必ず見せる。
 */
function droppedNotice(before, after) {
  const left = new Set(after.flatMap(decisions).map(sameDecision));
  const dropped = distinct(before.flatMap(decisions)).filter((row) => !left.has(sameDecision(row)));
  if (!dropped.length) return "";
  return [`決めた読みのうち、次の ${dropped.length} 件は、文がページに無くなったので外しました。文を戻すか動かしたときは、この読みを使ってください。`,
          ...dropped.map(({ text, reading }) => `${text}\n  ${reading || "（読まない）"}`)].join("\n");
}

/**
 * `path` の読みのファイルを作り直す。`answers` は、もう読んだ文の読みで、ページをまたいで使い回せる。
 * { page, entries, pending, unchanged: 変わらない文の数, agreed: 一致した文の数, notice: 外れた書き手の読みの知らせ（無ければ空） }
 */
export async function checkPage(path, { load, site = null, answers = new Map() }) {
  // 同じ文は 1 度だけ読む。語の読みやルビが違えば、別の文として読む。
  let readers = null, page = await openPage(path, site), kept, entries;
  for (;;) {
    const dictionary = await loadWords(page), rows = rowsOf(page), previous = previousOf(page.sentences, page.entries ?? [], rows);
    const wanted = page.sentences.map((sentence) => wordsOf(dictionary, sentence));
    kept = rows.map((entry, i) => (settled(entry, wanted[i]) ? entry : null));
    if (kept.includes(null)) readers ??= await load();
    entries = page.sentences.map(({ text }, i) => {
      if (kept[i]) return kept[i];
      const key = JSON.stringify([text, wanted[i]]);
      if (!answers.has(key)) answers.set(key, read(readers, text, wanted[i]));
      return entryOf(text, wanted[i], answers.get(key), previous[i]);
    });
    // 読んでいる間に、review で決めた読みがあれば、それを入れて作り直す。
    const now = await openPage(path, site);
    if (JSON.stringify(now.entries) === JSON.stringify(page.entries)) break;
    page = now;
  }
  await save(page.readings, entries);

  const pending = entries.filter(({ by }) => by === "pending");
  const unchanged = kept.filter(Boolean).length;
  return { page, entries, pending, unchanged, agreed: entries.length - unchanged - pending.length, notice: droppedNotice(page.entries ?? [], entries) };
}

function printPending(pending, print) {
  for (const { text, candidates, previous = [] } of pending) {
    print([`\n${text}`, `  chibi-yomi  ${candidates["chibi-yomi"] ?? "（読めませんでした）"}`, `  Mecari      ${candidates.mecari ?? "（読めませんでした）"}`,
           ...previous.map((row) => `  前に決めた読み${row.text === text ? "" : `（「${row.text}」）`}\n              ${row.reading || "（読まない）"}`)].join("\n"));
  }
}

/** 1 つのページの読みのファイルを作り直し、結果を見せる。 */
export async function check(path, { load = loadReaders, print = console.log, site = null } = {}) {
  const { page, entries, pending, unchanged, agreed, notice } = await checkPage(path, { load, site });
  print(`全 ${entries.length} 文、変わらない ${unchanged}、一致 ${agreed}、確認待ち ${pending.length}`);
  printPending(pending, print);
  print(pending.length ? `\n確認待ちの文の読みを決めてください: yomifuda review ${shown(page.page)}`
    : `\n確認待ちはありません。配るファイルを作れます: ${site ? "yomifuda publish" : `yomifuda publish ${shown(page.page)} <置き場>`}`);
  if (notice) print(`\n${notice}`);
}

/** サイトの全部のページの読みのファイルを作り直す。`each` は、ページごとに checkPage の結果を受け取る。 */
export async function checkPages(site, { load, each = () => {} }) {
  const pages = await openSite(site), answers = new Map(), results = [];
  let readers = null;
  const once = () => (readers ??= load());
  for (const { page } of pages) {
    const result = await checkPage(page, { load: once, site, answers });
    results.push(result);
    each(result);
  }
  return results;
}

/** サイトの全部のページの読みのファイルを作り直し、変わったページだけを見せる。 */
export async function checkSite(site, { load = loadReaders, print = console.log } = {}) {
  const results = await checkPages(site, { load, each({ page, entries, pending, unchanged, agreed, notice }) {
    if (unchanged === entries.length && !notice) return;
    print(`■ ${shown(page.page)}\n全 ${entries.length} 文、変わらない ${unchanged}、一致 ${agreed}、確認待ち ${pending.length}`);
    printPending(pending, print);
    print(notice ? `\n${notice}\n` : "");
  } });
  const sum = (count) => results.reduce((total, result) => total + count(result), 0), waiting = sum(({ pending }) => pending.length);
  print(`${results.length} ページの全 ${sum(({ entries }) => entries.length)} 文、変わらない ${sum(({ unchanged }) => unchanged)}、`
    + `一致 ${sum(({ agreed }) => agreed)}、確認待ち ${waiting}`);
  print(waiting ? "\n確認待ちの文の読みを決めてください: yomifuda review" : "\n確認待ちはありません。配るファイルを作れます: yomifuda publish");
  const unused = await unusedReadings(site, results.map(({ page }) => page));
  if (unused.length) {
    print(`\n次の読みのファイルは、どのページも使っていません。\n${unused.map((file) => `  ${shown(file)}`).join("\n")}\n`
      + "記事の URL を変えたときは、新しい名前の読みのファイルをこのファイルで置き換えて check をやり直すと、決めた読みを引き継げます。");
  }
}
