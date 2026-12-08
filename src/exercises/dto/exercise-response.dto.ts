import { ApiProperty } from "@nestjs/swagger";
import { BodyPart } from "../body-part";

export class ExerciseResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Podciąganie" })
  namePl: string;

  @ApiProperty({ example: "Pull Up" })
  nameEn: string;

  @ApiProperty({ nullable: true, example: "Podciąganie na drążku." })
  descriptionPl: string | null;

  @ApiProperty({
    nullable: true,
    example: "Bodyweight pull-up performed on a bar.",
  })
  descriptionEn: string | null;

  @ApiProperty({ enum: BodyPart, example: BodyPart.BACK })
  bodyPart: BodyPart;

  @ApiProperty({ example: true })
  isBodyweight: boolean;

  @ApiProperty({ example: false })
  isCardio: boolean;

  @ApiProperty({ example: false })
  allowWeightIncrement: boolean;

  @ApiProperty({ format: "date-time" })
  createdAt: Date;

  @ApiProperty({ format: "date-time" })
  updatedAt: Date;
}

export class AdminExerciseResponseDto extends ExerciseResponseDto {
  @ApiProperty({ example: false })
  isRemoved: boolean;

  @ApiProperty({ nullable: true, format: "date-time" })
  removedAt: Date | null;
}
