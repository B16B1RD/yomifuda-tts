import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { files } from "../src/publish.mjs";
import { site, temporary } from "./fake.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url)), run = promisify(execFile);

test("npm の配布物に入るファイルだけで、check が動き、publish と確認画面のファイルがそろう", async (t) => {
  const dir = await temporary(t), root = join(dir, "package");
  await run("npm", ["pack", "--offline", "--pack-destination", dir], { cwd: ROOT });
  const [tarball] = (await readdir(dir)).filter((name) => name.endsWith(".tgz"));
  await run("tar", ["-xzf", tarball], { cwd: dir });
  assert.deepEqual((await readdir(root)).sort(), ["LICENSE", "README.md", "bin", "package.json", "src", "web"]);
  await symlink(join(ROOT, "node_modules"), join(root, "node_modules"), "junction");

  // 読みがそろったページなので、モデルは取りに行かない。置き場を空にして、取っていないことも見る。
  const { dir: place, save } = await site(t, "<p>終わり。</p>");
  await save([{ text: "終わり。", reading: "オワリ。", by: "agreed" }]);
  const { bin } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const { stdout } = await run(process.execPath, [join(root, bin.yomifuda), "check", "page.html"], { cwd: place, env: { ...process.env, XDG_CACHE_HOME: place } });
  assert.match(stdout, /全 1 文、変わらない 1、一致 0、確認待ち 0/);
  assert.ok(!existsSync(join(place, "yomifuda-tts")));

  const packed = await (await import(pathToFileURL(join(root, "src/publish.mjs")))).files();
  assert.deepEqual([...packed.keys()].sort(), [...(await files()).keys()].sort());
  assert.deepEqual([...packed.values()].filter((file) => !existsSync(file)), []);
  assert.deepEqual((await readdir(join(root, "src/review"))).sort(), (await readdir(join(ROOT, "src/review"))).sort());
});
