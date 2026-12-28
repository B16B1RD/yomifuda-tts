// yomifuda check: 新しい文と変わった文だけを 2 つの読み手で読み、食い違う文を確認待ちにする。
import { openPage, rowsOf, save, shown } from "./page.mjs";
import { read } from "./read.mjs";
import { sameReading } from "./reading.mjs";
import { loadReaders } from "./models.mjs";

/** 新しい文の行。2 つの読みの音が同じなら確かめたことにし、違えば書き手に回す。 */
function entryOf(readers, text) {
  const candidates = read(readers, text);
  return sameReading(candidates["chibi-yomi"], candidates.mecari) ? { text, reading: candidates["chibi-yomi"], by: "agreed" }
    : { text, by: "pending", candidates };
}

export async function check(path, { load = loadReaders, print = console.log } = {}) {
  const page = await openPage(path);
  const kept = rowsOf(page);
  const texts = new Set(page.sentences.filter((_, i) => !kept[i]).map(({ text }) => text));
  const readers = texts.size ? await load() : null;
  const fresh = new Map(Array.from(texts, (text) => [text, entryOf(readers, text)]));
  const entries = page.sentences.map(({ text }, i) => kept[i] ?? fresh.get(text));
  await save(page.readings, entries);

  const pending = entries.filter(({ by }) => by === "pending");
  const unchanged = kept.filter((entry) => entry && entry.by !== "pending").length;
  print(`全 ${entries.length} 文、変わらない ${unchanged}、一致 ${entries.length - unchanged - pending.length}、確認待ち ${pending.length}`);
  for (const { text, candidates } of pending) {
    print(`\n${text}\n  chibi-yomi  ${candidates["chibi-yomi"] ?? "（読めませんでした）"}\n  Mecari      ${candidates.mecari ?? "（読めませんでした）"}`);
  }
  print(pending.length ? `\n確認待ちの文の読みを決めてください: yomifuda review ${shown(page.page)}`
    : `\n確認待ちはありません。配るファイルを作れます: yomifuda publish ${shown(page.page)} <置き場>`);
}
