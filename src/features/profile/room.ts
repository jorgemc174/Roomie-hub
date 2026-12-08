export const roomMaxLength = 40;
/** Room labels are short, single-line and free of control characters; null means invalid. */
export function normalizeRoom(value: FormDataEntryValue | null) {
  const room = String(value ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (room.length > roomMaxLength || /[\u0000-\u001f\u007f]/u.test(room)) return null;
  return room;
}
