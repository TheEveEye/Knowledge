// A session pins its teaching policy. Call sequence numbers belong to
// trial reviews and have no part in admission or reconnects.
export const tutor021 = "0.2.1";
export const tutor022 = "0.2.2";
export const tutor023 = "0.2.3";
export const tutor040 = "0.4.0";
export const tutor041 = "0.4.1";
export const tutor042 = "0.4.2";
export const tutor050 = "0.5.0";
export const tutor051 = "0.5.1";
export const tutor052 = "0.5.2";
export const tutor053 = "0.5.3";
export const tutor060 = "0.6.0";
export const tutor061 = "0.6.1";
export const tutor062 = "0.6.2";
export const liveTeacherVersions = [tutor062, tutor061, tutor060, tutor053, tutor052, tutor051, tutor050, tutor042, tutor041, tutor040, tutor023, tutor022, tutor021, "0.2.0"] as const;

export function usesInvestigation(version: unknown) {
  return version === tutor061 || version === tutor062;
}

export function advisesOnHandoff(version: unknown) {
  return version === tutor053 || version === tutor060 || usesInvestigation(version);
}

export function usesAdvisedTeaching(version: unknown) {
  return version === tutor052 || advisesOnHandoff(version);
}

export function usesCoursePlanning(version: unknown) {
  return version === tutor050 || version === tutor051 || usesAdvisedTeaching(version);
}

export function uses023Workspace(version: unknown) {
  return version === tutor023 || version === tutor040 || version === tutor041 || version === tutor042 || usesCoursePlanning(version);
}

export function uses022Teaching(version: unknown) {
  return version === tutor022 || uses023Workspace(version);
}

// Older apps decode voiceVersion as a closed enum even when opening
// another device's lesson. Keep that field readable on the wire. The
// persisted settings, catalog and provider policy use the exact version.
export function voiceProtocol(version: unknown) {
  return uses023Workspace(version) ? { voiceVersion: tutor022, teacherVersion: version } as const : {};
}

// These versions share planning, review delivery and sign-off semantics.
export function usesLiveTeacher(version: unknown) {
  return liveTeacherVersions.some(value => value === version);
}

export function tracesLesson(version?: string) {
  return version === "c21" || usesLiveTeacher(version);
}
