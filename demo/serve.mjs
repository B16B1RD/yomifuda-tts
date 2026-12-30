// デモの 3 本の記事に、読者へ配るファイルを添えて、このパソコンの中だけで配る。
//   npm run demo [-- --port 8000]
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Failure } from "../src/failure.mjs";
import { publish } from "../src/publish.mjs";

export const ARTICLES = ["chawan", "kubernetes", "opensource"];
const ROOT = fileURLToPath(new URL(".", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                ".json": "application/json", ".wasm": "application/wasm",
                ".mp4": "video/mp4", ".jpg": "image/jpeg", ".vtt": "text/vtt; charset=utf-8" };

/** `root`（/ で終わる）の中のファイルの場所。道筋の .. は URL として読んだときに消えるので、`root` の外は指せない。 */
function fileOf(root, url) {
  try {
    const path = fileURLToPath(new URL(`.${new URL(url, "http://localhost").pathname}`, pathToFileURL(root)));
    return path.endsWith(sep) ? `${path}index.html` : path;
  } catch {
    return undefined;                  // %2F のように、ファイルの道筋にできないもの
  }
}

/** `root` の中だけを配り、{ url, close } を返す。`served` は、配るたびに道筋と大きさを受け取る。 */
export async function serveFiles(root, { port = 0, served = () => {} } = {}) {
  const server = createServer(async (request, response) => {
    const file = fileOf(root, request.url), body = file && await readFile(file).catch(() => null);
    if (!body) return response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("ありません。");
    // 動画の途中へ移るとき、ブラウザーは Range で一部だけを求める。応えないと、動画は初めに戻る。
    const headers = { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Accept-Ranges": "bytes" };
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range);
    const start = Number(range?.[1] ?? 0), end = Math.min(body.length, range?.[2] ? Number(range[2]) + 1 : body.length);
    if (range && start >= end) return response.writeHead(416, { "Content-Range": `bytes */${body.length}` }).end();
    const part = body.subarray(start, end);
    if (range) headers["Content-Range"] = `bytes ${start}-${end - 1}/${body.length}`;
    served(file.slice(root.length), part.length);
    response.writeHead(range ? 206 : 200, { ...headers, "Content-Length": part.length }).end(part);
  });
  await new Promise((done, failed) => server.once("error", failed).listen(port, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }) };
}

/** 3 本を publish して、読者に配るファイルを `dir` に置く。 */
export async function publishArticles(dir, { voice } = {}) {
  for (const name of ARTICLES) {
    if (await publish(`${ROOT}${name}.html`, dir, { voice, print() {} })) throw new Failure(`demo/${name}.html の読みが決まっていません。`);
  }
}

/** 3 本とも publish してから、demo/ を配る。 */
export async function serve(options) {
  await publishArticles(`${ROOT}yomifuda`);
  return serveFiles(ROOT, options);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { port: { type: "string", default: "0" } } });
    if (!/^\d+$/.test(values.port) || Number(values.port) > 65535) throw new Failure(`--port ${values.port} は使えません。0 から 65535 の番号にしてください。`);
    const { url } = await serve({ port: Number(values.port) });
    console.log(`デモ: ${url}\nブラウザーで開いてください。終わったら Ctrl+C で止めます。`);
  } catch (error) {
    console.error(error.code === "EADDRINUSE" ? "その番号は、ほかで使われています。--port を外すと、空いている番号を使います。" : error.message);
    process.exitCode = 2;
  }
}
