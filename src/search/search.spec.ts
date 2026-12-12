import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { SearchService } from './search.service.js';
import {
  ACCENT_FROM,
  ACCENT_TO,
  buildTerms,
  escapeLike,
  foldVietnamese,
  matchRank,
  rankItem,
  toHiragana,
  toKatakana,
  toPattern,
} from './search.text.js';

describe('bỏ dấu tiếng Việt', () => {
  it('hai chuỗi của bảng đổi dài bằng nhau để translate() hoạt động', () => {
    expect([...ACCENT_FROM]).toHaveLength([...ACCENT_TO].length);
  });

  it('đổi cả chữ hoa, chữ thường và đ', () => {
    expect(foldVietnamese('THẾ THOẠI')).toBe('the thoai');
    expect(foldVietnamese('Đường đi')).toBe('duong di');
    expect(foldVietnamese('chăm sóc')).toBe('cham soc');
  });

  it('giữ nguyên chữ không phải tiếng Việt', () => {
    expect(foldVietnamese('世話 せわ ABC')).toBe('世話 せわ abc');
  });

  it('chấp nhận chữ có dấu viết rời (NFD)', () => {
    expect(foldVietnamese('chăm sóc')).toBe('cham soc');
  });
});

describe('kana', () => {
  it('đổi qua lại giữa hiragana và katakana, giữ dấu ー', () => {
    expect(toKatakana('こーひー')).toBe('コーヒー');
    expect(toHiragana('コーヒー')).toBe('こーひー');
  });
});

describe('buildTerms', () => {
  it('thêm bản hiragana, katakana và bản romaji đã đổi', () => {
    const terms = buildTerms('こーひー', 'こーひー');
    expect(terms.japanese).toEqual(['こーひー', 'コーヒー']);
    const fromRomaji = buildTerms('sewa', 'せわ');
    expect(fromRomaji.japanese).toEqual(
      expect.arrayContaining(['sewa', 'せわ', 'セワ']),
    );
  });

  it('gộp khoảng trắng và bỏ dấu cho tiếng Việt', () => {
    expect(buildTerms('  Chăm   sóc ').vietnamese).toBe('cham soc');
  });
});

describe('mẫu LIKE', () => {
  it('thoát ký tự đại diện để không khớp mọi thứ', () => {
    expect(escapeLike('100%_a\\b')).toBe('100\\%\\_a\\\\b');
    expect(toPattern('a%')).toBe('%a\\%%');
  });
});

describe('chấm điểm', () => {
  const terms = (q: string) => buildTerms(q);

  it('khớp đúng < đầu từ < có chứa', () => {
    const rank = (value: string) =>
      matchRank(value, terms('cham'), 'vietnamese');
    expect(rank('chăm')).toBe(0);
    expect(rank('chăm sóc')).toBe(1);
    expect(rank('rất chăm chỉ')).toBe(2);
    expect(rank('siêu chămm')).toBe(2);
    expect(rank('sáchăm')).toBe(3);
    expect(rank('khác')).toBeNull();
  });

  it('từ trong ô "cách đọc　chữ Hán" tính là khớp đúng', () => {
    expect(matchRank('せわ　世話', terms('世話'), 'japanese')).toBe(0);
    expect(matchRank('せわ　世話', terms('せわ'), 'japanese')).toBe(0);
  });

  it('katakana và hiragana là một', () => {
    expect(matchRank('コーヒー', terms('こーひー'), 'japanese')).toBe(0);
  });

  it('trường ít quan trọng bị cộng điểm phạt', () => {
    const t = terms('mèo');
    const main = rankItem([{ value: 'mèo', language: 'vietnamese' }], t);
    const minor = rankItem(
      [{ value: 'mèo', language: 'vietnamese', penalty: 2 }],
      t,
    );
    expect(main).toBeLessThan(minor);
  });

  it('không khớp trường nào thì là vô cực', () => {
    expect(
      rankItem([{ value: 'abc', language: 'vietnamese' }], terms('x')),
    ).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('SearchService', () => {
  const total = (n: number) => ({ total: n });
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: SearchService;

  beforeEach(async () => {
    queryRaw = vi.fn();
    const module = await Test.createTestingModule({
      providers: [
        SearchService,
        { provide: PrismaService, useValue: { $queryRaw: queryRaw } },
      ],
    }).compile();
    service = module.get(SearchService);
  });

  it('xếp khớp tốt nhất lên đầu, cắt theo limit và giữ tổng số', async () => {
    queryRaw
      .mockResolvedValueOnce([
        {
          id: 'a',
          japanese: '世話',
          vietnamese: 'chăm sóc kỹ',
          hanViet: null,
          lessonId: 'l',
          lessonTitle: 'L',
          ...total(3),
        },
        {
          id: 'b',
          japanese: 'お世話',
          vietnamese: 'chăm',
          hanViet: null,
          lessonId: 'l',
          lessonTitle: 'L',
          ...total(3),
        },
        {
          id: 'c',
          japanese: 'x',
          vietnamese: 'rất chăm',
          hanViet: null,
          lessonId: 'l',
          lessonTitle: 'L',
          ...total(3),
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.search('cham', undefined, 2);

    expect(result.vocabularies.total).toBe(3);
    expect(result.vocabularies.items.map((item) => item.id)).toEqual([
      'b',
      'a',
    ]);
    expect(result.vocabularies.items[0]).not.toHaveProperty('total');
    expect(result.kanjis).toEqual({ total: 0, items: [] });
  });

  it('ngữ pháp trả kèm câu ví dụ khớp', async () => {
    queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'g',
          name: '〜そうです',
          usage: 'có vẻ',
          structure: null,
          groupId: null,
          groupName: null,
          examples: [
            { japanese: '雨が降りそうです', vietnamese: 'Trời có vẻ mưa' },
            { japanese: '高そうです', vietnamese: 'Trông đắt' },
          ],
          ...total(1),
        },
      ]);

    const { grammars } = await service.search('đắt');
    expect(grammars.items[0].matchedExample).toEqual({
      japanese: '高そうです',
      vietnamese: 'Trông đắt',
    });
    expect(grammars.items[0]).not.toHaveProperty('examples');
  });

  it('chịu được ví dụ có dữ liệu sai kiểu', async () => {
    queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'g',
          name: 'そう',
          usage: '',
          structure: null,
          groupId: null,
          groupName: null,
          examples: 'hỏng',
          ...total(1),
        },
      ]);
    const { grammars } = await service.search('そう');
    expect(grammars.items).toHaveLength(1);
    expect(grammars.items[0].matchedExample).toBeUndefined();
  });
});
