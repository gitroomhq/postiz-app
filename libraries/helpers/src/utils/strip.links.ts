// The letters, marks and digits of the scripts written with spaces between
// words (he.wikipedia.org/wiki/שלום, ru.wikipedia.org/wiki/Москва, café). Like
// on X, Chinese, Japanese, Korean, Thai and full-width letters stay out: their
// text runs on right after a link without a space. These patterns need the u flag
const urlLetter = `(?![\\x00-\\x7F\\uFF00-\\uFFEF\\p{sc=Common}\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}])[\\p{L}\\p{M}\\p{N}]`;

// The path of a link: it can hold , ! ' * $ ; (Google Maps links, for example)
// and a stored &amp;, but it stops before any other entity (&nbsp;) and never
// ends with the period or the comma of the sentence around it. Parentheses only
// count in pairs (Wikipedia's Foo_(bar)), so "(see https://a.com/x)" keeps its ).
// A possessive 's ("postiz-app's repo") and a , or ; that starts the next link
// ("a.com/1,https://b.com/2") are not part of it
const urlChar = `(?:&amp;|(?!&[a-zA-Z0-9#]+;)[-a-zA-Z0-9@:%_+.~#?&/=!$*]|[,;](?!https?:\\/\\/)|'(?!s\\b)|${urlLetter})`;
const urlParens = `\\((?:${urlChar})*\\)`;
const urlPath = `(?:${urlChar}|${urlParens})*(?:[-a-zA-Z0-9@%_+~#/=]|${urlLetter}|${urlParens})`;

// Scheme'd URLs - the short linking service uses the same detection. The path
// starts with / ? # or a port, so "postiz.com's" or "a.com,b.com" stay apart
export const schemeUrl = new RegExp(
  `https?:\\/\\/(?:www\\.)?[-a-zA-Z0-9@:%._\\+~#=]{1,256}\\.[a-zA-Z0-9()]{1,6}\\b(?:(?=[/?#:])${urlPath})?`,
  'u'
);

// Scheme-less domains (postiz.com, bit.ly/abc): X linkifies these into t.co
// links exactly like full URLs, so they count as link posts too. The TLD list
// is the common subset of what X linkifies - intentionally NOT synced with the
// short linking service, which must only rewrite real scheme'd URLs.
// The lookbehind keeps email addresses (user@domain.com) and dotted paths
// intact - X does not linkify those either.
const bareDomainTlds =
  'online|store|cloud|social|world|blog|shop|site|tech|news|live|link|info|app|dev|xyz|com|net|org|edu|gov|biz|io|co|ai|me|tv|cc|ly|gl|sh|fm|am|be|to|gg|so|is|us|uk|ca|au|de|fr|es|it|nl|se|no|dk|fi|pl|ch|at|ie|nz|za|in|jp|br|mx|ru|eu';

const bareDomain = new RegExp(
  `(?<![\\w@./-])(?:[a-zA-Z0-9-]+\\.)+(?:${bareDomainTlds})\\b(?:\\/(?:${urlPath})?)?`,
  'u'
);

// no capturing groups in here: convertToAscii splits text with it
export const urlRegex = () =>
  new RegExp(`(?:${schemeUrl.source})|(?:${bareDomain.source})`, 'gmiu');

// the first http(s) link of the text, the one a link preview card is made from
export function firstLink(text?: string | null): string {
  return ((text || '').match(schemeUrl)?.[0] || '').replace(/&amp;/g, '&');
}

export function hasLinks(text?: string | null): boolean {
  return !!(text || '').match(urlRegex());
}

export function stripLinks(text?: string | null): string {
  return (text || '')
    // the punctuation right after a link goes with it ("Visit ." otherwise)
    .replace(new RegExp(`(?:${urlRegex().source})[.,!?;:]*`, 'gmiu'), '')
    // collapse the whitespace / empty anchor leftovers the removed link left behind
    .replace(/<a\b[^>]*>\s*<\/a>/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +\n/g, '\n')
    .trim();
}
