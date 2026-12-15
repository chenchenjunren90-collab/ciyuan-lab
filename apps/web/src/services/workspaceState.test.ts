import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useCourseWorkspace } from "../composables/useCourseWorkspace";
import { ApiError, type CourseId, type CourseSummary, type Plan, type KnowledgePoint, type LearnerProfile, type QaResponse } from "./api";
import { createRequestScope, hasLearningEvidence, measuredMastery, qaFeedbackLabel, readProjectDraft, readSavedIds, verificationUnavailable } from "./workspaceState";

describe("persisted project workspaces", () => {
  it("restores each project's complete draft without sharing goals", () => {
    const a = JSON.stringify({ summary: "项目 A", repository: "https://example.com/a", tests: "3 passed", goal: "异常处理" });
    const b = JSON.stringify({ summary: "项目 B" });
    expect(readProjectDraft(a, "默认目标")).toEqual({ summary: "项目 A", repository: "https://example.com/a", tests: "3 passed", goal: "异常处理" });
    expect(readProjectDraft(b, "默认目标")).toEqual({ summary: "项目 B", repository: "", tests: "", goal: "默认目标" });
    expect(readProjectDraft(a, "默认目标").goal).toBe("异常处理");
  });
  it.each([null, "{broken", "null", "[]", '"old version"'])("recovers invalid draft storage: %s", (raw) => {
    expect(readProjectDraft(raw, "默认目标")).toEqual({ summary: "", repository: "", tests: "", goal: "默认目标" });
  });
  it("rejects malformed field types without discarding valid text", () => {
    expect(readProjectDraft('{"summary":42,"repository":{},"tests":"1 passed","goal":null}', "默认目标"))
      .toEqual({ summary: "", repository: "", tests: "1 passed", goal: "默认目标" });
    expect(readSavedIds('["A",null,42,"B","A"]')).toEqual(["A", "B"]);
    expect(readSavedIds('{"A":true}')).toEqual([]);
    expect(readSavedIds("broken")).toEqual([]);
  });
});

const profile: LearnerProfile = {
  student_id: "test-student", course_id: "python",
  mastery: [{ knowledge_point_id: "PY-LIST-03", score: .7, evidence_count: 1, updated_at: null }],
};
function client() {
  return {
    courses: vi.fn().mockResolvedValue([{ id: "python", title: "Python" }] as CourseSummary[]),
    knowledgePoints: vi.fn().mockImplementation(async course_id => ({
      course_id, items: [{ id: course_id === "c" ? "C-PTR-01" : "PY-LIST-03" }] as KnowledgePoint[],
    })),
    activities: vi.fn().mockResolvedValue([]),
    profile: vi.fn().mockResolvedValue(profile),
    submit: vi.fn(),
    submitDiagnostic: vi.fn(),
    submitAdaptiveProblem: vi.fn(),
    plan: vi.fn().mockResolvedValue({
      student_id: "test-student", course_id: "python",
      stages: [{ stage: "阶段一", objective: "巩固列表", knowledge_point_ids: ["PY-LIST-03"], reason: "依据测评" }],
      next_activity: { activity_id: "PY-LIST-03", activity_type: "concept", reason: "依据测评" },
    }),
    diagnostic: vi.fn().mockImplementation(async (course_id, phase) => ({
      course_id, phase, items: [{ exercise_id: "q1" }],
    })),
  };
}

