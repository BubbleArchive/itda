import { fail, ok, readJson, withGraduate } from "@/lib/bubble/api";
import {
  BUBBLE_BUCKET,
  BUBBLE_MAX_BYTES,
  newBubbleFileId,
} from "@/lib/bubble/files";

/**
 * 올릴 자리 만들기. 파일은 브라우저가 돌려받은 서명 주소로 Storage에 바로 올린다
 * (서버를 거치면 요청 크기 제한에 걸린다). 형식·크기·합계는 버킷과 Storage 정책이 다시 확인한다.
 */
export async function POST(request: Request) {
  return withGraduate(request, async ({ user, supabase }) => {
    const body = (await readJson(request)) as {
      type?: unknown;
      size?: unknown;
    } | null;
    const size = Number(body?.size);
    if (!(size > 0)) return fail("invalid_input");
    if (size > BUBBLE_MAX_BYTES) return fail("file_limit");
    const id = newBubbleFileId(String(body?.type), crypto.randomUUID());
    if (!id) return fail("file_type");
    const { data, error } = await supabase.storage
      .from(BUBBLE_BUCKET)
      .createSignedUploadUrl(`${user.id}/${id}`);
    if (error) {
      // 정책이 막은 것은 합계 한도다 (역할과 폴더는 위에서 맞췄다)
      const { data: room } = await supabase.rpc("bubble_storage_has_room");
      return fail(room === false ? "quota_exceeded" : "unavailable");
    }
    return ok({ id, url: data.signedUrl });
  });
}
