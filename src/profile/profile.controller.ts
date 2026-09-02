import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { FileInterceptor } from "@nestjs/platform-express";
import { diskStorage } from "multer";
import { extname } from "path";
import { JwtGuard } from "../auth/jwt.guard";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { ProfileResponseDto } from "./responses/profile.response";
import { ProfileService } from "./profile.service";

const avatarStorage = diskStorage({
  destination: "uploads/avatars",
  filename: (_req, file, callback) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    callback(null, `${unique}${extname(file.originalname).toLowerCase()}`);
  },
});

@ApiTags("Profile")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("profile")
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @ApiOperation({ summary: "Get current user profile" })
  @ApiOkResponse({ type: ProfileResponseDto })
  @Get()
  async get(@Req() req: any) {
    return this.profile.getProfile(req.user.id);
  }

  @ApiOperation({ summary: "Update current user profile" })
  @ApiOkResponse({ type: ProfileResponseDto })
  @Patch()
  async update(@Req() req: any, @Body() dto: UpdateProfileDto) {
    return this.profile.updateProfile(req.user.id, dto);
  }

  @ApiOperation({ summary: "Upload current user avatar" })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        avatar: {
          type: "string",
          format: "binary",
        },
      },
      required: ["avatar"],
    },
  })
  @ApiOkResponse({ type: ProfileResponseDto })
  @UseInterceptors(
    FileInterceptor("avatar", {
      storage: avatarStorage,
      limits: { fileSize: 2 * 1024 * 1024 },
      fileFilter: (_req, file, callback) => {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
          return callback(new AppException(ErrorCode.VALIDATION_ERROR, 400), false);
        }
        callback(null, true);
      },
    }),
  )
  @Post("avatar")
  async uploadAvatar(@Req() req: any, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new AppException(ErrorCode.VALIDATION_ERROR, 400);
    return this.profile.setAvatar(req.user.id, `/uploads/avatars/${file.filename}`);
  }

  @ApiOperation({ summary: "Remove current user avatar" })
  @ApiOkResponse({ type: ProfileResponseDto })
  @Delete("avatar")
  async removeAvatar(@Req() req: any) {
    return this.profile.removeAvatar(req.user.id);
  }
}
