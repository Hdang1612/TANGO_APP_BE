import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class SearchQueryDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập từ khóa tìm kiếm' })
  @MaxLength(60, { message: 'Từ khóa tối đa 60 ký tự' })
  q!: string;

  /** Bản hiragana do trình duyệt đổi từ romaji, để tìm được "sewa" ra "せわ" */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  kana?: string;

  /** Số kết quả tối đa cho mỗi loại */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
