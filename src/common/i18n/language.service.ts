import en from "./languages/en";
import pl from "./languages/pl";
import { Injectable } from "@nestjs/common";

const MAP: Record<string, Record<string, string>> = {
  en,
  pl,
};

@Injectable()
export class LanguageService {
  detect(langHeader?: string) {
    if (!langHeader) return "en";
    const tag = langHeader.split(",")[0].trim().toLowerCase();
    if (tag.startsWith("pl")) return "pl";
    if (tag.startsWith("en")) return "en";
    return "en";
  }

  t(code: string, lang = "en") {
    return MAP[lang]?.[code] || MAP["en"]?.[code] || code;
  }
}
