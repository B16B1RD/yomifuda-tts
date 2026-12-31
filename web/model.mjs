// 声のモデル。chibi-tts に shitora の声を足した pipolll/chibi-tts-shitora で、chibi-runtime のカタログには無い。
// 中身が替わらないように、版と大きさと SHA-256 を決めておく。
const REPOSITORY = "pipolll/chibi-tts-shitora", FILE = "chibi-runtime/chibi-tts-shitora-int4.gguf";

export const MODEL = { size: 3101632, sha256: "3d9493dfc87c1a4332067b15a2009df1fa77fa51853cbee4092a951dacc61540" };
/** モデルの置き場の中での道筋。 */
export const MODEL_PATH = `chibi-tts-shitora/${FILE}`;
export const MODEL_URL = `https://huggingface.co/${REPOSITORY}/resolve/9a7f2e890ed236de2a832d7aa3c6ae389b14da1e/${FILE}`;

/** 選べる声。`voice` を省くと、初めの声になる。モデルには mio も入っているが、聴きづらいので選ばせない。 */
export const VOICES = ["yamato", "shitora"];
