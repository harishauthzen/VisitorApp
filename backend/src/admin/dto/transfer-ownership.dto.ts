import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class TransferOwnershipDto {
  @IsString()
  @IsNotEmpty({ message: 'Enter your account password to confirm ownership transfer' })
  @MaxLength(200)
  password: string;

  @IsOptional()
  @IsBoolean()
  keepSelfAsGateStaff?: boolean;
}
