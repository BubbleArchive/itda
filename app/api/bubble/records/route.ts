import { failRpc, ok, withGraduate } from "@/lib/bubble/api";
import { isBubbleRecordId } from "@/lib/bubble/files";
import { rowToRecord } from "@/lib/bubble/records";

/** 기록 한 쪽 (약 2MB까지). next가 있으면 ?after=로 이어 읽는다. */
export async function GET(request: Request) {
  return withGraduate(request, async ({ supabase }) => {
    const after = new URL(request.url).searchParams.get("after");
    const { data, error } = await supabase.rpc("bubble_records", {
      p_after: isBubbleRecordId(after) ? after : null,
    });
    if (error) return failRpc(error);
    const rows = data as { id: string; data: Record<string, unknown> }[];
    return ok({
      records: rows.map((r) => ({ id: r.id, data: rowToRecord(r.data) })),
      next: rows.at(-1)?.id ?? null,
    });
  });
}
