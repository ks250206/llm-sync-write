// Convert typographic exponents and indices to unambiguous, copyable ASCII.
const superscript = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻";
const subscript = "₀₁₂₃₄₅₆₇₈₉₊₋";
const ascii = "0123456789+-";
const mapRun = (run, alphabet) => Array.from(run, (c) => ascii[alphabet.indexOf(c)]).join("");

export function plainText(value) {
  return (
    value
      .replace(/\r\n?/g, "\n")
      .replace(/[\u200B\u2060\uFEFF\u00AD]/g, "")
      .replace(/[\t\p{Zs}]+/gu, " ")
      .replace(
        /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/gu,
        (run, offset, input) => (input[offset - 1] === "^" ? "" : "^") + mapRun(run, superscript),
      )
      .replace(/<sup>([-+−0-9]+)<\/sup>/gi, "^$1")
      .replace(/<sub>([-+−0-9]+)<\/sub>/gi, "$1")
      .replace(/<\/?(?:strong|em|b|i)>/gi, "")
      .replace(/[₀₁₂₃₄₅₆₇₈₉₊₋]+/gu, (run) => mapRun(run, subscript))
      .replace(/^\s*\x60\x60\x60(?:\w+)?[ \t]*\n?|^\s*\x60\x60\x60[ \t]*$/gm, "")
      .replace(/^[ ]{0,3}#{1,6} +/gm, "")
      // A leading "- ", "+ " or "> " stays: in a formula it is a sign, not a list marker.
      .replace(/(?<!\w)(\*\*|~~|__)(?=\S)([\s\S]+?)\1(?!\w)/g, "$2")
      // A star after ^ or before closing punctuation is content: $a^*$ and footnote marks (*) stay.
      .replace(/(?<![\w*^\\])\*(?=[^\s*)\]}$.,;:])([^*\n]+?)(?<![\s^\\(])\*(?![\w*])/g, "$1")
      .replace(/(?<!\w)_(?=[^\s_])([^_\n]+?)_(?!\w)/g, "$1")
      .replace(/\x60([^\x60\n]+)\x60/g, "$1")
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
      .replace(
        // Script extensions also cover the long vowel mark and Japanese punctuation.
        /(?<=[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]) +(?=[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])/gu,
        "",
      )
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}
