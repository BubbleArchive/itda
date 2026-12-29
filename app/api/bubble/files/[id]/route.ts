import { fail, ok, withGraduate } from "@/lib/bubble/api";
import { BUBBLE_BUCKET, isBubbleFileId } from "@/lib/bubble/files";

type Ctx = RouteContext<"/api/bubble/files/[id]">;

const LINK_SECONDS = 60;

/** 본인 파일로 가는 짧은 서명 주소로 보낸다 */
export async function GET(request: Request, ctx: Ctx) {
  return withGraduate(request, async ({ user, supabase }) => {
    const { id } = await ctx.params;
    if (!isBubbleFileId(id)) return fail("not_found");
    const { data, error } = await supabase.storage
      .from(BUBBLE_BUCKET)
      .createSignedUrl(`${user.id}/${id}`, LINK_SECONDS);
    if (error) return fail("not_found");
    return new Response(null, {
      status: 302,
      headers: {
        Location: data.signedUrl,
        "Cache-Control": "private, no-store",
      },
    });
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withGraduate(request, async ({ user, supabase }) => {
    const { id } = await ctx.params;
    if (!isBubbleFileId(id)) return fail("not_found");
    const { error } = await supabase.storage
      .from(BUBBLE_BUCKET)
      .remove([`${user.id}/${id}`]);
    return error ? fail("unavailable") : ok({ deleted: true });
  });
}
