// 確かめた読みを、chibi-runtime の Speaker に話させる。
import { layerOf } from "./readings.mjs";

// Speaker が 1 回の合成で空けておく記号の数（js/tts.mjs の utterances）。これを超えると、文字の半分で切られてしまう。
const MARGIN = 12;

/** Speaker に渡す読み手。文の代わりに、確かめた読みがそのまま来る。 */
export const readerOf = (layer1) => ({ read_layer1: (reading) => layerOf(reading, layer1) });

/** 長い読みを、`fits` に収まる塊に分ける。休みで切り、それでも長ければ句の境で切る。 */
export function split(reading, fits) {
  if (!reading || fits(reading)) return [reading];
  const mark = reading.slice(-1);
  // 休みで切った塊は「。」で終える。chibi-tts は「、」と同じ休みを入れる。
  const cut = (text, separator, ending, last) => {
    const out = [];
    for (const part of text.split(separator).filter(Boolean)) {
      const joined = out.length ? out[out.length - 1] + separator + part : part;
      if (out.length && fits(joined + last)) out[out.length - 1] = joined;
      else out.push(part);
    }
    return out.map((part, i) => part + (i === out.length - 1 ? last : ending));
  };
  const parts = cut(reading.slice(0, -1), "_", "。", mark)
    .flatMap((part) => (fits(part) ? [part] : cut(part.slice(0, -1), "/", "", part.slice(-1))));
  const long = parts.find((part) => !fits(part));
  if (long) throw new Error(`1 つの句が長すぎて話せません。/ で区切ってください: ${long}`);
  return parts;
}

/** 1 文の読みを合成した音。読むものが無ければ長さ 0。`pitch` は、元の高さを 1 とした比。 */
export function say(speaker, { layer1, limitPeak }, reading, { voice, speed, pitch = 1 }) {
  // Speaker は合成器に高さのずれ（自然対数）を 0 で渡すので、そこだけ差し替えて話させる。
  const pitched = { ...speaker, synthesizer: {
    synthesize: (ids, stress, index, pace, _, ...rest) => speaker.synthesizer.synthesize(ids, stress, index, pace, Math.log(pitch), ...rest),
  } };
  const fits = (part) => layerOf(part, layer1).symbols.length <= speaker.maxTokens - MARGIN;
  const chunks = split(reading, fits).flatMap((part) => speaker.utterances(part))
    .map((utterance) => speaker.synthesize.call(pitched, utterance, { voice, speed }));
  const audio = new Float32Array(chunks.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const chunk of chunks) {
    audio.set(chunk, at);
    at += chunk.length;
  }
  limitPeak(audio);
  return audio;
}
