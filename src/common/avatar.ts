export function avatarPath(url: string | null | undefined): string {
  return url?.trim() || "/assets/default-avatar.png";
}
