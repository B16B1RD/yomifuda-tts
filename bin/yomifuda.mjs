#!/usr/bin/env node
import { check, checkSite } from "../src/check.mjs";
import { Failure } from "../src/failure.mjs";
import { mp3 } from "../src/mp3.mjs";
import { publish, publishSite } from "../src/publish.mjs";
import { review, reviewSite } from "../src/review.mjs";
import { CONFIG, loadSite, siteOf } from "../src/site.mjs";

const USAGE = `使い方:
  yomifuda check <page.html>           新しい文と変わった文を読み、確認の要る文を選び出す
  yomifuda review <page.html>          確認の要る文の読みを、聴いて決める画面を出す
  yomifuda publish <page.html> <dir>   読者に配るファイルを <dir> に置く
  yomifuda mp3 <page.html> <file.mp3>  読み上げの全体を、1 つの MP3 に書き出す

サイトのディレクトリに ${CONFIG} を置くと、check・review・publish は、引数を付けずに全部のページを扱います。
  例: { "site": "dist", "readings": "yomi" }`;

// 命令 -> [1 つのページの処理, その引数の数, サイト全体の処理]
const COMMANDS = { check: [check, 1, checkSite], review: [review, 1, reviewSite], publish: [publish, 2, publishSite], mp3: [mp3, 2] };

const [name, ...args] = process.argv.slice(2);
try {
  if (["help", "--help", "-h"].includes(name)) {
    console.log(USAGE);
  } else {
    const [run, count, runSite] = Object.hasOwn(COMMANDS, name ?? "") ? COMMANDS[name] : [];
    if (!run) throw new Failure(name ? `${name} という命令はありません。\n${USAGE}` : USAGE);
    const site = await loadSite();
    if (runSite && !args.length && !site) throw new Failure(`${name} の使い方が違います。ページを書くか、${CONFIG} のあるディレクトリで実行してください。\n${USAGE}`);
    const whole = runSite && !args.length;
    if (!whole && (args.length !== count || args.some((arg) => arg.startsWith("-")))) throw new Failure(`${name} の使い方が違います。\n${USAGE}`);
    const code = await (whole ? runSite(site) : run(...args, { site: siteOf(site, args[0]) }));
    if (typeof code === "number") process.exitCode = code;
  }
} catch (error) {
  console.error(error instanceof Failure ? error.message : `失敗しました: ${error.message}`);
  process.exitCode = 2;
}
