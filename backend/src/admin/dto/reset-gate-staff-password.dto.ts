import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class ResetGateStaffPasswordDto {
  @IsString()
  @MinLength(8, { message: 'Temporary password must be at least 8 characters' })
  @MaxLength(100)
  newPassword: string;

  @IsString()
  @IsNotEmpty({ message: 'Enter your organizer account password to confirm' })
  @MaxLength(200)
  organizerPassword: string;
}
