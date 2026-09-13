import { ApiProperty } from "@nestjs/swagger";

export class ProfileWeightResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "2026-09-03" })
  date: string;

  @ApiProperty({ example: 82.5 })
  weight: number;

  @ApiProperty({ format: "date-time" })
  createdAt: Date;

  @ApiProperty({ format: "date-time" })
  updatedAt: Date;
}
