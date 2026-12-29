// 書き手の HTML と、その隣の読みのファイル。
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseHTML } from "linkedom";
import { match, parse, serialize } from "../web/readings.mjs";
import { collect } from "../web/text.mjs";
import { Failure } from "./failure.mjs";

const USAGE = `<yomifuda-player for="記事の id" readings="article.yomi.json"></yomifuda-player>`;

/** 表示する道筋。いまの場所の下なら短く、外なら絶対の道筋で。 */
export function shown(path) {
  const short = relative(process.cwd(), path);
  return !short || short.startsWith("..") ? path : short;
}

function readingsPath(page, readings) {
  if (!readings) throw new Failure(`<yomifuda-player> に readings がありません。読みのファイルの場所を書いてください。\n${USAGE}`);
  const url = new URL(readings, pathToFileURL(page));
  if (url.protocol !== "file:" || /^[/\\]/.test(readings)) {
    throw new Failure(`readings="${readings}" は使えません。ページからの相対の道筋で書いてください（例: article.yomi.json）。`);
  }
  return fileURLToPath(url);
}

/** ページを読む。{ page, title, sentences, voice, speed, pitch, readings: 読みのファイルの場所, entries: その行か null } */
export async function openPage(path) {
  const page = resolve(path);
  let html;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(page));
  } catch (error) {
    throw new Failure(error.code === "ENOENT" ? `ページがありません: ${path}` : `ページを UTF-8 の HTML として読めません: ${path}（${error.message}）`);
  }
  const { document } = parseHTML(html);
  const players = document.querySelectorAll("yomifuda-player");
  if (players.length !== 1) {
    throw new Failure(`${path} の <yomifuda-player> は ${players.length} 個です。ちょうど 1 つ置いてください。\n${USAGE}`);
  }
  const [player] = players;
  const id = player.getAttribute("for");
  const root = id && document.getElementById(id);
  if (!root) throw new Failure(`<yomifuda-player> の for="${id ?? ""}" の要素が ${path} にありません。読む範囲の id を書いてください。\n${USAGE}`);
  const readings = readingsPath(page, player.getAttribute("readings"));
  const sentences = collect(root);
  if (!sentences.length) throw new Failure(`${path} の id="${id}" の中に、読む文がありません。`);
  let entries = null;
  if (existsSync(readings)) {
    try {
      entries = parse(await readFile(readings, "utf8"));
    } catch (error) {
      throw new Failure(`読みのファイルを使えません: ${shown(readings)}（${error.message}）\n直すか、消して check からやり直してください。`);
    }
  }
  return { page, title: document.title, sentences, voice: player.getAttribute("voice"), speed: player.getAttribute("speed"), pitch: player.getAttribute("pitch"), readings, entries };
}

/** 文ごとの読みの行。無ければ null。 */
export const rowsOf = ({ sentences, entries }) => match(sentences, entries ?? []);

/** ページから見た、ファイルの相対の道筋。 */
export function fromPage({ page }, file) {
  const path = relative(dirname(page), file).split(sep).join("/");
  return path.startsWith(".") ? path : `./${path}`;
}

/** 途中で止まっても書きかけが残らないように、別の名前で書いてから置き換える。置き場のディレクトリが無ければ作る。 */
export async function replaceFile(path, content) {
  const part = `${path}.${process.pid}.part`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(part, content);
  await rename(part, path);
}

export const save = (readings, entries) => replaceFile(readings, serialize(entries));
