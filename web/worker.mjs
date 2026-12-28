// 声のモデルを動かす Web Worker。読みは確かめたものが渡されるので、読みのモデル（chibi-yomi・Mecari）は読み込まない。
// chibi-runtime は、publish と review がこのファイルの隣に置く。
import { layer1, limitPeak, load } from "./chibi-runtime/js/tts.mjs";
import { readerOf, say } from "./say.mjs";

let speaker;

onmessage = async ({ data: { id, type, ...rest } }) => {
  try {
    if (type === "load") {
      speaker = await load("chibi-tts", {
        base: new URL("./models", import.meta.url).href,
        reader: readerOf(layer1),
        progress: (fraction) => postMessage({ type: "progress", fraction }),
      });
      postMessage({ id, result: { voices: speaker.voices } });
    } else {
      const audio = say(speaker, { layer1, limitPeak }, rest.reading, rest);
      postMessage({ id, result: { audio, sampleRate: speaker.sampleRate } }, [audio.buffer]);
    }
  } catch (error) {
    postMessage({ id, error: String(error?.message ?? error) });
  }
};
