import { failRpc, ok, readJson, withGraduate } from "@/lib/bubble/api";

/** 화면 설정 저장 (카테고리, 보기 방식, 버블 위치, 커리어 라운지 링크). 크기는 DB가 막는다. */
export async function PUT(request: Request) {
  return withGraduate(request, async ({ supabase }) => {
    const { data, error } = await supabase.rpc("save_bubble_settings", {
      p_data: await readJson(request),
    });
    return error ? failRpc(error) : ok(data);
  });
}
