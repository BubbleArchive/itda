/**
 * 버블 아카이브 화면의 기록 모양 ↔ DB(activity_records) 칸 바꾸기 (순수 함수).
 *
 * 화면은 받은 값을 그대로 다시 저장하므로, 너무 긴 값은 거절하지 않고 자른다
 * (거절하면 화면이 같은 저장을 계속 실패한다). 모르는 칸은 버린다.
 */
import { isBubbleFileId } from "./files";

const KIND_BY_TYPE: Record<string, string> = {
  자소서: "essay",
  "대회·공모전": "contest",
  대외활동: "activity",
  "자격증·어학": "certificate",
  프로젝트: "project",
  기타: "other",
};
export const BUBBLE_TYPES = Object.keys(KIND_BY_TYPE);
const TYPE_BY_KIND = Object.fromEntries(
  Object.entries(KIND_BY_TYPE).map(([type, kind]) => [kind, type]),
);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** 문자열로 읽어 자른다. DB(jsonb·text)가 받지 못하는 NUL과 짝 없는 서로게이트는 뺀다. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  return String(v).replaceAll("\0", "").slice(0, max).toWellFormed();
}

/** YYYY-MM-DD이고 실제 있는 날짜면 그대로, 아니면 null */
function dateOrNull(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
    ? v
    : null;
}

function yearOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number.parseInt(String(v ?? ""), 10);
  return Number.isInteger(n) && n >= 1900 && n <= 2200 ? n : null;
}

/** 화면의 기록 → save_bubble_record의 p_data. 객체가 아니면 null */
export function recordToRow(input: unknown): Record<string, unknown> | null {
  if (!isObject(input)) return null;
  const size = Number(input.fileSize);
  return {
    kind: KIND_BY_TYPE[String(input.type)] ?? "other",
    title: cleanText(input.title, 300).trim() || "제목 없음",
    year: yearOrNull(input.year),
    happened_on: dateOrNull(input.date),
    category: cleanText(input.category, 100),
    tags: (Array.isArray(input.tags) ? input.tags : [])
      .map((t) => cleanText(t, 50).trim())
      .filter(Boolean)
      .slice(0, 30),
    memo: cleanText(input.memo, 10_000),
    summary: cleanText(input.summary, 2000),
    body_text: cleanText(input.text, 30_000),
    has_file: input.hasFile === true,
    file_name: cleanText(input.fileName, 300),
    file_size: Number.isSafeInteger(size) && size > 0 ? size : 0,
    file_type: cleanText(input.fileType, 200),
    file_id: isBubbleFileId(input.assetId) ? input.assetId : null,
    text_file_id: isBubbleFileId(input.mdAssetId) ? input.mdAssetId : null,
  };
}

/** bubble_records()의 data → 화면의 기록 */
export function rowToRecord(
  row: Record<string, unknown>,
): Record<string, unknown> {
  return {
    title: row.title,
    type: TYPE_BY_KIND[String(row.kind)] ?? "기타",
    year: row.year ?? null,
    date: row.happened_on ?? "",
    category: row.category ?? "",
    tags: row.tags ?? [],
    memo: row.memo ?? "",
    summary: row.summary ?? "",
    text: row.body_text ?? "",
    hasFile: row.has_file === true,
    fileName: row.file_name ?? "",
    fileSize: row.file_size ?? 0,
    fileType: row.file_type ?? "",
    assetId: row.file_id ?? "",
    mdAssetId: row.text_file_id ?? "",
  };
}

/** 커리어 라운지 기본 링크: 학교 설정(bubble.career_links) > 잇다 화면. http(s) 주소만. */
export function careerLinks(
  school: unknown,
  origin: string,
): Record<string, string> {
  const links: Record<string, string> = {
    q_prog: `${origin}/programs`,
    q_cons: `${origin}/counsel`,
  };
  if (isObject(school))
    for (const [key, value] of Object.entries(school))
      if (
        /^[qs]_[a-z]{2,4}$/.test(key) &&
        typeof value === "string" &&
        /^https?:\/\/\S+$/.test(value.trim())
      )
        links[key] = value.trim();
  return links;
}
