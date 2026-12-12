import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ACCENT_FROM,
  ACCENT_TO,
  buildTerms,
  foldVietnamese,
  rankItem,
  SearchTerms,
  sortByRank,
  toHiragana,
  toPattern,
} from './search.text.js';

const DEFAULT_LIMIT = 8;
// Lấy dư rồi mới xếp hạng, để kết quả khớp tốt nhất không bị cắt mất
const FETCH_LIMIT = 100;

export interface Group<T> {
  total: number;
  items: T[];
}

export interface VocabularyRow {
  id: string;
  japanese: string;
  vietnamese: string;
  hanViet: string | null;
  lessonId: string;
  lessonTitle: string;
  total: number;
}

export interface KanjiRow {
  id: string;
  character: string;
  meaning: string;
  hanViet: string | null;
  onYomi: string | null;
  kunYomi: string | null;
  lessonId: string;
  lessonTitle: string;
  total: number;
}

export interface GrammarRow {
  id: string;
  name: string;
  usage: string;
  structure: string | null;
  examples: unknown;
  groupId: string | null;
  groupName: string | null;
  total: number;
}

export interface Example {
  japanese: string;
  vietnamese?: string;
}

const isExample = (value: unknown): value is Example =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Example).japanese === 'string';

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(query: string, kana?: string, limit = DEFAULT_LIMIT) {
    const terms = buildTerms(query, kana);
    const [vocabularies, kanjis, grammars] = await Promise.all([
      this.vocabularies(terms, limit),
      this.kanjis(terms, limit),
      this.grammars(terms, limit),
    ]);
    return { query: query.trim(), vocabularies, kanjis, grammars };
  }

  // Chỉ SELECT, mọi giá trị người dùng đều đi qua tham số của Prisma

  /** Cột tiếng Nhật: khớp với bản hiragana và katakana của từ khóa */
  private jp(column: Prisma.Sql, terms: SearchTerms) {
    const patterns = terms.japanese.map(toPattern);
    return Prisma.sql`${column} ILIKE ANY(${patterns}::text[])`;
  }

  /** Cột tiếng Việt: bỏ dấu cả hai phía rồi mới so */
  private vi(column: Prisma.Sql, terms: SearchTerms) {
    return Prisma.sql`translate(${column}, ${ACCENT_FROM}, ${ACCENT_TO}) ILIKE ${toPattern(terms.vietnamese)}`;
  }

  private async vocabularies(
    terms: SearchTerms,
    limit: number,
  ): Promise<Group<Omit<VocabularyRow, 'total'>>> {
    const rows = await this.prisma.$queryRaw<VocabularyRow[]>`
      SELECT v.id, v.japanese, v.vietnamese, v."hanViet", v."lessonId",
             l.title AS "lessonTitle", COUNT(*) OVER()::int AS total
      FROM "Vocabulary" v
      JOIN "Lesson" l ON l.id = v."lessonId"
      WHERE ${this.jp(Prisma.sql`v.japanese`, terms)}
         OR ${this.vi(Prisma.sql`v.vietnamese`, terms)}
         OR ${this.vi(Prisma.sql`COALESCE(v."hanViet", '')`, terms)}
      ORDER BY v."createdAt" DESC
      LIMIT ${FETCH_LIMIT}`;

    return this.finish(rows, limit, (row) =>
      rankItem(
        [
          { value: row.japanese, language: 'japanese' },
          { value: row.vietnamese, language: 'vietnamese', penalty: 0.5 },
          { value: row.hanViet, language: 'vietnamese', penalty: 0.5 },
        ],
        terms,
      ),
    );
  }

  private async kanjis(
    terms: SearchTerms,
    limit: number,
  ): Promise<Group<Omit<KanjiRow, 'total'>>> {
    const rows = await this.prisma.$queryRaw<KanjiRow[]>`
      SELECT k.id, k.character, k.meaning, k."hanViet", k."onYomi", k."kunYomi",
             k."lessonId", l.title AS "lessonTitle", COUNT(*) OVER()::int AS total
      FROM "Kanji" k
      JOIN "Lesson" l ON l.id = k."lessonId"
      WHERE ${this.jp(Prisma.sql`k.character`, terms)}
         OR ${this.jp(Prisma.sql`COALESCE(k."onYomi", '')`, terms)}
         OR ${this.jp(Prisma.sql`COALESCE(k."kunYomi", '')`, terms)}
         OR ${this.vi(Prisma.sql`k.meaning`, terms)}
         OR ${this.vi(Prisma.sql`COALESCE(k."hanViet", '')`, terms)}
      ORDER BY k."createdAt" DESC
      LIMIT ${FETCH_LIMIT}`;

    return this.finish(rows, limit, (row) =>
      rankItem(
        [
          { value: row.character, language: 'japanese' },
          { value: row.hanViet, language: 'vietnamese' },
          { value: row.meaning, language: 'vietnamese', penalty: 0.5 },
          { value: row.onYomi, language: 'japanese', penalty: 0.5 },
          { value: row.kunYomi, language: 'japanese', penalty: 0.5 },
        ],
        terms,
      ),
    );
  }

  private async grammars(terms: SearchTerms, limit: number) {
    // Tìm trong từng câu ví dụ, không tìm trên cả chuỗi JSON để từ khóa như
    // "japanese" không khớp nhầm với tên trường
    const inExamples = Prisma.sql`EXISTS (
      SELECT 1 FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(g.examples) = 'array' THEN g.examples ELSE '[]'::jsonb END
      ) AS e
      WHERE ${this.jp(Prisma.sql`COALESCE(e->>'japanese', '')`, terms)}
         OR ${this.vi(Prisma.sql`COALESCE(e->>'vietnamese', '')`, terms)}
    )`;

    const rows = await this.prisma.$queryRaw<GrammarRow[]>`
      SELECT g.id, g.name, g.usage, g.structure, g.examples, g."groupId",
             gg.name AS "groupName", COUNT(*) OVER()::int AS total
      FROM "Grammar" g
      LEFT JOIN "GrammarGroup" gg ON gg.id = g."groupId"
      WHERE ${this.jp(Prisma.sql`g.name`, terms)}
         OR ${this.jp(Prisma.sql`COALESCE(g.structure, '')`, terms)}
         OR ${this.vi(Prisma.sql`g.name`, terms)}
         OR ${this.vi(Prisma.sql`g.usage`, terms)}
         OR ${inExamples}
      ORDER BY g."createdAt" DESC
      LIMIT ${FETCH_LIMIT}`;

    const group = this.finish(rows, limit, (row) =>
      rankItem(
        [
          { value: row.name, language: 'japanese' },
          { value: row.name, language: 'vietnamese' },
          { value: row.structure, language: 'japanese', penalty: 0.5 },
          { value: row.usage, language: 'vietnamese', penalty: 1 },
          ...this.examplesOf(row).flatMap((example) => [
            {
              value: example.japanese,
              language: 'japanese' as const,
              penalty: 2,
            },
            {
              value: example.vietnamese,
              language: 'vietnamese' as const,
              penalty: 2,
            },
          ]),
        ],
        terms,
      ),
    );

    return {
      total: group.total,
      items: group.items.map(({ examples, ...row }) => ({
        ...row,
        // Câu ví dụ khớp đầu tiên, để hiển thị vì sao mục này xuất hiện
        matchedExample: this.matchedExample(examples, terms),
      })),
    };
  }

  private examplesOf(row: Pick<GrammarRow, 'examples'>): Example[] {
    return Array.isArray(row.examples) ? row.examples.filter(isExample) : [];
  }

  private matchedExample(examples: unknown, terms: SearchTerms) {
    const japanese = terms.japanese.map(toHiragana);
    return this.examplesOf({ examples }).find(
      (example) =>
        japanese.some((term) => toHiragana(example.japanese).includes(term)) ||
        foldVietnamese(example.vietnamese ?? '').includes(terms.vietnamese),
    );
  }

  /** Xếp hạng, cắt theo `limit` và bỏ cột đếm tổng */
  private finish<T extends { total: number }>(
    rows: T[],
    limit: number,
    score: (row: T) => number,
  ): Group<Omit<T, 'total'>> {
    const ranked = sortByRank(rows, score).slice(0, limit);
    return {
      total: rows[0]?.total ?? 0,
      items: ranked.map(({ total: _total, ...rest }) => rest),
    };
  }
}
