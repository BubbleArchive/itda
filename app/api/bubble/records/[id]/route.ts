import { fail, failRpc, ok, readJson, withGraduate } from "@/lib/bubble/api";
import { isBubbleRecordId } from "@/lib/bubble/files";
import { recordToRow } from "@/lib/bubble/records";

type Ctx = RouteContext<"/api/bubble/records/[id]">;

/** 기록 저장 (만들기·고치기). 같은 내용을 다시 보내도 결과가 같다. */
export async function PUT(request: Request, ctx: Ctx) {
  return withGraduate(request, async ({ supabase }) => {
    const { id } = await ctx.params;
    const row = recordToRow(await readJson(request));
    if (!isBubbleRecordId(id) || !row) return fail("invalid_input");
    const { data, error } = await supabase.rpc("save_bubble_record", {
      p_id: id,
      p_data: row,
    });
    return error ? failRpc(error) : ok(data);
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withGraduate(request, async ({ supabase }) => {
    const { id } = await ctx.params;
    if (!isBubbleRecordId(id)) return fail("invalid_input");
    const { data, error } = await supabase.rpc("delete_bubble_record", {
      p_id: id,
    });
    return error ? failRpc(error) : ok(data);
  });
}