describe("course workspace and evidence boundaries", () => {
  const create = (api: ReturnType<typeof client>) =>
    useCourseWorkspace(api, ref("test-student"), ref<CourseId>("python"));

  it("keeps the catalog and on-demand quiz available during database failure", async () => {
    const api = client();
    api.profile.mockRejectedValue(new ApiError(503, "database down"));
    const state = create(api);
    await state.load("python");
    expect(state.knowledge.value).toHaveLength(1);
    expect(state.catalogError.value).toBe("");
    expect(state.profileError.value).toContain("暂时不可用");
    expect(state.profile.value).toBeNull();
    await state.refreshPlan();
    expect(api.plan).not.toHaveBeenCalled();
    expect(api.diagnostic).not.toHaveBeenCalled();
    await state.loadQuiz();
    expect(state.diagnostic.value?.phase).toBe("initial");
  });
  it("treats a missing profile as unassessed, not a service failure", async () => {
    const api = client();
    api.profile.mockRejectedValue(new ApiError(404, "not found"));
    const state = create(api);
    await state.load("c");
    expect(state.profileError.value).toBe("");
    await state.loadQuiz();
    expect(state.diagnostic.value).toMatchObject({ course_id: "c", phase: "initial" });
  });
  it("does not treat an empty legacy self-report as objective evidence", async () => {
    const api = client();
    api.profile.mockResolvedValue({ ...profile, mastery: [] });
    const state = create(api);
    await state.load("python");
    await state.refreshPlan();
    await state.loadQuiz();
    expect(api.plan).not.toHaveBeenCalled();
    expect(state.diagnostic.value?.phase).toBe("initial");
  });
  it("defers both optional requests and reuses the current plan", async () => {
    const api = client();
    const state = create(api);
    await state.load("python");
    expect(state.loading.value).toBe(false);
    expect(api.diagnostic).not.toHaveBeenCalled();
    expect(api.plan).not.toHaveBeenCalled();
    await Promise.all([state.refreshPlan(), state.refreshPlan(), state.loadQuiz()]);
    await state.refreshPlan();
    expect(state.diagnostic.value?.phase).toBe("reassessment");
    expect(state.next.value?.activity_id).toBe("PY-LIST-03");
    expect(state.stages.value).toHaveLength(1);
    expect(api.plan).toHaveBeenCalledOnce();
    expect(api.plan).toHaveBeenCalledWith("test-student", "python", expect.any(AbortSignal));
  });
  it("isolates a broken knowledge index from practice and learner progress", async () => {
    const api = client();
    api.knowledgePoints.mockRejectedValue(new ApiError(503, "unavailable"));
    const state = create(api);
    await state.load("python");
    expect(state.knowledgeError.value).not.toBe("");
    expect(state.activitiesError.value).toBe("");
    expect(state.connection.value).toBe("degraded");
    expect(state.knowledge.value).toEqual([]);
    expect(state.profile.value).toEqual(profile);
  });
  it("only retries failed sections and preserves practice and planning state", async () => {
    const api = client();
    api.knowledgePoints.mockRejectedValueOnce(new ApiError(503, "unavailable"));
    const state = create(api);
    await state.load("python");
    await state.refreshPlan();
    await state.loadQuiz();
    const quiz = state.diagnostic.value, plan = state.stages.value;
    await Promise.all([state.retry(), state.retry()]);
    expect(state.connection.value).toBe("online");
    expect(state.diagnostic.value).toBe(quiz);
    expect(state.stages.value).toBe(plan);
    expect(api.knowledgePoints).toHaveBeenCalledTimes(2);
    expect(api.profile).toHaveBeenCalledOnce();
    expect(api.courses).toHaveBeenCalledOnce();
    expect(api.activities).toHaveBeenCalledOnce();
    expect(api.plan).toHaveBeenCalledOnce();
  });
  it("prevents a late retry from changing a new account", async () => {
    const api = client();
    api.profile.mockRejectedValueOnce(new ApiError(503, "unavailable"));
    const studentId = ref("test-student");
    const state = useCourseWorkspace(api, studentId, ref<CourseId>("python"));
    await state.load("python");
    let resolve!: (value: LearnerProfile) => void;
    api.profile.mockReturnValueOnce(new Promise<LearnerProfile>(done => { resolve = done; }));
    const pending = state.retry();
    studentId.value = "new-account";
    api.profile.mockRejectedValueOnce(new ApiError(404, "not found"));
    await state.load("python");
    resolve(profile);
    await pending;
    expect(state.retrying.value).toBe(false);
    expect(state.profile.value).toBeNull();
    expect(state.profileError.value).toBe("");
  });
  it("does not display an index or a plan from another course", async () => {
    const api = client();
    api.knowledgePoints.mockResolvedValueOnce({ course_id: "c", items: [{ id: "C-PTR-01" }] });
    api.activities.mockResolvedValueOnce([{ course: "c", id: "C-PTR-01-Q1" }]);
    api.plan.mockResolvedValueOnce({ student_id: "test-student", course_id: "c", stages: [] });
    const state = create(api);
    await state.load("python");
    await state.refreshPlan();
    expect(state.knowledge.value).toEqual([]);
    expect(state.activities.value).toEqual([]);
    expect(state.catalogError.value).toContain("不匹配");
    expect(state.planError.value).toContain("不匹配");
    expect(state.next.value).toBeNull();
  });
  it("retries planning independently and keeps the profile and last quiz on error", async () => {
    const api = client();
    api.plan.mockRejectedValueOnce(new ApiError(503, "unavailable"));
    const state = create(api);
    await state.load("python");
    await state.refreshPlan();
    expect(state.profile.value).toEqual(profile);
    expect(state.next.value).toBeNull();
    expect(state.planError.value).not.toBe("");
    expect(state.catalogError.value).toBe("");
    await state.refreshPlan();
    expect(state.planError.value).toBe("");
    await state.loadQuiz();
    const previous = state.diagnostic.value;
    api.diagnostic.mockRejectedValueOnce(new ApiError(503, "unavailable"));
    expect(await state.loadQuiz()).toBe(false);
    expect(state.diagnosticError.value).not.toBe("");
    expect(state.diagnostic.value).toBe(previous);
    expect(api.profile).toHaveBeenCalledOnce();
  });
  it("rejects an old response after switching away and returning to the same course", async () => {
    const api = client();
    let resolve!: (learner: LearnerProfile) => void;
    api.profile.mockReturnValueOnce(new Promise<LearnerProfile>(done => { resolve = done; }));
    const state = create(api);
    const pending = state.load("python");
    await state.load("c");
    expect(state.profile.value).toBeNull();
    expect(state.profileError.value).toContain("不匹配");
    await state.load("python");
    expect(api.profile.mock.calls[0]?.[2].aborted).toBe(true);
    resolve({ ...profile, mastery: [] });
    expect(await pending).toBe(false);
    expect(state.profile.value).toEqual(profile);
  });
  it("retires slow plans on submission and never reapplies stale stages", async () => {
    const api = client();
    const state = create(api);
    const plan: Plan = await api.plan();
    api.plan.mockClear();
    await state.load("python");
    let resolve!: (value: Plan) => void;
    api.plan.mockReturnValueOnce(new Promise<Plan>(done => { resolve = done; }));
    const request = state.refreshPlan();
    const next = { ...plan.next_activity, activity_id: "PY-FUNC-01" };
    expect(state.planLoading.value).toBe(true);
    state.updateLearning(profile, next);
    resolve(plan);
    await request;
    expect(state.next.value).toEqual(next);
    expect(state.stages.value).toEqual([]);
    expect(state.planLoading.value).toBe(false);
    await state.refreshPlan();
    expect(state.stages.value).toEqual(plan.stages);
    state.updateLearning(profile);
    expect(state.next.value).toBeNull();
    expect(state.stages.value).toEqual([]);
    state.updateLearning(profile, plan);
    await state.refreshPlan();
    expect(api.plan).toHaveBeenCalledTimes(2);
    expect(state.updateLearning({ ...profile, student_id: "someone-else" })).toBe(false);
    expect(state.next.value).toEqual(plan.next_activity);
  });
  it("commits classroom writes through the workspace and prevents overlapping writes", async () => {
    const api = client();
    const state = create(api);
    await state.load("python");
    const next = { activity_id: "PY-FUNC-01", activity_type: "concept", reason: "巩固" };
    api.submit.mockResolvedValue({ verification: null, mastery_updated: profile.mastery, next_activity: next });
    const pending = state.submitExercise("q1", { response: "A" });
    expect(state.writing.value).toBe(true);
    await expect(state.submitExercise("q2", { response: "B" })).rejects.toThrow("稍后再提交");
    await pending;
    expect(api.submit).toHaveBeenCalledOnce();
    expect(state.next.value).toEqual(next);
    expect(state.writing.value).toBe(false);
  });
  it("keeps the current plan when verification is unavailable, then invalidates it on new evidence", async () => {
    const api = client();
    const state = create(api);
    await state.load("python");
    await state.refreshPlan();
    const previous = state.stages.value;
    const unavailable = { verification: { diagnostics: ["验证服务暂不可用"] } };
    api.submit.mockResolvedValue(unavailable);
    api.submitAdaptiveProblem.mockResolvedValueOnce(unavailable);
    await state.submitExercise("q1", { source_code: "print(1)", language: "python" });
    await state.submitAdaptive("p1", "print(1)");
    expect(state.stages.value).toBe(previous);
    api.submitAdaptiveProblem.mockResolvedValueOnce({ verification: { diagnostics: [] }, profile });
    await state.submitAdaptive("p1", "print(2)");
    expect(state.next.value).toBeNull();
    expect(state.stages.value).toEqual([]);
  });
  it("applies the returned diagnostic plan atomically only for the current account", async () => {
    const api = client();
    api.profile.mockRejectedValue(new ApiError(404, "missing"));
    const state = create(api);
    await state.load("python");
    const plan: Plan = await api.plan();
    api.plan.mockClear();
    const answers = [{ exercise_id: "q1", response: "A" }];
    api.submitDiagnostic.mockResolvedValueOnce({
      phase: "initial", profile, plan: { ...plan, student_id: "other-student" },
    });
    await expect(state.submitAssessment("initial", answers)).rejects.toThrow("不匹配");
    expect(state.profile.value).toBeNull();
    expect(state.writing.value).toBe(false);
    api.submitDiagnostic.mockResolvedValueOnce({ phase: "initial", profile, plan });
    await state.submitAssessment("initial", answers);
    await state.refreshPlan();
    expect(api.plan).not.toHaveBeenCalled();
    expect(state.stages.value).toEqual(plan.stages);
    expect(state.profile.value).toEqual(profile);
  });
  it("discards a pending initial quiz when practice first supplies objective evidence", async () => {
    const api = client();
    api.profile.mockResolvedValue({ ...profile, mastery: [] });
    const state = create(api);
    await state.load("python");
    const pending = state.loadQuiz();
    state.updateLearning(profile);
    expect(await pending).toBe(false);
    expect(state.diagnostic.value).toBeNull();
    expect(state.diagnosticLoading.value).toBe(false);
    expect(await state.loadQuiz()).toBe(true);
    expect(state.diagnostic.value?.phase).toBe("reassessment");
  });
  it("excludes priors, non-finite scores and invalid ranges from measured mastery", () => {
    const entries = [
      ...profile.mastery,
      { ...profile.mastery[0]!, score: .9, evidence_count: 0 },
      { ...profile.mastery[0]!, score: Number.NaN },
      { ...profile.mastery[0]!, score: 2 },
    ];
    expect(measuredMastery({ ...profile, mastery: entries })).toEqual(profile.mastery);
    expect(hasLearningEvidence({ ...profile, mastery: entries.slice(1) })).toBe(false);
    expect(hasLearningEvidence(null)).toBe(false);
  });
  it("invalidates pending requests even when a learner returns to the same course", () => {
    const scope = createRequestScope();
    const firstPython = scope.begin();
    scope.begin();
    const secondPython = scope.begin();
    expect(scope.isCurrent(firstPython)).toBe(false);
    expect(scope.isCurrent(secondPython)).toBe(true);
    expect(scope.capture()).toBe(secondPython);
    scope.invalidate();
    expect(scope.isCurrent(secondPython)).toBe(false);
  });
});

