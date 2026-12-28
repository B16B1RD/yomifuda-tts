// worker.mjs を呼ぶ側。読者のページと、書き手の確認画面が使う。

export class Voice {
  #worker = new Worker(new URL("./worker.mjs", import.meta.url), { type: "module" });
  #waiting = new Map();
  #count = 0;

  constructor(progress) {
    this.#worker.onmessage = ({ data: { id, type, fraction, result, error } }) => {
      if (type === "progress") return progress(fraction);
      const { resolve, reject } = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (error === undefined) resolve(result);
      else reject(new Error(error));
    };
    // worker のファイルそのものを読み込めなかったとき。
    this.#worker.onerror = (event) => {
      event.preventDefault();
      for (const { reject } of this.#waiting.values()) reject(new Error(event.message || "worker.mjs を動かせません"));
      this.#waiting.clear();
    };
  }

  #ask(message) {
    const id = this.#count++;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.#worker.postMessage({ id, ...message });
    });
  }

  /** 声のモデルを読み込む。{ voices } */
  load() {
    return this.#ask({ type: "load" });
  }

  /** 1 文の音。{ audio: Float32Array, sampleRate }。`voice` を省くと最初の声、`pitch` を省くと元の高さ。 */
  say(reading, { voice, speed, pitch }) {
    return this.#ask({ type: "say", reading, voice, speed, pitch });
  }

  close() {
    this.#worker.terminate();
  }
}

/** 声の音を、`context` で鳴らせる AudioBuffer にする。 */
export function bufferOf(context, { audio, sampleRate }) {
  const buffer = context.createBuffer(1, audio.length, sampleRate);
  buffer.copyToChannel(audio, 0);
  return buffer;
}
