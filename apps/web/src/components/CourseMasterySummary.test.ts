import { describe, expect, it } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import CourseMasterySummary from "./CourseMasterySummary.vue";

function render(scores: Record<string, number>, unavailable = false) {
  const masteryById = Object.fromEntries(Object.entries(scores).map(([id, score]) => [
    id, { knowledge_point_id: id, score, evidence_count: 1, updated_at: null },
  ]));
  return renderToString(createSSRApp(CourseMasterySummary, {
    knowledge: [{ id: "A" }, { id: "B" }, { id: "C" }], masteryById, unavailable,
  }));
}

describe("course mastery summary", () => {
  it("uses all course points for coverage and only assessed course points for the average", async () => {
    const html = await render({ A: .5, B: 1, old: .1 });
    expect(html).toContain("2 / 3");
    expect(html).toContain("75%");
    expect(html).toContain('value="2" max="3"');
    expect(html).toContain('value="75" max="100"');
  });
  it("distinguishes a measured zero from no evidence", async () => {
    expect(await render({ A: 0 })).toContain("0%");
    const pending = await render({});
    expect(pending).toContain("0 / 3");
    expect(pending).toContain("待测");
    expect(pending.match(/<progress\b/g)).toHaveLength(1);
  });
  it("does not announce percentages when data is unavailable", async () => {
    const html = await render({}, true);
    expect(html).toContain("暂时无法载入");
    expect(html).not.toContain("<progress");
  });
});
