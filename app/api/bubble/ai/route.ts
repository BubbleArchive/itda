import { bubbleAiInput, runBubbleAi } from "@/lib/ai/bubble";
import type { AiCallRecord } from "@/lib/ai/client";
import { fail, failRpc, ok, readJson, withGraduate } from "@/lib/bubble/api";

// 자기소개서 초안은 길어서 오래 걸린다 (lib/ai/bubble.ts TIMEOUT_MS 50초)
export const maxDuration = 60;

/**
 * 파일 분류·소재 찾기·초안. begin_ai_use(하루 한도) → 가명화 후 호출 → finish_ai_use(보내지 못했으면 횟수를 돌려준다).
 * 보낸 본문과 결과는 저장하지 않는다.
 */
export async function POST(request: Request) {
  return withGraduate(request, async ({ user, supabase }) => {
    const input = bubbleAiInput.safeParse(await readJson(request));
    if (!input.success) return fail("invalid_input");

    const [begin, graduate] = await Promise.all([
      supabase.rpc("begin_ai_use", { p_purpose: input.data.kind }),
      supabase
        .from("graduates")
        .select("student_no")
        .eq("user_id", user.id)
        .maybeSingle(),
    ]);
    if (begin.error) return failRpc(begin.error);
    const studentNo = (graduate.data as { student_no?: string } | null)
      ?.student_no;

    let record: AiCallRecord | null = null;
    const res = await runBubbleAi(
      input.data,
      {
        userId: user.id,
        pii: {
          graduateName: user.name ?? undefined,
          studentIds: studentNo ? [studentNo] : [],
        },
      },
      {
        onCall: (r) => {
          record = r;
        },
      },
    );
    const sent = record as AiCallRecord | null;
    await supabase.rpc("finish_ai_use", {
      p_call_id: (begin.data as { call_id: string }).call_id,
      p_tokens_in: sent?.tokensIn ?? 0,
      p_tokens_out: sent?.tokensOut ?? 0,
      p_sent: sent !== null,
    });
    return res.ok ? ok({ result: res.result }) : fail("ai_failed");
  });
}
