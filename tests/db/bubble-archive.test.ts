import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { errorOf, makeGraduate, makeStaff } from "./graduate-helpers";
import { call } from "./staff-fixtures";

/** 버블 아카이브 저장소: 권한, 멱등, 한도, 설정, 파일 정책, AI 횟수. 모두 가상 데이터. */

let t: TestDb;
let me: string;
let other: string;
let counselor: string;

const record = (over: Record<string, unknown> = {}) => ({
  kind: "contest",
  title: "가상 공모전 장려상",
  year: 2025,
  happened_on: "2025-05-20",
  tags: ["수상", "팀장"],
  memo: "발표를 맡았어요",
  ...over,
});
const save = (who: string, id: string, data: unknown = record()) =>
  call(t, who, "save_bubble_record($1, $2::jsonb)", [id, JSON.stringify(data)]);
type Row = { id: string; data: Record<string, unknown> };
const list = async (who: string, after: string | null = null) =>
  (await call(t, who, "bubble_records($1)", [after])) as unknown as Row[];
const setting = (key: string, value: unknown) =>
  t.sql(`update public.settings set value = $2::jsonb where key = $1`, [
    key,
    JSON.stringify(value),
  ]);

beforeAll(async () => {
  t = await createTestDb();
  me = await makeGraduate(t);
  other = await makeGraduate(t);
  counselor = await makeStaff(t, "counselor");
});
afterAll(() => t.close());

describe("기록", () => {
  it("저장하고 다시 읽는다. 같은 내용을 다시 보내면 버전이 그대로다", async () => {
    expect(await save(me, "a1")).toEqual({ id: "a1", version: 1 });
    expect(await save(me, "a1")).toEqual({ id: "a1", version: 1 });
    expect(await save(me, "a1", record({ memo: "고침" }))).toEqual({
      id: "a1",
      version: 2,
    });
    const [row] = await list(me);
    expect(row).toMatchObject({
      id: "a1",
      data: {
        kind: "contest",
        year: 2025,
        happened_on: "2025-05-20",
        tags: ["수상", "팀장"],
        memo: "고침",
        category: "",
        has_file: false,
        file_id: null,
      },
    });
    expect(row.data).not.toHaveProperty("graduate_id");
  });

  it("보낸 graduate_id는 무시하고, 같은 id를 다른 사람이 써도 섞이지 않는다", async () => {
    await save(other, "a1", {
      ...record({ title: "다른 사람 기록" }),
      graduate_id: me,
    });
    expect((await list(me))[0].data.title).toBe("가상 공모전 장려상");
    expect(await list(other)).toHaveLength(1);
    await call(t, other, "delete_bubble_record($1)", ["a1"]);
    expect(await list(me)).toHaveLength(1);
  });

  it("연도와 날짜는 비울 수 있고, 틀린 값은 거절한다", async () => {
    await save(me, "a2", record({ year: null, happened_on: null }));
    for (const bad of [
      record({ kind: "award" }),
      record({ title: "" }),
      record({ title: null }),
      record({ year: 99999 }),
      record({ happened_on: "2025-02-31" }),
      record({ file_id: "../x.pdf" }),
    ])
      expect((await errorOf(save(me, "bad", bad))).message).toBe(
        "invalid_input",
      );
    expect((await errorOf(save(me, "나쁜 id"))).message).toBe("invalid_input");
  });

  it("지우기는 두 번 해도 된다", async () => {
    expect(await call(t, me, "delete_bubble_record($1)", ["a2"])).toMatchObject(
      { deleted: true },
    );
    expect(await call(t, me, "delete_bubble_record($1)", ["a2"])).toMatchObject(
      { deleted: false },
    );
  });

  it("한도를 넘으면 새 기록만 막고 고치기는 된다", async () => {
    await setting("bubble.record_max_count", 1);
    expect(await errorOf(save(me, "a3"))).toEqual({
      message: "record_limit",
      detail: "1",
    });
    await save(me, "a1", record({ memo: "한도에서도 고침" }));
    await setting("bubble.record_max_count", 1000);
  });

  it("글이 많으면 나눠서 주고, 이어 읽으면 빠짐이 없다", async () => {
    const g = await makeGraduate(t);
    const body = "가".repeat(30000);
    for (let i = 0; i < 45; i += 1)
      await save(g, `r-${i}`, record({ body_text: body }));
    const ids: string[] = [];
    let pages = 0;
    for (let after: string | null = null; ;) {
      const rows = await list(g, after);
      if (!rows.length) break;
      pages += 1;
      ids.push(...rows.map((r) => r.id));
      after = rows[rows.length - 1].id;
    }
    expect(pages).toBeGreaterThan(1);
    expect(new Set(ids).size).toBe(45);
    expect(ids).toHaveLength(45);
  });
});

