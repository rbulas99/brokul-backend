export function maskWorkoutName(name: string): string {
  const characters = Array.from(name);
  // A short private name must never be shown in full.
  if (characters.length <= 2) return "**";
  return characters.slice(0, 2).join("") + "*".repeat(characters.length - 2);
}
