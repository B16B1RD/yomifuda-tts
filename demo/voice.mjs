// 記事のページの「声」「高さ」「速さ」の欄で選んだ値を、欄の name と同じ名の属性で、読み上げの部品に渡す。
const selects = document.querySelectorAll(".listen select"), player = document.querySelector("yomifuda-player");
const choose = () => { for (const { name, value } of selects) player.setAttribute(name, value); };
for (const select of selects) select.addEventListener("change", choose);
// 再読み込みや「戻る」で、ブラウザーが欄の値を前のものに戻すことがある。戻し終わった後で合わせる。
addEventListener("pageshow", choose);
