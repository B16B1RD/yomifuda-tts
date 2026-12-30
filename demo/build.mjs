// GitHub Pages で公開するファイルだけを、out/site/ に作り直す。
//   npm run demo:build
import { copyFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ARTICLES, publishArticles } from "./serve.mjs";

/** 紹介動画のページと、そのページが読み込むもの。 */
export const VIDEO = ["video.html", "video.mp4", "video.jpg", "video.vtt"];

/** `out` を消して、公開するファイルを置く。`voice` は、声のモデルの場所を返す関数で、省くと本物を使う。 */
export async function build(out, { voice } = {}) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const name of ["index.html", "article.css", "compare.mjs", "voice.mjs", ...VIDEO, ...ARTICLES.flatMap((article) => [`${article}.html`, `${article}.yomi.json`])]) {
    await copyFile(new URL(name, import.meta.url), join(out, name));
  }
  await publishArticles(join(out, "yomifuda"), { voice });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    parseArgs();                       // 引数は無い。付いていれば失敗にする
    await build(fileURLToPath(new URL("../out/site", import.meta.url)));
    console.log("公開するファイルを out/site/ に作りました。");
  } catch (error) {
    console.error(`公開するファイルを作れませんでした: ${error.message}`);
    process.exitCode = 2;
  }
}