describe("backend feedback presentation", () => {
  const qa: QaResponse = { status: "answered", answer: "证据摘录", citations: [], trace: [] };
  it("requires source identifiers and a completed review to show approval", () => {
    const reviewed: QaResponse = {
      ...qa, citations: [{ source_id: "s1", chunk_id: "c1", score: .8 }],
      trace: [{ component: "quality_supervisor", status: "completed", detail: "" }],
    };
    expect(qaFeedbackLabel(reviewed)).toBe("已通过质量检查");
    expect(qaFeedbackLabel({ ...reviewed, citations: [] })).not.toBe("已通过质量检查");
    expect(qaFeedbackLabel({ ...reviewed, trace: [] })).not.toBe("已通过质量检查");
    expect(qaFeedbackLabel({ ...reviewed, trace: [{ component: "quality_supervisor", status: "blocked", detail: "" }] }))
      .toBe("未通过质量检查");
  });
  it("does not claim semantic approval for an evidence-only fallback", () => {
    expect(qaFeedbackLabel({ ...qa, trace: [{ component: "course_tutor", status: "degraded", detail: "证据摘录" }] })).toContain("已降级");
  });
  it("distinguishes a reviewed online supplement from a rejected answer", () => {
    expect(qaFeedbackLabel({
      ...qa, citations: [{ source_type: "online", source_id: "s1", chunk_id: "c1", score: .7 }],
      trace: [
        { component: "retrieval", status: "blocked", detail: "课程库未命中" },
        { component: "quality_supervisor", status: "completed", detail: "补充依据已复核" },
      ],
    })).toBe("已审核 · 含在线补充资料");
  });
  it("distinguishes a retrieval outage from insufficient knowledge", () => {
    expect(qaFeedbackLabel({ ...qa, status: "insufficient_evidence", trace: [{ component: "retrieval", status: "degraded", detail: "连接失败" }] })).toBe("服务暂不可用");
    expect(qaFeedbackLabel({ ...qa, status: "insufficient_evidence" })).toBe("依据不足");
  });
  it("distinguishes unavailable verification from a student's code failure", () => {
    expect(verificationUnavailable({ verification: { diagnostics: ["验证服务暂不可用：隔离运行环境未就绪"] } })).toBe(true);
    expect(verificationUnavailable({ verification: { diagnostics: ["隐藏测试未通过"] } })).toBe(false);
    expect(verificationUnavailable({ verification: null })).toBe(false);
  });
});
