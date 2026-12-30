// Fixes for Tesseract's Bangla output, from the desktop Bangla OCR app (bangla_ocr/ocr.py, clean_bangla).
// Each fix is for a sequence no real word has, or a misread whose wrong form is not a word, so a correct word is
// never touched.

// Signs that must sit on the letter before them: ঁ ং ঃ ় া-ৌ ্ ৗ
const BN_MARK = '[ঁ-ঃ়া-্ৗ]';
// A space or zero-width character Tesseract sometimes puts before such a sign ("ন ং": a broken word).
const GAP_BEFORE_MARK = new RegExp(`[ \\t\\u200b\\u200c\\u200d\\ufeff]+(?=${BN_MARK})`, 'gu');
// The dari "।" read as a pipe right after Bangla text.
const DARI = /(?<=[ঀ-৿]) ?[|](?=\s|$)/gmu;

// Old Bijoy documents often type a conjunct + ে-kar in the wrong order, so the page shows "যাচেছ".
const BIJOY_TYPO_FIXES: [string, string][] = [['চেছ', 'চ্ছে']];

// ঐ, ঔ and ঋ misread as এ, ও, খ (and variants), paired with stems that are not words without the right letter.
const LETTER_MISREADS: Record<string, string[]> = {
  'ঐ': ['এ', 'এঁ', "এ'", "এঁ'", 'এ’', 'এঁ’'],
  'ঔ': ['ও', 'ওঁ', 'গঁ', 'গু'],
  'ঋ': ['খ'],
};
const LETTER_STEMS: Record<string, string[]> = {
  'ঐ': ['রাবত', 'তিহ্য', 'তিহাসিক', 'ক্য', 'শ্বর্য', 'চ্ছিক', 'ন্দ্রজাল', 'কতান'],
  'ঔ': ['ষধ', 'ৎসুক্য', 'পন্যাসিক', 'পনিবেশিক', 'দার্য', 'দ্ধত্য'],
  'ঋ': ['ষি', 'তু', 'গ্বেদ'],
};
const WORD_START_FIXES = new Map<string, string>();
for (const [letter, stems] of Object.entries(LETTER_STEMS)) {
  for (const wrong of LETTER_MISREADS[letter]) {
    for (const stem of stems) WORD_START_FIXES.set((wrong + stem).normalize('NFC'), (letter + stem).normalize('NFC'));
  }
}
// A dropped chandrabindu, only where the word without it does not exist.
for (const [wrong, right] of [['কাধ', 'কাঁধ'], ['হাড়ি', 'হাঁড়ি'], ['ঝাপি', 'ঝাঁপি'], ['ফাক', 'ফাঁক'], ['দাড়া', 'দাঁড়া'], ['শুড়', 'শুঁড়'], ['ষাড়', 'ষাঁড়']]) {
  WORD_START_FIXES.set(wrong.normalize('NFC'), right.normalize('NFC'));
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORD_START_FIX = new RegExp(
  `(?<![ঀ-৿\\u200c\\u200d])(${[...WORD_START_FIXES.keys()].sort((a, b) => b.length - a.length).map(escape).join('|')})`, 'gu');

const KAR = '[া-ৌৗ]';
const HALANT_BEFORE_KAR = new RegExp(`্(?=${KAR})`, 'gu'); // ন্া -> না
const NUKTA_AFTER_KAR = new RegExp(`(${KAR})়`, 'gu'); // যে় -> য়ে
const DOUBLE_SIGN = new RegExp(`(${KAR}|[ঁ-ঃ্])\\1`, 'gu'); // াা -> া
// No Bangla word starts with a reph, so a word-initial "র্য" is র‍্য (র‍্যাব).
const WORD_START_RA_YA = /(?<![ঀ-৿‍])র্য/gu;

export function cleanBangla(text: string) {
  let out = text.replace(/◌/g, '');
  out = out.replace(GAP_BEFORE_MARK, '');
  out = out.replace(HALANT_BEFORE_KAR, '');
  out = out.replace(NUKTA_AFTER_KAR, '়$1');
  out = out.replace(DOUBLE_SIGN, '$1');
  out = out.normalize('NFC');
  out = out.replace(WORD_START_RA_YA, 'র‍্য');
  for (const [wrong, right] of BIJOY_TYPO_FIXES) out = out.split(wrong).join(right);
  out = out.replace(WORD_START_FIX, (m) => WORD_START_FIXES.get(m) ?? m);
  return out.replace(DARI, '।');
}
