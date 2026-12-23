import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Max,
  Min,
} from 'class-validator';
import {
  MAX_PART_URLS_PER_REQUEST,
  MAX_UPLOAD_PARTS,
} from '../videos.constants';

export class CreatePartUrlsDto {
  /** Numbers of the parts to upload, starting at 1. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PART_URLS_PER_REQUEST)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(MAX_UPLOAD_PARTS, { each: true })
  part_numbers: number[];
}