describe("권한", () => {
  it("졸업생만 쓰고, 표는 본인 줄만 읽히며 직접 고칠 수 없다", async () => {
    expect((await errorOf(save(counselor, "x"))).message).toBe("forbidden");
    expect((await errorOf(list(counselor))).message).toBe("forbidden");
    await expect(t.asAnon(`select public.bubble_overview()`)).rejects.toThrow(
      /permission denied/,
    );
    for (const who of [other, counselor])
      expect(
        await t.asUser(
          who,
          `select 1 from public.activity_records where graduate_id = $1`,
          [me],
        ),
      ).toHaveLength(0);
    await expect(
      t.asUser(me, `update public.activity_records set title = 'x'`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asUser(
        me,
        `select public.activity_record_json(r) from public.activity_records r`,
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("파일은 본인 폴더에만 올리고 읽는다", async () => {
    const put = (who: string, name: string) =>
      t.asUser(
        who,
        `insert into storage.objects (bucket_id, name) values ('bubble', $1)`,
        [name],
      );
    await put(me, `${me}/a.pdf`);
    await expect(put(me, `${other}/a.pdf`)).rejects.toThrow(
      /row-level security/,
    );
    await expect(put(counselor, `${counselor}/a.pdf`)).rejects.toThrow(
      /row-level security/,
    );
    const seen = (who: string) =>
      t.asUser(who, `select 1 from storage.objects where bucket_id = 'bubble'`);
    expect(await seen(me)).toHaveLength(1);
    expect(await seen(other)).toHaveLength(0);
    expect(await seen(counselor)).toHaveLength(0);
    await setting("bubble.storage_max_mb", 0);
    await expect(put(me, `${me}/b.pdf`)).rejects.toThrow(/row-level security/);
    await setting("bubble.storage_max_mb", 300);
  });
});

describe("설정과 AI 횟수", () => {
  it("설정을 저장하면 그대로 돌아온다", async () => {
    expect((await call(t, other, "bubble_overview()")).settings).toBeNull();
    const data = { categories: ["취업 준비"], mode: "type", pos: { a: 1 } };
    await call(t, me, "save_bubble_settings($1::jsonb)", [
      JSON.stringify(data),
    ]);
    const o = await call(t, me, "bubble_overview()");
    expect(o.settings).toEqual(data);
    expect(o.ai_enabled).toBe(true);
    expect(Object.keys(o.school_links)).toContain("q_rec");
    expect(
      (await errorOf(call(t, me, "save_bubble_settings($1::jsonb)", ["[]"])))
        .message,
    ).toBe("invalid_input");
  });

  it("용도마다 하루 횟수를 따로 센다. 보내지 못한 호출은 돌려준다", async () => {
    await setting("bubble.ai_draft_daily_limit", 1);
    const first = await call(t, me, "begin_ai_use($1)", ["essay_draft"]);
    expect(first.remaining).toBe(0);
    expect(
      (await errorOf(call(t, me, "begin_ai_use($1)", ["essay_draft"]))).message,
    ).toBe("daily_limit");
    await call(t, me, "begin_ai_use($1)", ["record_match"]);
    await call(t, me, "begin_ai_use($1)", ["record_classify"]);
    await t.asUser(me, `select public.finish_ai_use($1, 0, 0, false)`, [
      first.call_id,
    ]);
    await call(t, me, "begin_ai_use($1)", ["essay_draft"]);
    expect(
      (await errorOf(call(t, me, "begin_ai_use($1)", ["note_summary"])))
        .message,
    ).toBe("invalid_input");
  });
});

describe("내 정보 내려받기", () => {
  it("기록이 들어 있다", async () => {
    const out = await call(t, me, "export_my_data()");
    expect(out.records).toHaveLength(1);
    expect(out.records[0]).toMatchObject({
      id: "a1",
      data: { kind: "contest" },
    });
  });
});
