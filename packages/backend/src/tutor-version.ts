// A session pins its teaching policy. Call sequence numbers belong to
// trial reviews and have no part in admission or reconnects.
export const tutor021 = "0.2.1";
export const tutor022 = "0.2.2";
export const liveTeacherVersions = [tutor022, tutor021, "0.2.0"] as const;

export function uses022Teaching(version: unknown) {
  return version === tutor022;
}

// These versions share planning, review delivery and sign-off semantics.
export function usesLiveTeacher(version: unknown) {
  return liveTeacherVersions.some(value => value === version);
}

export function tracesLesson(version?: string) {
  return version === "c21" || usesLiveTeacher(version);
}
