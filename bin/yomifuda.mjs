#!/usr/bin/env node
import { check } from "../src/check.mjs";
import { Failure } from "../src/failure.mjs";
import { mp3 } from "../src/mp3.mjs";
import { publish } from "../src/publish.mjs";
import { review } from "../src/review.mjs";

const USAGE = `使い方:
  yomifuda check <page.html>           新しい文と変わった文を読み、確認の要る文を選び出す
  yomifuda review <page.html>          確認の要る文の読みを、聴いて決める画面を出す
  yomifuda publish <page.html> <dir>   読者に配るファイルを <dir> に置く
  yomifuda mp3 <page.html> <file.mp3>  読み上げの全体を、1 つの MP3 に書き出す`;

const COMMANDS = { check: [check, 1], review: [review, 1], publish: [publish, 2], mp3: [mp3, 2] };

const [name, ...args] = process.argv.slice(2);
try {
  if (["help", "--help", "-h"].includes(name)) {
    console.log(USAGE);
  } else {
    const [run, count] = Object.hasOwn(COMMANDS, name ?? "") ? COMMANDS[name] : [];
    if (!run) throw new Failure(name ? `${name} という命令はありません。\n${USAGE}` : USAGE);
    if (args.length !== count || args.some((arg) => arg.startsWith("-"))) throw new Failure(`${name} の使い方が違います。\n${USAGE}`);
    const code = await run(...args);
    if (typeof code === "number") process.exitCode = code;
  }
} catch (error) {
  console.error(error instanceof Failure ? error.message : `失敗しました: ${error.message}`);
  process.exitCode = 2;
}
