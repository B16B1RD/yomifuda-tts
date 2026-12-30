// yomifuda mp3: 確かめた読みの読み上げを、1 つの MP3 に書き出す。読みがすべて決まっていなければ、何も書かない。
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { layer1, limitPeak, load as loadVoice } from "chibi-runtime/tts";
import { createMp3Encoder } from "wasm-media-encoders";
import { readerOf, say } from "../web/say.mjs";
import { Failure } from "./failure.mjs";
import { modelsDir, voiceModel } from "./models.mjs";
import { fromPage, openPage, replaceFile, rowsOf, shown } from "./page.mjs";
import { refused } from "./publish.mjs";
import { siteOf, urlOf } from "./site.mjs";

async function loadSpeaker() {
  await voiceModel();
  return loadVoice("chibi-tts", { base: pathToFileURL(modelsDir()).href, cache: false, reader: readerOf(layer1) });
}

/** 1 をふつうとする比の属性。省くと 1。使えない値の扱いは、web/yomifuda.mjs の再生と同じ。 */
function ratioOf(page, name, usual) {
  const given = page[name], ratio = Number(given ?? 1);
  if (!(ratio > 0 && ratio < Infinity)) throw new Failure(`<yomifuda-player> の ${name}="${given}" は使えません。1 が${usual}です。`);
  return ratio;
}

/** 読みを順に話した MP3 { bytes, seconds }。音は 1 文ずつエンコーダーに渡し、溜めない。 */
async function encoded(speaker, readings, options) {
  const encoder = await createMp3Encoder(), parts = [];
  // VBR には長さの見出しが付かず、プレーヤーの出す長さがずれる（97 秒が 117 秒と出た）ので、CBR にする。
  encoder.configure({ sampleRate: speaker.sampleRate, channels: 1, bitrate: 64 });
  let samples = 0;
  for (const reading of readings) {
    const audio = say(speaker, { layer1, limitPeak }, reading, options);
    samples += audio.length;
    // 返る配列は、次の呼び出しで中身が変わるので写す。
    parts.push(encoder.encode([audio]).slice());
  }
  parts.push(encoder.finalize().slice());
  return { bytes: Buffer.concat(parts), seconds: samples / speaker.sampleRate };
}

function lengthOf(seconds) {
  const whole = Math.round(seconds), minutes = Math.floor(whole / 60);
  return `${minutes ? `${minutes} 分 ` : ""}${whole % 60} 秒`;
}

/** 終了コードを返す。0 は書いた、1 は読みが決まっていない。 */
export async function mp3(path, file, { load = loadSpeaker, print = console.log, warn = console.error, site = null } = {}) {
  // ページや読みのファイルを、取り違えて上書きしないようにする。
  if (!/\.mp3$/i.test(file)) throw new Failure(`書き出すファイルの名前は .mp3 で終わるものにしてください: ${file}`);
  const page = await openPage(path, site);
  if (refused(page, warn)) return 1;
  const speed = ratioOf(page, "speed", "普通の速さ"), pitch = ratioOf(page, "pitch", "元の高さ");
  const readings = rowsOf(page).map(({ reading }) => reading).filter(Boolean);
  if (!readings.length) throw new Failure(`${path} に、声に出す文がありません。どの文も読みが空です。`);
  const speaker = await load(), voice = page.voice ?? speaker.voices[0];
  if (!speaker.voices.includes(voice)) throw new Failure(`<yomifuda-player> の voice="${voice}" という声はありません（${speaker.voices.join("、")}）。`);
  warn(`${readings.length} 文を合成しています。`);
  const { bytes, seconds } = await encoded(speaker, readings, { voice, speed, pitch });
  const out = resolve(file);
  await replaceFile(out, bytes);
  // 空白や # や ? を含む名前でも、URL として読めるようにする。
  const src = site ? siteOf(site, out) && urlOf(site, out) : fromPage(page, out).split("/").map(encodeURIComponent).join("/");
  print(`${shown(out)} に書き出しました（${readings.length} 文、${lengthOf(seconds)}、${(bytes.length / 1e6).toFixed(2)} MB）。\n`
    + (src ? `ページに置くなら、次の行を足してください。\n<audio controls src="${src}"></audio>`
      : `ページに置くなら、<audio controls src="…"></audio> を足し、src に、サイトの中でのこのファイルの URL を書いてください。`));
  return 0;
}
