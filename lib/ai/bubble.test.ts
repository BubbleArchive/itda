import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { bubbleAiInput, runBubbleAi, type BubbleAiInput } from "./bubble";
import { fakeCreateMessage } from "./testing";

/** 버블 아카이브 AI: 가명화, 번호 바꿔 보내기, 결과 검사. 모두 가상 데이터, 네트워크 없음. */

const who = {
  userId: "u1",
  pii: { graduateName: "김가상", studentIds: ["T9000001"] },
};
const UUID = "20250101-2025-4025-8025-202501012025";
const rec = (over: Record<string, unknown> = {}) => ({
  id: UUID,
  title: "가상 공모전 장려상",
  type: "대회·공모전",
  year: 2025,
  memo: "김가상이 발표. 연락처 010-1234-5678",
  ...over,
});
const parse = (v: unknown): BubbleAiInput => bubbleAiInput.parse(v);

describe("runBubbleAi", () => {
  it("소재 찾기: 이름·전화·원래 id를 보내지 않고, 결과의 id와 자리표시자는 되돌린다", async () => {
    const fake = fakeCreateMessage(
      JSON.stringify({
        picks: [
          { id: "r1", why: "[전화1] 확인", angle: "성과" },
          { id: "r9", why: "없는 기록", angle: "" },
        ],
        outline: ["개요"],
        gap: "",
      }),
    );
    const res = await runBubbleAi(
      parse({ kind: "record_match", question: "협업 경험", records: [rec()] }),
      who,
      { apiKey: "test", createMessage: fake.createMessage },
    );
    const body = JSON.stringify(fake.sent);
    for (const secret of ["김가상", "010-1234-5678", UUID])
      expect(body).not.toContain(secret);
    expect(res).toEqual({
      ok: true,
      result: {
        picks: [{ id: UUID, why: "010-1234-5678 확인", angle: "성과" }],
        outline: ["개요"],
        gap: "",
      },
    });
  });

  it("초안: 글을 그대로 돌려주고 글자 수를 지시에 넣는다", async () => {
    const fake = fakeCreateMessage("[도전]\n저는 졸업생입니다.");
    const res = await runBubbleAi(
      parse({
        kind: "essay_draft",
        question: "지원 동기",
        length: 700,
        records: [rec()],
      }),
      who,
      { apiKey: "test", createMessage: fake.createMessage },
    );
    expect(res).toEqual({ ok: true, result: "[도전]\n저는 졸업생입니다." });
    expect(JSON.stringify(fake.sent)).toContain("공백 포함 700자 이내");
  });

  it("분류: 모양이 틀린 답은 실패로 돌려준다", async () => {
    const input = parse({
      kind: "record_classify",
      fileName: "상장.pdf",
      text: "상장 내용",
    });
    for (const reply of ["글자만", '{"title":"x"}'])
      expect(
        await runBubbleAi(input, who, {
          apiKey: "test",
          createMessage: fakeCreateMessage(reply).createMessage,
        }),
      ).toEqual({ ok: false, reason: "invalid_response" });
  });

  it("입력 검사: 모르는 용도와 빈 문항은 받지 않고, 긴 글은 자른다", () => {
    expect(bubbleAiInput.safeParse({ kind: "chat", text: "x" }).success).toBe(
      false,
    );
    expect(
      bubbleAiInput.safeParse({
        kind: "record_match",
        question: " ",
        records: [rec()],
      }).success,
    ).toBe(false);
    const long = parse({
      kind: "record_classify",
      fileName: "a",
      text: "가".repeat(20_000),
    });
    expect(long.kind === "record_classify" && long.text.length).toBe(8000);
  });
});
