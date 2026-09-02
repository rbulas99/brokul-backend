export enum BodyPart {
  CHEST = "CHEST",
  BACK = "BACK",
  SHOULDERS = "SHOULDERS",
  BICEPS = "BICEPS",
  TRICEPS = "TRICEPS",
  FOREARMS = "FOREARMS",
  ABS = "ABS",
  QUADRICEPS = "QUADRICEPS",
  HAMSTRINGS = "HAMSTRINGS",
  GLUTES = "GLUTES",
  CALVES = "CALVES",
  FULL_BODY = "FULL_BODY",
  OTHER = "OTHER",
}

export const BODY_PARTS = Object.values(BodyPart);

export function isBodyPart(value: string): value is BodyPart {
  return BODY_PARTS.includes(value as BodyPart);
}
