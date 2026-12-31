// モデルの置き場。chibi-runtime の `base` の並びで置くので、読み込むときも大きさと SHA-256 が確かめられる。
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { fetchChecked, fetchModel, resolve } from "chibi-runtime";
import { load as loadYomi } from "chibi-runtime/yomi";
import { loadMecari } from "chibi-runtime-mecari";
import { MODEL, MODEL_PATH, MODEL_URL } from "../web/model.mjs";
import { Failure } from "./failure.mjs";

// files.mjs は chibi-runtime-mecari の exports に無い。版を固定しているので、ファイルを直接読む。
const { default: mecari } = await import(new URL("files.mjs", import.meta.resolve("chibi-runtime-mecari")));

export const modelsDir = () => join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "yomifuda-tts", "models");

export const ofCatalog = (name) => {
  const { entry, file } = resolve(name);
  return { path: join(entry.name, file.file), size: file.size, get: (options) => fetchModel(name, options) };
};
/** カタログに無いモデル。`want` の大きさと SHA-256 を確かめる。 */
const pinned = (path, url, want) => ({ path, size: want.size, get: ({ base }) => fetchChecked(base ? `${base}/${path}` : url, want, { cache: false }) });
const VOICE = pinned(MODEL_PATH, MODEL_URL, MODEL);
const YOMI = [ofCatalog("chibi-yomi"), ofCatalog("chibi-yomi:words")];
const MECARI = pinned(`mecari-web/${mecari.model.file}`,
  `https://huggingface.co/${mecari.repository}/resolve/${mecari.revision}/${mecari.model.file}`, mecari.model);

/** モデルのファイルの場所。手元に無ければ取り、あれば壊れていないことを確かめる。 */
export async function ensure({ path, size, get }) {
  const file = join(modelsDir(), path);
  if (existsSync(file)) {
    await get({ base: pathToFileURL(modelsDir()).href, cache: false }).catch((error) => {
      throw new Failure(`モデルのファイルが壊れています: ${file}\n消してから、もう一度実行してください（${error.message}）`);
    });
    return file;
  }
  console.error(`モデルを取っています: ${path}（${(size / 1e6).toFixed(1)} MB）`);
  const bytes = await get({ cache: false }).catch((error) => {
    throw new Failure(`モデルを取れませんでした: ${path}（${error.cause?.message ?? error.message}）\n`
      + `ネットワークを確かめて、もう一度実行してください。別の方法で取ったファイルを ${file} に置いても使えます。`);
  });
  // 途中で止まっても、書きかけが本物の名前で残らないようにする。worker どうしは pid が同じなので、名前は呼び出しごとに変える。
  const part = `${file}.${randomUUID()}.part`;
  await mkdir(dirname(file), { recursive: true });
  try {
    await writeFile(part, bytes);
    await rename(part, file);
  } finally {
    await rm(part, { force: true });
  }
  return file;
}

/** 声のモデルのファイルの場所。 */
export const voiceModel = () => ensure(VOICE);

/** 2 つの読み手 { yomi, mecari }。 */
export async function loadReaders() {
  for (const file of [...YOMI, MECARI]) await ensure(file);
  const base = pathToFileURL(modelsDir()).href;
  const [yomi, reader] = await Promise.all([loadYomi("chibi-yomi", { base, cache: false }), loadMecari({ base, cache: false })]);
  return { yomi, mecari: reader };
}
