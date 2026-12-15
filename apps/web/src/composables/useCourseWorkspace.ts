import { computed, ref, shallowRef, type Ref } from "vue";
import type {
  api, ActivitySummary, CourseId, CourseSummary, DiagnosticPhase, DiagnosticQuiz,
  KnowledgePoint, LearnerProfile, NextActivity, Plan, PlanStage,
} from "../services/api";
import { hasLearningEvidence, loadCourseWorkspace, serviceFailure, verificationUnavailable } from "../services/workspaceState";

type Client = Pick<typeof api,
  "courses" | "knowledgePoints" | "activities" | "profile" | "plan" | "diagnostic"
  | "submit" | "submitDiagnostic" | "submitAdaptiveProblem"
>;
export type LearningActions = Pick<ReturnType<typeof useCourseWorkspace>, "submitExercise" | "submitAssessment">;

/** A selection owns its requests. Replacing it also retires late responses from a previous visit. */
export function useCourseWorkspace(client: Client, studentId: Ref<string>, courseId: Ref<CourseId>) {
  const courses = shallowRef<CourseSummary[]>([]);
  const knowledge = shallowRef<KnowledgePoint[]>([]);
  const activities = shallowRef<ActivitySummary[]>([]);
  const profile = shallowRef<LearnerProfile | null>(null);
  const next = shallowRef<NextActivity | null>(null);
  const stages = shallowRef<PlanStage[]>([]);
  const diagnostic = shallowRef<DiagnosticQuiz | null>(null);
  const loading = ref(true);
  const retrying = ref(false);
  const writing = ref(false);
  const planLoading = ref(false);
  const diagnosticLoading = ref(false);
  const coursesError = ref("");
  const knowledgeError = ref("");
  const activitiesError = ref("");
  const profileError = ref("");
  const planError = ref("");
  const diagnosticError = ref("");
  const catalogError = computed(() => coursesError.value || knowledgeError.value || activitiesError.value);
  const connection = computed(() => {
    if (loading.value) return "connecting";
    if (knowledgeError.value && activitiesError.value && coursesError.value) return "offline";
    return catalogError.value || profileError.value || planError.value || diagnosticError.value ? "degraded" : "online";
  });

  let selection = new AbortController();
  let planning = new AbortController();
  let quizRequest = new AbortController();
  let needsPlan = false;

  function matches(value: LearnerProfile | Plan) {
    return value.student_id === studentId.value && value.course_id === courseId.value;
  }
  function dispose() {
    selection.abort();
    planning.abort();
    quizRequest.abort();
  }

  function clearQuiz() {
    quizRequest.abort();
    diagnosticLoading.value = false;
    diagnosticError.value = "";
    diagnostic.value = null;
  }

  function applyPlan(plan: Plan) {
    if (!matches(plan)) throw new Error("学习路径与当前账号或课程不匹配，请重试。");
    next.value = plan.next_activity;
    stages.value = plan.stages;
    needsPlan = false;
  }

  async function refreshPlan() {
    if (selection.signal.aborted || planLoading.value || !needsPlan || !hasLearningEvidence(profile.value)) return;
    planning = new AbortController();
    const { signal } = planning;
    planLoading.value = true;
    planError.value = "";
    try {
      const plan = await client.plan(studentId.value, courseId.value, signal);
      if (!signal.aborted) applyPlan(plan);
    } catch (error) {
      if (!signal.aborted) planError.value = serviceFailure(error);
    } finally {
      if (!signal.aborted) planLoading.value = false;
    }
  }

  // A diagnostic supplies a full plan. Practice already supplies the next task,
  // so only rebuild its stages when the learner visits the path page.
  function updateLearning(learner: LearnerProfile, recommendation?: Plan | NextActivity) {
    if (!matches(learner) || selection.signal.aborted) return false;
    if (recommendation && "stages" in recommendation && !matches(recommendation)) return false;
    const firstEvidence = !hasLearningEvidence(profile.value) && hasLearningEvidence(learner);
    if (firstEvidence && !(recommendation && "stages" in recommendation)) clearQuiz();
    planning.abort();
    planLoading.value = false;
    profileError.value = planError.value = "";
    profile.value = learner;
    stages.value = [];
    next.value = null;
    needsPlan = hasLearningEvidence(learner);
    if (recommendation && "stages" in recommendation) {
      applyPlan(recommendation);
    } else if (recommendation) {
      next.value = recommendation;
    }
    return true;
  }

  // Keep writes on the selection so a page change cannot discard a late result.
  async function record<T>(send: () => Promise<T>, apply: (value: T) => boolean) {
    if (writing.value || loading.value || selection.signal.aborted) {
      throw new Error("正在同步学习数据，请稍后再提交。");
    }
    const { signal } = selection;
    writing.value = true;
    try {
      const result = await send();
      if (signal.aborted || !apply(result)) throw new Error("学习结果与当前账号或课程不匹配，请重新加载。");
      return result;
    } finally {
      if (!signal.aborted) writing.value = false;
    }
  }

  function submitExercise(exerciseId: string, payload: Parameters<Client["submit"]>[3]) {
    const student = studentId.value, course = courseId.value;
    return record(
      () => client.submit(student, course, exerciseId, payload),
      result => verificationUnavailable(result) || updateLearning({
        student_id: student, course_id: course, mastery: result.mastery_updated,
      }, result.next_activity),
    );
  }

  function submitAssessment(phase: DiagnosticPhase, answers: Parameters<Client["submitDiagnostic"]>[3]) {
    return record(
      () => client.submitDiagnostic(studentId.value, courseId.value, phase, answers),
      result => result.phase === phase && updateLearning(result.profile, result.plan),
    );
  }

  function submitAdaptive(problemId: string, source: string) {
    return record(
      () => client.submitAdaptiveProblem(studentId.value, problemId, source),
      result => verificationUnavailable(result) || updateLearning(result.profile),
    );
  }

  async function load(id: CourseId) {
    dispose();
    selection = new AbortController();
    const { signal } = selection;
    courseId.value = id;
    loading.value = true;
    retrying.value = false;
    writing.value = false;
    planLoading.value = diagnosticLoading.value = needsPlan = false;
    knowledge.value = [];
    activities.value = [];
    profile.value = next.value = diagnostic.value = null;
    stages.value = [];
    coursesError.value = knowledgeError.value = activitiesError.value = "";
    profileError.value = planError.value = diagnosticError.value = "";
    return syncCourse(signal);
  }

  // Retrying a failed index or profile must not dispose the student's draft.
  async function retry() {
    const { signal } = selection;
    if (loading.value || retrying.value || writing.value || signal.aborted) return;
    retrying.value = true;
    await syncCourse(signal);
  }

  async function syncCourse(signal: AbortSignal) {
    try {
      const data = await loadCourseWorkspace(client, studentId.value, courseId.value, signal, retrying.value ? {
        courses: coursesError.value ? undefined : courses.value,
        knowledge: knowledgeError.value ? undefined : knowledge.value,
        activities: activitiesError.value ? undefined : activities.value,
        profile: profileError.value ? undefined : profile.value,
      } : {});
      if (signal.aborted) return false;
      if (data.courses.length) courses.value = data.courses;
      knowledge.value = data.knowledge;
      activities.value = data.activities;
      if (loading.value || profileError.value) {
        profileError.value = data.profileError;
        if (data.profile) updateLearning(data.profile);
      }
      coursesError.value = data.coursesError;
      knowledgeError.value = data.knowledgeError;
      activitiesError.value = data.activitiesError;
      return true;
    } finally {
      if (!signal.aborted) retrying.value = loading.value = false;
    }
  }

  async function loadQuiz(phase: DiagnosticPhase = hasLearningEvidence(profile.value) ? "reassessment" : "initial") {
    if (loading.value || diagnosticLoading.value || selection.signal.aborted) return false;
    quizRequest = new AbortController();
    const { signal } = quizRequest;
    diagnosticLoading.value = true;
    diagnosticError.value = "";
    try {
      const quiz = await client.diagnostic(courseId.value, phase, signal);
      if (signal.aborted) return false;
      diagnostic.value = quiz;
      return true;
    } catch (error) {
      if (!signal.aborted) diagnosticError.value = serviceFailure(error);
      return false;
    } finally {
      if (!signal.aborted) diagnosticLoading.value = false;
    }
  }

  return {
    courses, knowledge, activities, profile, next, stages, diagnostic,
    loading, writing, planLoading, diagnosticLoading, connection, catalogError,
    knowledgeError, activitiesError, profileError, planError, diagnosticError,
    load, loadQuiz, clearQuiz, refreshPlan, updateLearning, retrying, retry, dispose,
    submitExercise, submitAssessment, submitAdaptive,
  };
}
