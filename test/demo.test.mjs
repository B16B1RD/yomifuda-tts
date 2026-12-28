import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ARTICLES, serveFiles } from "../demo/serve.mjs";
import { check } from "../src/check.mjs";
import { publish } from "../src/publish.mjs";
import { temporary } from "./fake.mjs";

test("デモの 3 本は、読みがすべて決まっていて、モデル無しで確かめて配れる", async (t) => {
  const dir = await temporary(t), voice = join(dir, "voice.gguf");
  await writeFile(voice, "声");
  for (const name of ARTICLES) {
    const page = fileURLToPath(new URL(`../demo/${name}.html`, import.meta.url)), lines = [];
    await check(page, { load() { throw new Error("モデルを読み込もうとした"); }, print: (line) => lines.push(line) });
    assert.match(lines[0], /一致 0、確認待ち 0$/, name);
    assert.equal(await publish(page, join(dir, "yomifuda"), { voice: async () => voice, print() {} }), 0);
  }
});

test("デモの配信は、置き場の中のファイルだけを、動く種類で配る", async (t) => {
  const dir = await temporary(t), root = join(dir, "demo") + sep;
  await mkdir(root);
  await writeFile(join(dir, "secret.txt"), "外");
  await writeFile(`${root}index.html`, "中");
  await writeFile(`${root}a.wasm`, "");
  const { url, close } = await serveFiles(root);
  t.after(close);
  const index = await fetch(url);
  assert.equal(await index.text(), "中");
  assert.match(index.headers.get("content-type"), /^text\/html; charset=utf-8/);
  assert.equal((await fetch(`${url}a.wasm`)).headers.get("content-type"), "application/wasm");
  for (const path of ["..%2fsecret.txt", "%2e%2e/secret.txt", "none.html", "%E3"]) assert.equal((await fetch(url + path)).status, 404, path);
});
