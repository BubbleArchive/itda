/**
 * 버블 아카이브 첨부 파일 규칙 (순수 함수). 같은 제한을 Storage 버킷 bubble에도 걸어 두었다
 * (supabase/migrations/20261229001000_bubble_archive.sql).
 */

/** 비공개 버킷. 경로는 <졸업생 uid>/<파일 id> */
export const BUBBLE_BUCKET = "bubble";

/** BubbleArchive 화면의 MAX_FILE과 같다 */
export const BUBBLE_MAX_BYTES = 20 * 1024 * 1024;

/** MIME → 확장자. html·svg는 열 때 스크립트가 돌 수 있어 받지 않는다. */
const EXT_BY_TYPE: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

/** 저장할 파일 id "<uuid>.<확장자>". 받지 않는 형식이면 null */
export function newBubbleFileId(
  contentType: string,
  uuid: string,
): string | null {
  const ext = EXT_BY_TYPE[contentType];
  return ext ? `${uuid}.${ext}` : null;
}

export function isBubbleFileId(id: unknown): id is string {
  return (
    typeof id === "string" && /^[A-Za-z0-9-]{1,64}\.[a-z0-9]{2,5}$/.test(id)
  );
}

/** 화면이 보낸 기록 id */
export function isBubbleRecordId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}
