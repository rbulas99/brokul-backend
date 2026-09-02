import { Module } from "@nestjs/common";
import { LanguageService } from "./i18n/language.service";

@Module({
  providers: [LanguageService],
  exports: [LanguageService],
})
export class CommonModule {}
