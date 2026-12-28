// yomifuda check: 新しい文・変わった文・確認待ちの文だけを 2 つの読み手で読み、食い違う文を確認待ちにする。
import { openPage, rowsOf, save, shown } from "./page.mjs";
import { read } from "./read.mjs";
import { sameReading, says, withYu } from "./reading.mjs";
import { loadReaders } from "./models.mjs";
import { findWords, loadWords, plain, rubyWords } from "./words.mjs";

/** 読んだ文の行。2 つの読みの音が同じなら確かめたことにし、違えば書き手に回す。 */
export function entryOf(readers, text, words) {
  const candidates = read(readers, text, words), { "chibi-yomi": yomi, mecari } = candidates;
  return sameReading(yomi, mecari) ? { text, reading: withYu(yomi, mecari), by: "agreed" } : { text, by: "pending", candidates };
}

/** 文だけに使う語の読み。ルビは、辞書より先に使う。 */
export const wordsOf = (dictionary, sentence) => [...dictionary, ...rubyWords(sentence)];

/** 前の行をそのまま使えるか。書き手が決めた読みは変えない。一致した読みは、後から決めた語の読みと違うときだけ読み直す。 */
function settled(entry, words) {
  if (!entry || entry.by === "pending") return false;
  return entry.by === "writer" || says(entry.reading, findWords(plain(entry.text), words).map(({ reading }) => reading));
}

export async function check(path, { load = loadReaders, print = console.log } = {}) {
  const page = await openPage(path), dictionary = await loadWords(page), rows = rowsOf(page);
  const wanted = page.sentences.map((sentence) => wordsOf(dictionary, sentence));
  const kept = rows.map((entry, i) => (settled(entry, wanted[i]) ? entry : null));
  const readers = kept.includes(null) ? await load() : null;
  // 同じ文は 1 度だけ読む。ルビが違えば、別の文として読む。
  const fresh = new Map();
  const entries = page.sentences.map(({ text }, i) => {
    if (kept[i]) return kept[i];
    const key = JSON.stringify([text, wanted[i]]);
    if (!fresh.has(key)) fresh.set(key, entryOf(readers, text, wanted[i]));
    return fresh.get(key);
  });
  await save(page.readings, entries);

  const pending = entries.filter(({ by }) => by === "pending");
  const unchanged = kept.filter(Boolean).length;
  print(`全 ${entries.length} 文、変わらない ${unchanged}、一致 ${entries.length - unchanged - pending.length}、確認待ち ${pending.length}`);
  for (const { text, candidates } of pending) {
    print(`\n${text}\n  chibi-yomi  ${candidates["chibi-yomi"] ?? "（読めませんでした）"}\n  Mecari      ${candidates.mecari ?? "（読めませんでした）"}`);
  }
  print(pending.length ? `\n確認待ちの文の読みを決めてください: yomifuda review ${shown(page.page)}`
    : `\n確認待ちはありません。配るファイルを作れます: yomifuda publish ${shown(page.page)} <置き場>`);
}
