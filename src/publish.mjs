// yomifuda publish: 読者に配るファイルを置く。読みがすべて決まっていなければ、何も書かない。
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { layer1 } from "chibi-runtime/tts";
import { MODEL_PATH } from "../web/model.mjs";
import { readingError } from "../web/readings.mjs";
import { Failure } from "./failure.mjs";
import { voiceModel } from "./models.mjs";
import { fromPage, openPage, rowsOf, shown } from "./page.mjs";
import { CONFIG, openSite, urlOf } from "./site.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const RUNTIME = fileURLToPath(new URL("..", import.meta.resolve("chibi-runtime")));
export const VOICE_PATH = `models/${MODEL_PATH}`;
// js/tts.mjs が静的に import するもの。yomi.mjs は import されるだけで、読みのモデルは読み込まれない。
const RUNTIME_JS = ["tts.mjs", "layer1.mjs", "frontend.js", "fetch.mjs", "catalog.mjs", "load.mjs", "yomi.mjs"];

/** 配るファイルの対応表。置き場からの道筋 -> 元のファイル。声のモデル（VOICE_PATH）は含まない。 */
export async function files() {
  const out = new Map([["LICENSE", join(ROOT, "LICENSE")]]);
  for (const name of await readdir(join(ROOT, "web"))) out.set(name, join(ROOT, "web", name));
  const runtime = ["LICENSE", "package.json", ...RUNTIME_JS.map((name) => `js/${name}`)];
  for (const entry of await readdir(join(RUNTIME, "dist/tts"), { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) runtime.push(relative(RUNTIME, join(entry.parentPath, entry.name)).split(sep).join("/"));
  }
  for (const path of runtime) out.set(`chibi-runtime/${path}`, join(RUNTIME, path));
  return out;
}

/** 配れない理由を文ごとに。 */
function problems(page) {
  return rowsOf(page).flatMap((entry, i) => {
    const reason = !entry ? "まだ読んでいない文です" : entry.by === "pending" ? "確認待ちです" : readingError(entry.reading, layer1);
    return reason ? [`${page.sentences[i].text}\n  ${reason}`] : [];
  });
}

/** 配れない文があれば、並べて知らせて true を返す。 */
export function refused(page, warn) {
  const wrong = problems(page);
  if (!wrong.length) return false;
  warn(`読みが決まっていない文が ${wrong.length} つあるので、何も書きませんでした。\n\n${wrong.join("\n")}\n\n`
    + `yomifuda check ${shown(page.page)} の後、yomifuda review ${shown(page.page)} で決めてください。`);
  return true;
}

async function copyAll(all, out) {
  for (const [to, from] of all) {
    await mkdir(dirname(resolve(out, to)), { recursive: true });
    await copyFile(from, resolve(out, to));
  }
}

/** 終了コードを返す。0 は置いた、1 は読みが決まっていない。 */
export async function publish(path, dir, { voice = voiceModel, print = console.log, warn = console.error, site = null } = {}) {
  if (site) throw new Failure(`${path} は、${CONFIG} のサイトのページです。引数を付けずに yomifuda publish を実行すると、全部のページの読みを配る場所に置きます。`);
  const page = await openPage(path);
  if (refused(page, warn)) return 1;
  const all = (await files()).set(VOICE_PATH, await voice());
  const out = resolve(dir);
  await copyAll(all, out);
  print(`${all.size} 個のファイルを ${shown(out)} に置きました。ページ・${shown(page.readings)} と一緒に配ってください。\n`
    + `ページには次の行が要ります。\n<script type="module" src="${fromPage(page, join(out, "yomifuda.mjs"))}"></script>`);
  return 0;
}

/** サイトの全部のページの読みと、読者に配るファイルを、サイトの中に置く。1 文でも決まっていなければ、何も書かずに 1 を返す。 */
export async function publishSite(site, { voice = voiceModel, print = console.log, warn = console.error } = {}) {
  const pages = await openSite(site);
  const wrong = pages.map((page) => [page, problems(page)]).filter(([, found]) => found.length);
  if (wrong.length) {
    warn(`読みが決まっていない文が、${wrong.length} ページに ${wrong.reduce((count, [, found]) => count + found.length, 0)} つあるので、何も書きませんでした。\n\n`
      + `${wrong.map(([page, found]) => `■ ${shown(page.page)}\n${found.join("\n")}`).join("\n\n")}\n\n`
      + "yomifuda check の後、yomifuda review で決めてください。");
    return 1;
  }
  const all = (await files()).set(VOICE_PATH, await voice()), out = join(site.dir, "yomifuda");
  await copyAll(all, out);
  await copyAll(pages.map(({ readings, served }) => [served, readings]), site.dir);
  print(`${pages.length} ページの読みと、${all.size} 個のファイル（${shown(out)}）を置きました。${shown(site.dir)} をそのまま公開できます。\n`
    + `ページには次の行が要ります。\n<script type="module" src="${urlOf(site, join(out, "yomifuda.mjs"))}"></script>`);
  return 0;
}
