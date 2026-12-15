import { afterEach, describe, expect, it, vi } from "vitest";

import { api, ApiError, fetchApiHealth } from "./api";

describe("requests scoped to a workspace", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("cancels a pending question without turning cancellation into a timeout", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", (_input: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }));
    const pending = api.ask("test-learner", "c", "如何理解指针？", "C-PTR-01", controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("ignores a late access challenge from the previous course", async () => {
    const controller = new AbortController();
    const dispatch = vi.fn();
    vi.stubGlobal("dispatchEvent", dispatch);
    vi.stubGlobal("fetch", async () => Response.json({ detail: "access code required" }, { status: 403 }));
    const pending = api.plan("test-learner", "c", controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("explains how to create a missing learner profile", async () => {
    vi.stubGlobal("fetch", async () => Response.json({
      detail: "learner profile not found; complete assessment first",
    }, { status: 404 }));
    await expect(api.profile("test-learner", "c")).rejects.toMatchObject({
      status: 404, message: expect.stringContaining("能力摸底"),
    });
  });

  it.each([
    { course_id: "python", phase: "initial", items: [{}] },
    { course_id: "c", phase: "reassessment", items: [{}] },
    { course_id: "c", phase: "initial", items: [] },
  ])("rejects a wrong course, phase, or empty quiz", async quiz => {
    vi.stubGlobal("fetch", async () => Response.json(quiz));
    await expect(api.diagnostic("c", "initial")).rejects.toThrow("题目不完整");
  });

  it.each([
    { citations: [], trace: [] },
    { citations: [{ source_id: "s1", chunk_id: " " }], trace: [] },
    { citations: [{ source_id: "s1", chunk_id: "c1" }], trace: [{ component: "quality_supervisor", status: "blocked" }] },
  ])("withholds an unsupported or blocked course answer", async response => {
    vi.stubGlobal("fetch", async () => Response.json({ ...response, status: "answered", answer: "未核实内容" }));
    const result = await api.ask("test-learner", "c", "如何理解指针？");
    expect(result.status).toBe("insufficient_evidence");
    expect(result.answer).not.toContain("未核实内容");
    expect(result.citations).toEqual([]);
  });
});

describe("student-facing exercise feedback", () => {
  it("reads a result from an older API without showing its exercise key", async () => {
    const exercise = "C-BASE-01-Q1";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      feedback: exercise + " 已通过确定性判定。请回顾关键边界，并继续下一项活动。",
      verification: null, mastery_updated: []
    })));
    try {
      const result = await api.submit("test-learner", "c", exercise, { response: "A" });
      expect(result.feedback).toBe("回答正确。");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("explains a missing course item without exposing its stored path", async () => {
    const fetcher = async () => Response.json({detail: "course record not found: c/C-BASE-01"}, {status: 404});
    await expect(fetchApiHealth(fetcher)).rejects.toMatchObject({
      status: 404, message: "这项学习内容暂时无法打开，请刷新课程目录后重试。"
    });
  });
});

describe("fetchApiHealth", () => {
  it("returns the parsed health response", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(
        JSON.stringify({ status: "ok", service: "词元研究所", version: "0.1.0" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const fetcher = fetchMock as unknown as typeof fetch;

    await expect(fetchApiHealth(fetcher)).resolves.toEqual({
      status: "ok",
      service: "词元研究所",
      version: "0.1.0"
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/health");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: { Accept: "application/json" }
    });
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps a stable ApiError for a non-JSON server failure", async () => {
    const fetcher = vi.fn(async () => new Response("service unavailable", { status: 503 })) as unknown as typeof fetch;

    const promise = fetchApiHealth(fetcher);

    await expect(promise).rejects.toBeInstanceOf(ApiError);
    await expect(promise).rejects.toMatchObject({ status: 503, message: "请求失败（503）" });
  });

  it("aborts a stalled request and maps it to a friendly timeout error", async () => {
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true }
        );
      })) as unknown as typeof fetch;

    const promise = fetchApiHealth(fetcher, 5);

    await expect(promise).rejects.toBeInstanceOf(ApiError);
    await expect(promise).rejects.toMatchObject({
      status: 408,
      message: "请求超时，请检查服务状态后重试"
    });
  });
});
