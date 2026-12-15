import {
  ApiError, hasAnswerSources, type api, type CourseId, type CourseSummary, type KnowledgePoint,
  type ActivitySummary, type LearnerProfile,
  type QaResponse,
} from "./api";

export function measuredMastery(profile: LearnerProfile | null) {
  return (profile?.mastery ?? []).filter((item) => (
    item.evidence_count > 0 && Number.isFinite(item.score) && item.score >= 0 && item.score <= 1
  ));
}

export function hasLearningEvidence(profile: LearnerProfile | null): boolean {
  return measuredMastery(profile).length > 0;
}

export function serviceFailure(error: unknown): string {
  if (error instanceof ApiError && error.status >= 500) {
    return "服务暂时不可用，请稍后重试；未载入的数据不会计为学习结果。";
  }
  if (error instanceof TypeError) return "无法连接课程服务，请检查网络后重试。";
  return error instanceof Error ? error.message : "操作失败，请稍后重试。";
}

export function isReviewedAnswer(result: QaResponse): boolean {
  return result.status === "answered" && hasAnswerSources(result)
    && result.trace.some(step => step.component === "quality_supervisor" && step.status === "completed")
    && result.trace.every(step => step.status === "completed" || (
      step.component === "retrieval" && step.status === "blocked"
      && result.citations.some(item => item.source_type === "online")
    ));
}

export function qaFeedbackLabel(result: QaResponse): string {
  const degraded = result.trace.some((step) => step.status === "degraded");
  if (result.trace.some(step => step.component === "quality_supervisor" && step.status === "blocked")) {
    return "未通过质量检查";
  }
  if (result.status !== "answered") return degraded ? "服务暂不可用" : "依据不足";
  if (degraded) return "已降级 · 请核对课程依据";
  if (!isReviewedAnswer(result)) return "未确认审核结果";
  return result.citations.some(item => item.source_type === "online") ? "已审核 · 含在线补充资料" : "已通过质量检查";
}

export function verificationUnavailable(result: { verification: { diagnostics: string[] } | null }): boolean {
  return result.verification?.diagnostics.some((detail) => detail.includes("验证服务暂不可用")) ?? false;
}

type WorkspaceApi = Pick<typeof api, "courses" | "knowledgePoints" | "activities" | "profile">;

export interface CourseWorkspace {
  courses: CourseSummary[];
  knowledge: KnowledgePoint[];
  activities: ActivitySummary[];
  profile: LearnerProfile | null;
  coursesError: string;
  knowledgeError: string;
  activitiesError: string;
  profileError: string;
}

function failure(result: PromiseSettledResult<unknown>): string {
  return result.status === "rejected" ? serviceFailure(result.reason) : "";
}

/** Only the course indexes and learner context belong on the initial critical path. */
export async function loadCourseWorkspace(
  client: WorkspaceApi, studentId: string, courseId: CourseId, signal?: AbortSignal,
  cached: Partial<Pick<CourseWorkspace, "courses" | "knowledge" | "activities" | "profile">> = {},
): Promise<CourseWorkspace> {
  const [courses, knowledge, activities, profile] = await Promise.allSettled([
    cached.courses ?? client.courses(signal),
    cached.knowledge ? { course_id: courseId, items: cached.knowledge } : client.knowledgePoints(courseId, signal),
    cached.activities ?? client.activities(courseId, {}, signal),
    cached.profile === undefined ? client.profile(studentId, courseId, signal) : cached.profile,
  ]);
  const missing = profile.status === "rejected" && profile.reason instanceof ApiError && profile.reason.status === 404;
  const learner = profile.status === "fulfilled" ? profile.value : null;
  const mismatch = learner && (learner.student_id !== studentId || learner.course_id !== courseId);
  const wrongPoints = knowledge.status === "fulfilled" && knowledge.value.course_id !== courseId;
  const wrongActivities = activities.status === "fulfilled" && activities.value.some(item => item.course !== courseId);
  return {
    courses: courses.status === "fulfilled" ? courses.value : [],
    knowledge: knowledge.status === "fulfilled" && !wrongPoints ? knowledge.value.items : [],
    activities: activities.status === "fulfilled" && !wrongActivities ? activities.value : [],
    profile: mismatch ? null : learner,
    coursesError: failure(courses),
    knowledgeError: wrongPoints ? "知识点与当前课程不匹配，请重新加载。" : failure(knowledge),
    activitiesError: wrongActivities ? "练习与当前课程不匹配，请重新加载。" : failure(activities),
    profileError: mismatch ? "学情与当前账号或课程不匹配，请重新加载。" : missing ? "" : failure(profile),
  };
}

/** Tokens bind async responses to the latest course/account selection. */
export function createRequestScope() {
  let revision = 0;
  return {
    begin: () => ++revision,
    capture: () => revision,
    isCurrent: (token: number) => token === revision,
    invalidate: () => { revision += 1; },
  };
}

/** Storage is user editable and may belong to an older UI version. */
export function readProjectDraft(raw: string | null, defaultGoal: string) {
  const empty = { summary: "", repository: "", tests: "", goal: defaultGoal };
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return empty;
    const draft = value as Record<string, unknown>;
    return Object.fromEntries(Object.entries(empty).map(([key, fallback]) => [
      key, typeof draft[key] === "string" ? draft[key] : fallback,
    ])) as typeof empty;
  } catch { return empty; }
}

export function readSavedIds(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string"))] : [];
  } catch { return []; }
}
