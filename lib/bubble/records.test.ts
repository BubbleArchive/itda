import { describe, expect, it } from "vitest";
import { isBubbleFileId, isBubbleRecordId, newBubbleFileId } from "./files";
import {
  BUBBLE_TYPES,
  careerLinks,
  cleanText,
  recordToRow,
  rowToRecord,
} from "./records";

const RECORD = {
  title: "가상 공모전",
  type: "대회·공모전",
  year: 2025,
  date: "2025-05-20",
  category: "취업 준비",
  tags: ["수상"],
  memo: "메모",
  summary: "요약",
  text: "본문",
  hasFile: true,
  fileName: "a.pdf",
  fileSize: 10,
  fileType: "application/pdf",
  assetId: "11111111-1111-4111-8111-111111111111.pdf",
  mdAssetId: "",
};

describe("기록 모양 바꾸기", () => {
  it("화면 → DB → 화면이 그대로다 (유형 6개 모두)", () => {
    expect(BUBBLE_TYPES).toHaveLength(6);
    for (const type of BUBBLE_TYPES)
      expect(rowToRecord(recordToRow({ ...RECORD, type })!)).toEqual({
        ...RECORD,
        type,
      });
  });

  it("비었거나 틀린 값은 저장할 수 있는 값으로 바꾼다", () => {
    expect(recordToRow(null)).toBeNull();
    expect(recordToRow([])).toBeNull();
    expect(
      recordToRow({
        type: "없는 유형",
        year: null,
        date: "2025-02-31",
        tags: "x",
        fileSize: -1,
        assetId: "../../other/a.pdf",
      }),
    ).toMatchObject({
      kind: "other",
      title: "제목 없음",
      year: null,
      happened_on: null,
      tags: [],
      file_size: 0,
      file_id: null,
    });
  });

  it("DB가 받지 못하는 글자를 빼고, 자를 때 이모지를 반으로 남기지 않는다", () => {
    expect(cleanText("가\0나", 10)).toBe("가나");
    expect(cleanText("가😀", 2).isWellFormed()).toBe(true);
  });
});

describe("커리어 라운지 링크", () => {
  it("학교 설정이 먼저고, 없으면 잇다 화면이다. http(s)가 아닌 주소는 버린다", () => {
    expect(
      careerLinks(
        {
          q_prog: "https://example.test/p",
          q_cons: "",
          s_cp: "javascript:alert(1)",
          __proto__x: "https://example.test",
        },
        "https://itda.test",
      ),
    ).toEqual({
      q_prog: "https://example.test/p",
      q_cons: "https://itda.test/counsel",
    });
    expect(careerLinks(null, "https://itda.test").q_prog).toBe(
      "https://itda.test/programs",
    );
  });
});

describe("파일 id", () => {
  it("받는 형식만 id를 만들고, 경로를 벗어나는 id는 거절한다", () => {
    expect(newBubbleFileId("application/pdf", "u")).toBe("u.pdf");
    expect(newBubbleFileId("text/html", "u")).toBeNull();
    expect(newBubbleFileId("image/svg+xml", "u")).toBeNull();
    expect(isBubbleFileId("../a.pdf")).toBe(false);
    expect(isBubbleFileId("a/b.pdf")).toBe(false);
    expect(isBubbleRecordId("a/b")).toBe(false);
    expect(isBubbleRecordId("m1abc_-9")).toBe(true);
  });
});
