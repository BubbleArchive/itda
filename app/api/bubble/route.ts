import { failRpc, ok, withGraduate } from "@/lib/bubble/api";
import { careerLinks } from "@/lib/bubble/records";
import { getInstitution } from "@/lib/data/institution";
import { isAiAvailable } from "@/lib/ai/provider";

/** 버블 아카이브 화면이 처음 열릴 때 필요한 것 (기록은 ./records) */
export async function GET(request: Request) {
  return withGraduate(request, async ({ user, supabase }) => {
    const [{ data, error }, institution] = await Promise.all([
      supabase.rpc("bubble_overview"),
      getInstitution(),
    ]);
    if (error) return failRpc(error);
    const o = data as {
      settings: unknown;
      school_links: unknown;
      ai_enabled: boolean;
    };
    return ok({
      user: { id: user.id, name: user.name },
      settings: o.settings,
      school: institution.name,
      links: careerLinks(o.school_links, new URL(request.url).origin),
      ai: o.ai_enabled && isAiAvailable("essay_draft"),
    });
  });
}
