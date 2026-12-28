// 記事のページの「声」の欄で選んだ声を、読み上げの部品に渡す。
const select = document.querySelector("#voice"), player = document.querySelector("yomifuda-player");
const choose = () => player.setAttribute("voice", select.value);
select.addEventListener("change", choose);
// 再読み込みや「戻る」で、ブラウザが欄の値を前のものに戻すことがある。戻し終わった後で合わせる。
addEventListener("pageshow", choose);
