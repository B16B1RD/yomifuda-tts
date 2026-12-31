// 重みの代わりに使う、偽の読み手・偽の合成器と、一時の置き場のページ。
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { layer1 } from "chibi-runtime/tts";

/**
 * `known` は、文 -> [chibi-yomi の tokens, Mecari のひらがな]。渡された文を `seen` に残し、知らない文は失敗にする。
 * tokens の {心:ココロ'} は、語の読みを渡されればそれになり、渡されなければ ココロ' になる。
 */
export function fakeReaders(known) {
  const seen = [];
  const look = (text) => {
    if (!Object.hasOwn(known, text)) throw new Error(`偽の読み手が知らない文: ${text}`);
    return known[text];
  };
  return {
    seen,
    yomi: {
      read(text) {
        return this.read_with_words(text, []);
      },
      read_with_words(text, words) {
        seen.push(text);
        const tokens = look(text)[0].replace(/\{(.+?):(.+?)\}/g, (_, word, usual) => new Map(words).get(word) ?? usual);
        const moras = tokens ? layer1(tokens).symbols.filter((s) => /^([aiueoN]|cl)$/.test(s)).length : 0;
        return JSON.stringify({ tokens, long: Array(moras).fill(true) });
      },
    },
    mecari: { reading: (text) => look(text)[1] },
  };
}

// chibi-tts の記号の並び（chibi-runtime の test/layer1.test.mjs から）。
export const SYMBOLS = ["<pad>", "<bos>", "<eos>", "<sp>", "<unk>", "_", "?", "!", "a", "i", "u", "e", "o", "A", "I", "U", "E", "O",
  "k", "g", "s", "z", "t", "d", "n", "h", "b", "p", "m", "y", "r", "w", "f", "j", "v", "N", "cl", "sh", "ch", "ts",
  "ky", "gy", "hy", "by", "py", "my", "ny", "ry", "fy", "ty", "dy", "kw", "gw"];

/** 記号 1 つを、その番号の 1 サンプルにする合成器。話した記号を後から読める。 */
export const fakeSynthesizer = (maxTokens = 512) => ({
  voices: () => ["yamato", "mio", "shitora"], sample_rate: () => 24000, hop: () => 256, max_tokens: () => maxTokens, pitch_values: () => 4, symbols: () => SYMBOLS,
  synthesize: (ids) => Float32Array.from(ids, (id) => id / 100),
});
export const spokenSymbols = (audio) => Array.from(audio, (value) => SYMBOLS[Math.round(value * 100)].replace(/^[AIUEO]$/, (v) => v.toLowerCase()));

export async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), "yomifuda-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export const html = (article) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>記事</title>
<script type="module" src="./yomifuda/yomifuda.mjs"></script></head><body>
<yomifuda-player for="article" readings="article.yomi.json" voice="shitora"></yomifuda-player>
<article id="article">${article}</article></body></html>`;

/** 記事を 1 つ持つ一時の置き場。{ dir, page, write(article), entries(), save(entries) } */
export async function site(t, article) {
  const dir = await temporary(t), page = join(dir, "page.html"), readings = join(dir, "article.yomi.json");
  const write = (body) => writeFile(page, html(body));
  await write(article);
  return {
    dir, page, readings, write,
    entries: async () => JSON.parse(await readFile(readings, "utf8")).sentences,
    save: (sentences) => writeFile(readings, JSON.stringify({ format: "yomifuda-readings 1", sentences })),
  };
}
