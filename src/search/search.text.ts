// Hàm thuần dùng cho tìm kiếm: chuẩn hóa chuỗi, dựng mẫu khớp, chấm điểm.

const VIETNAMESE_LETTERS: Record<string, string> = {
  a: 'àáạảãâầấậẩẫăằắặẳẵ',
  e: 'èéẹẻẽêềếệểễ',
  i: 'ìíịỉĩ',
  o: 'òóọỏõôồốộổỗơờớợởỡ',
  u: 'ùúụủũưừứựửữ',
  y: 'ỳýỵỷỹ',
  d: 'đ',
};

// Bảng đổi chữ có dấu thành chữ không dấu, cả hoa lẫn thường. Cùng bảng này
// được đưa cho hàm translate() của Postgres để hai bên khớp nhau, và vì đã
// gồm chữ hoa nên không phụ thuộc vào locale của database.
const accentPairs = Object.entries(VIETNAMESE_LETTERS).flatMap(
  ([base, accented]) =>
    [...accented].flatMap((char) => [
      [char, base],
      [char.toUpperCase(), base],
    ]),
);
export const ACCENT_FROM = accentPairs.map(([from]) => from).join('');
export const ACCENT_TO = accentPairs.map(([, to]) => to).join('');

const ACCENT_MAP = new Map(accentPairs.map(([from, to]) => [from, to]));

/** "Thế Thoại" -> "the thoai" */
export function foldVietnamese(text: string): string {
  return [...text.normalize('NFC')]
    .map((char) => ACCENT_MAP.get(char) ?? char)
    .join('')
    .toLowerCase();
}

const shiftKana = (text: string, from: RegExp, offset: number) =>
  text.replace(from, (char) =>
    String.fromCharCode(char.charCodeAt(0) + offset),
  );

export const toHiragana = (text: string) => shiftKana(text, /[ァ-ヶ]/g, -0x60);
export const toKatakana = (text: string) => shiftKana(text, /[ぁ-ゖ]/g, 0x60);

/** Thêm \ trước %, _ và \ để không bị hiểu là ký tự đại diện của LIKE */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');

export interface SearchTerms {
  /** Dùng cho cột tiếng Nhật: gồm cả bản hiragana và katakana */
  japanese: string[];
  /** Dùng cho cột tiếng Việt, đã bỏ dấu và hạ chữ thường */
  vietnamese: string;
}

/** `kana` là bản hiragana do trình duyệt đổi từ romaji (sewa -> せわ) */
export function buildTerms(query: string, kana?: string): SearchTerms {
  const clean = (text?: string) => text?.trim().replace(/\s+/g, ' ') ?? '';
  const q = clean(query);
  const k = clean(kana);
  const japanese = [q, toHiragana(q), toKatakana(q)];
  if (k) japanese.push(toHiragana(k), toKatakana(k));
  return {
    japanese: [...new Set(japanese.filter(Boolean))],
    vietnamese: foldVietnamese(q),
  };
}

export const toPattern = (term: string) => `%${escapeLike(term)}%`;

export type Language = 'japanese' | 'vietnamese';

// Một ô có thể là "せわ 世話": mỗi phần cũng được tính là một từ
const PARTS = /[\s\u3000,，、/・;；]+/;

function normalize(text: string, language: Language) {
  return language === 'vietnamese'
    ? foldVietnamese(text)
    : toHiragana(text.toLowerCase());
}

/** 0 khớp đúng, 1 khớp đầu từ, 2 khớp đầu một phần, 3 có chứa, null không khớp */
export function matchRank(
  value: string | null | undefined,
  terms: SearchTerms,
  language: Language,
): number | null {
  if (!value) return null;
  const wanted =
    language === 'vietnamese'
      ? [terms.vietnamese]
      : terms.japanese.map((term) => normalize(term, 'japanese'));
  const whole = normalize(value, language);
  // Ô tiếng Nhật có thể là "cách đọc + chữ Hán": mỗi phần cũng là một từ.
  // Tiếng Việt thì chỉ xét cả cụm, nếu không từng chữ lẻ sẽ khớp "đúng".
  const parts =
    language === 'japanese' ? whole.split(PARTS).filter(Boolean) : [];

  let best: number | null = null;
  const consider = (rank: number) => {
    if (best === null || rank < best) best = rank;
  };

  for (const term of wanted) {
    if (!term) continue;
    if (whole === term) consider(0);
    else if (whole.startsWith(term)) consider(1);
    else if (language === 'vietnamese' && ` ${whole}`.includes(` ${term}`)) {
      consider(2);
    } else if (whole.includes(term)) consider(3);

    for (const part of parts) {
      if (part === term) consider(0);
      else if (part.startsWith(term)) consider(2);
    }
  }
  return best;
}

export interface RankField {
  value: string | null | undefined;
  language: Language;
  /** Cộng thêm cho trường ít quan trọng (vd. mô tả so với tên) */
  penalty?: number;
}

/** Điểm của một mục = điểm tốt nhất trong các trường, thấp hơn là tốt hơn */
export function rankItem(fields: RankField[], terms: SearchTerms): number {
  let best = Number.POSITIVE_INFINITY;
  for (const field of fields) {
    const rank = matchRank(field.value, terms, field.language);
    if (rank !== null) best = Math.min(best, rank + (field.penalty ?? 0));
  }
  return best;
}

/** Sắp xếp ổn định theo điểm, giữ thứ tự cũ khi bằng điểm */
export function sortByRank<T>(items: T[], score: (item: T) => number): T[] {
  return items
    .map((item, index) => ({ item, index, rank: score(item) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => item);
}
