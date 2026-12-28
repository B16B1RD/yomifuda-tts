// ページの文章を文に切り、文ごとに元の文字の位置を返す。ブラウザーでも Node（linkedom）でも同じ結果になる。

const INLINE = new Set(("a abbr b bdi bdo cite code data del dfn em i img ins kbd label mark picture q rb ruby s samp small source "
  + "span strong sub sup time u var wbr font").split(" "));
// 読まない要素。前後の文章は 1 つの文として続く（東<rt>ひがし</rt>京）。
const SILENT = new Set("script style noscript template rt rp svg math select button".split(" "));
// 読まない要素。前後の文章はここで切れる。
const SEPARATE = new Set("pre textarea audio video iframe canvas object yomifuda-player".split(" "));

const SPACE = /[\s\uFEFF]/;
const WORD = /[\p{L}\p{N}]/u;
const DIGIT = /\p{Nd}/u;
const ENDS = "。．！？!?…";
const OPENING = "「『（(【〈《“‘";
const CLOSING = "」』）)】〉》\"'”’";

const unread = (element) => SILENT.has(element.localName) || SEPARATE.has(element.localName) || element.hasAttribute("hidden")
  || element.getAttribute("aria-hidden") === "true" || element.hasAttribute("data-yomifuda-skip");

/** <ruby> の読み。読みの無い所（食<rt>た</rt>べ<rt></rt>物<rt>もの</rt> の べ）は、書かれた文字のまま。 */
function rubyReading(ruby) {
  let reading = "", base = "";
  for (const node of ruby.childNodes) {
    if (["rt", "rtc"].includes(node.localName)) {
      reading += node.textContent.trim() || base;
      base = "";
    } else if (node.localName !== "rp") {
      base += node.textContent.trim();
    }
  }
  return reading + base;
}

/** 段落ごとの文字の列。空白の続きは 1 つの " " にし、文字は元のテキストノードと位置を持つ。`rubies` は、列の中のルビの範囲。 */
function blocks(root) {
  const block = () => Object.assign([], { rubies: [] });
  const out = [block()];
  const cut = () => out.push(block());
  const walk = (parent) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) {
        let at = 0;
        for (const char of node.data) {
          const block = out[out.length - 1];
          const space = SPACE.test(char);
          if (!space || (block.length && block[block.length - 1].char !== " ")) {
            block.push({ char: space ? " " : char, node, start: at, end: at + char.length });
          }
          at += char.length;
        }
      } else if (node.nodeType === 1) {
        const inline = INLINE.has(node.localName) || SILENT.has(node.localName);
        if (!inline) cut();
        const current = out[out.length - 1], from = current.length;
        if (!unread(node)) walk(node);
        if (node.localName === "ruby" && current.length > from) current.rubies.push({ from, to: current.length, reading: rubyReading(node) });
        if (!inline) cut();
      }
    }
  };
  walk(root);
  return out;
}

// 数字の間の ．（１．５）は小数点で、文の終わりではない。
const decimalPoint = (chars, i) => chars[i] === "．" && i > 0 && i < chars.length - 1 && DIGIT.test(chars[i - 1]) && DIGIT.test(chars[i + 1]);

/** 段落の文の [始まり, 終わり)。chibi-runtime の js/frontend.js の sentences と同じ切り方をする。 */
function ranges(chars) {
  const parts = [];
  let start = 0, depth = 0, ended = false;
  chars.forEach((char, i) => {
    if (ended && (CLOSING.includes(char) || ENDS.includes(char))) {
      parts[parts.length - 1][1] = start = i + 1;
      return;
    }
    ended = false;
    if (OPENING.includes(char)) depth += 1;
    else if (CLOSING.includes(char) && depth) depth -= 1;
    else if (ENDS.includes(char) && !depth && !decimalPoint(chars, i)) {
      parts.push([start, i + 1]);
      start = i + 1;
      ended = true;
    }
  });
  if (start < chars.length) parts.push([start, chars.length]);
  const hasWord = ([from, to]) => WORD.test(chars.slice(from, to).join(""));
  const merged = [];
  for (const part of parts) {
    if (merged.length && !hasWord(part)) merged[merged.length - 1][1] = part[1];
    else merged.push(part);
  }
  return merged.filter(hasWord).map(([from, to]) => {
    while (chars[from] === " ") from += 1;
    while (chars[to - 1] === " ") to -= 1;
    return [from, to];
  });
}

/**
 * `root` の中の文を、文書の順に返す。`pieces` は文がまたがるテキストノードごとの範囲で、そのまま Range にできる。
 * `rubies` は、文の中のルビ。
 * @returns {{ text: string, pieces: { node: Text, start: number, end: number }[], rubies: { base: string, reading: string }[] }[]}
 */
export function collect(root) {
  return blocks(root).flatMap((block) => ranges(block.map(({ char }) => char)).map(([from, to]) => {
    const pieces = [];
    for (const { node, start, end } of block.slice(from, to)) {
      const last = pieces[pieces.length - 1];
      if (last?.node === node) last.end = end;
      else pieces.push({ node, start, end });
    }
    const written = (start, end) => block.slice(start, end).map(({ char }) => char).join("");
    const rubies = block.rubies.filter((ruby) => from <= ruby.from && ruby.to <= to)
      .map((ruby) => ({ base: written(ruby.from, ruby.to).trim(), reading: ruby.reading }));
    return { text: written(from, to), pieces, rubies };
  }));
}
