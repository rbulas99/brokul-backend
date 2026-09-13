import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { Response } from "express";
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { FileInterceptor } from "@nestjs/platform-express";
import { diskStorage } from "multer";
import { existsSync, mkdirSync } from "fs";
import { extname } from "path";
import { JwtGuard } from "../auth/jwt.guard";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import {
  paginationHeaders,
  setPaginationHeaders,
} from "../common/pagination/pagination";
import { ListProfileWeightsDto } from "./dto/list-profile-weights.dto";
import { ProfileWeightDto } from "./dto/profile-weight.dto";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { ProfileResponseDto } from "./responses/profile.response";
import { ProfileWeightResponseDto } from "./responses/profile-weight.response";
import { ProfileService } from "./profile.service";

type UploadedAvatarFile = {
  filename: string;
};

const avatarUploadDir = "uploads/avatars";
const allowedAvatarMimeTypes = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);
const allowedAvatarExtensions = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".heic",
  ".heif",
]);

if (!existsSync(avatarUploadDir)) {
  mkdirSync(avatarUploadDir, { recursive: true });
}

const avatarStorage = diskStorage({
  destination: avatarUploadDir,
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

  @ApiOperation({ summary: "List current user weight history" })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: ProfileWeightResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get("weights")
  async listWeights(
    @Req() req: any,
    @Query() query: ListProfileWeightsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.profile.listWeights(req.user.id, query);
    setPaginationHeaders(res, result.meta);
    return result.items;
  }

  @ApiOperation({ summary: "Add current user weight entry" })
  @ApiCreatedResponse({ type: ProfileWeightResponseDto })
  @Post("weights")
  async addWeight(@Req() req: any, @Body() dto: ProfileWeightDto) {
    return this.profile.addWeight(req.user.id, dto);
  }

  @ApiOperation({ summary: "Update current user weight entry" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: ProfileWeightResponseDto })
  @Patch("weights/:id")
  async updateWeight(
    @Req() req: any,
    @Param("id") id: string,
    @Body() dto: ProfileWeightDto,
  ) {
    return this.profile.updateWeight(req.user.id, id, dto);
  }

  @ApiOperation({ summary: "Delete current user weight entry" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiNoContentResponse({ description: "Weight entry deleted" })
  @HttpCode(204)
  @Delete("weights/:id")
  async removeWeight(@Req() req: any, @Param("id") id: string) {
    await this.profile.removeWeight(req.user.id, id);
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
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, callback) => {
        const extension = extname(file.originalname).toLowerCase();
        if (
          !allowedAvatarMimeTypes.has(file.mimetype) &&
          !allowedAvatarExtensions.has(extension)
        ) {
          return callback(new AppException(ErrorCode.VALIDATION_ERROR, 400), false);
        }
        callback(null, true);
      },
    }),
  )
  @Post("avatar")
  async uploadAvatar(@Req() req: any, @UploadedFile() file?: UploadedAvatarFile) {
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
