// A session pins its teaching policy. Call sequence numbers belong to
// trial reviews and have no part in admission or reconnects.
export const tutor021 = "0.2.1";
export const tutor022 = "0.2.2";
export const tutor023 = "0.2.3";
export const liveTeacherVersions = [tutor023, tutor022, tutor021, "0.2.0"] as const;

// 0.2.3 revises the teaching instructions while keeping 0.2.2's
// lesson planning, evidence, display and sign-off protocol.
export function uses022Teaching(version: unknown) {
  return version === tutor022 || version === tutor023;
}

// Older apps decode voiceVersion as a closed enum even when opening
// another device's lesson. Keep that field readable on the wire. The
// persisted settings, catalog and provider policy use the exact version.
export function voiceProtocol(version: unknown) {
  return version === tutor023 ? { voiceVersion: tutor022, teacherVersion: tutor023 } as const : {};
}

// These versions share planning, review delivery and sign-off semantics.
export function usesLiveTeacher(version: unknown) {
  return liveTeacherVersions.some(value => value === version);
}

export function tracesLesson(version?: string) {
  return version === "c21" || usesLiveTeacher(version);
}
