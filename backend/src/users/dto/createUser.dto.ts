import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';

import { NoEmoji } from '../../common/emojiValidator.decorator.js';

export class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  @Length(2, 50)
  @NoEmoji()
  firstName: string;

  @IsString()
  @IsNotEmpty()
  @NoEmoji()
  @Length(2, 50)
  lastName: string;

  @IsString()
  @IsNotEmpty()
  gender: string;

  @IsString()
  @IsNotEmpty()
  @Length(2, 100)
  @NoEmoji()
  city: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  @NoEmoji()
  company?: string;
}
