// 声のモデルを動かす Web Worker。読みは確かめたものが渡されるので、読みのモデル（chibi-yomi・Mecari）は読み込まない。
// chibi-runtime は、publish と review がこのファイルの隣に置く。
import { fetchChecked } from "./chibi-runtime/js/fetch.mjs";
import { layer1, limitPeak, load } from "./chibi-runtime/js/tts.mjs";
import { MODEL, MODEL_PATH, VOICES } from "./model.mjs";
import { readerOf, say } from "./say.mjs";

let speaker;

onmessage = async ({ data: { id, type, ...rest } }) => {
  try {
    if (type === "load") {
      const bytes = await fetchChecked(new URL(`./models/${MODEL_PATH}`, import.meta.url), MODEL, {
        progress: (fraction) => postMessage({ type: "progress", fraction }),
      });
      speaker = await load(bytes, { reader: readerOf(layer1) });
      postMessage({ id, result: { voices: VOICES } });
    } else {
      const audio = say(speaker, { layer1, limitPeak }, rest.reading, rest);
      postMessage({ id, result: { audio, sampleRate: speaker.sampleRate } }, [audio.buffer]);
    }
  } catch (error) {
    postMessage({ id, error: String(error?.message ?? error) });
  }
};
