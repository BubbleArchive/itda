import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/** /api/bubble/*: 로그인·역할·출처 확인과 오류 코드. DB 규칙은 tests/db/bubble-archive.test.ts가 본다. */

const getCurrentUser = vi.fn();
const rpc = vi.fn();
const bucket = {
  createSignedUploadUrl: vi.fn(),
  createSignedUrl: vi.fn(),
  remove: vi.fn(),
};
vi.mock("@/lib/auth", () => ({ getCurrentUser: () => getCurrentUser() }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    rpc,
    storage: { from: () => bucket },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  }),
}));
const runBubbleAi = vi.fn();
vi.mock("@/lib/ai/bubble", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/bubble")>()),
  runBubbleAi: (...args: unknown[]) => runBubbleAi(...args),
}));

import { POST as postAi } from "@/app/api/bubble/ai/route";
import { POST as postFile } from "@/app/api/bubble/files/route";
import { GET as getFile } from "@/app/api/bubble/files/[id]/route";
import { GET as getRecords } from "@/app/api/bubble/records/route";
import { PUT as putRecord } from "@/app/api/bubble/records/[id]/route";

const HOST = "itda.test";
const req = (method: string, body?: unknown, origin = `https://${HOST}`) =>
  new Request(`https://${HOST}/api/bubble/x`, {
    method,
    headers: { host: HOST, origin },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const codeOf = async (r: Response) => [r.status, (await r.json()).code];

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentUser.mockResolvedValue({
    id: "u1",
    name: "김가상",
    role: "graduate",
    isActive: true,
  });
  rpc.mockResolvedValue({ data: {}, error: null });
});

describe("들어올 수 있는 사람", () => {
  it("로그인하지 않았으면 401, 졸업생이 아니면 403이고 DB를 부르지 않는다", async () => {
    getCurrentUser.mockResolvedValueOnce(null);
    expect(await codeOf(await getRecords(req("GET")))).toEqual([
      401,
      "signed_out",
    ]);
    getCurrentUser.mockResolvedValueOnce({ role: "counselor", isActive: true });
    expect(await codeOf(await getRecords(req("GET")))).toEqual([
      403,
      "forbidden",
    ]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("다른 사이트에서 보낸 저장은 막는다", async () => {
    const res = await putRecord(
      req("PUT", { title: "x" }, "https://evil.test"),
      ctx("a1"),
    );
    expect(await codeOf(res)).toEqual([403, "forbidden"]);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("기록과 파일", () => {
  it("기록을 DB 모양으로 바꿔 저장하고, 한도 오류를 코드로 알린다", async () => {
    await putRecord(req("PUT", { title: "가상", type: "프로젝트" }), ctx("a1"));
    expect(rpc).toHaveBeenCalledWith("save_bubble_record", {
      p_id: "a1",
      p_data: expect.objectContaining({ kind: "project", title: "가상" }),
    });
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "record_limit" },
    });
    expect(
      await codeOf(await putRecord(req("PUT", { title: "x" }), ctx("a2"))),
    ).toEqual([409, "quota_exceeded"]);
    expect(
      await codeOf(await putRecord(req("PUT", { title: "x" }), ctx("../a"))),
    ).toEqual([400, "invalid_input"]);
  });

  it("파일은 본인 폴더에만, 받는 형식과 크기만", async () => {
    bucket.createSignedUploadUrl.mockResolvedValue({
      data: { signedUrl: "https://s.test/up" },
      error: null,
    });
    const res = await postFile(
      req("POST", { type: "application/pdf", size: 10 }),
    );
    const { id } = await res.json();
    expect(bucket.createSignedUploadUrl).toHaveBeenCalledWith(`u1/${id}`);
    expect(
      await codeOf(
        await postFile(req("POST", { type: "text/html", size: 10 })),
      ),
    ).toEqual([415, "file_type"]);
    expect(
      await codeOf(
        await postFile(req("POST", { type: "application/pdf", size: 3e7 })),
      ),
    ).toEqual([413, "file_limit"]);
    expect(
      await codeOf(await getFile(req("GET"), ctx("..%2Fu2%2Fa.pdf"))),
    ).toEqual([404, "not_found"]);
    expect(bucket.createSignedUrl).not.toHaveBeenCalled();
  });
});

describe("AI", () => {
  const body = { kind: "record_classify", fileName: "a.pdf", text: "내용" };

  it("한도를 넘으면 부르지 않는다", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "daily_limit" },
    });
    expect(await codeOf(await postAi(req("POST", body)))).toEqual([
      429,
      "rate_limited",
    ]);
    expect(runBubbleAi).not.toHaveBeenCalled();
  });

  it("보내지 못했으면 횟수를 돌려준다", async () => {
    rpc.mockResolvedValueOnce({ data: { call_id: "c1" }, error: null });
    runBubbleAi.mockResolvedValue({ ok: false, reason: "no_api_key" });
    expect(await codeOf(await postAi(req("POST", body)))).toEqual([
      502,
      "ai_failed",
    ]);
    expect(rpc).toHaveBeenLastCalledWith("finish_ai_use", {
      p_call_id: "c1",
      p_tokens_in: 0,
      p_tokens_out: 0,
      p_sent: false,
    });
  });
});
