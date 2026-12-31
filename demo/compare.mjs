// トップの聴き比べ。ボタンの data-reading の読みを、その場で声にする。声のモデルは、初めて押したときに読み込む。
import { bufferOf, Voice } from "./yomifuda/voice.mjs";

// 音声認識に聞かせると、yamato では 3 つ目の「ヒトケ」が「シュトケ」になり、shitora では 3 つとも「人気のない道を歩いて」まで読みのとおりだった。
const VOICE = "shitora";
const buttons = document.querySelectorAll(".compare button"), status = document.querySelector("#compare-status");
let voice = null, loaded = null;
// いまの 1 回。別のボタンを押したり止めたりすると差し替わり、前の回の続きは何もしない。
let run = null;

const show = (button, label) => { button.textContent = label; };

function stop() {
  if (!run) return;
  run.context?.close();
  show(run.button, "聴く");
  status.textContent = "";
  run = null;
}

async function play(button) {
  const mine = run = { button };
  show(button, "準備中");
  try {
    // 音を鳴らす許しは、押されたその場で作った AudioContext にだけ出る。
    mine.context = new AudioContext();
    voice ??= new Voice((fraction) => { if (run) status.textContent = `声を読み込んでいます（${Math.round(fraction * 100)}%）`; });
    await (loaded ??= voice.load());
    const sound = await voice.say(button.dataset.reading, { voice: VOICE, speed: 1 });
    if (run !== mine) return;
    status.textContent = "";
    show(button, "止める");
    const source = new AudioBufferSourceNode(mine.context, { buffer: bufferOf(mine.context, sound) });
    source.connect(mine.context.destination);
    source.onended = () => { if (run === mine) stop(); };
    source.start();
  } catch (error) {
    // 次に押したときに、初めから読み込み直す。
    voice?.close();
    voice = loaded = null;
    if (run !== mine) return;
    stop();
    status.textContent = `聴けませんでした。もう一度押してください。（${error.message}）`;
    console.error("yomifuda-tts:", error);
  }
}

for (const button of buttons) {
  button.addEventListener("click", () => {
    const again = run?.button === button;
    stop();
    if (!again) play(button);
  });
}
