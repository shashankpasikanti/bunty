import { isTerminalMission } from "../../../../../../../packages/ui/src/index";
import { handleMissionStreamOpen } from "../../../../../../../packages/ui/src/mission-http";
import { readMission } from "../../../mission-store";
import { missionHttpContext } from "../../../request-context";

export const dynamic = "force-dynamic";

const pollMs = 1000;
const maxStreamMs = 15 * 60 * 1000;

export async function GET(request: Request, context: { params: Promise<{ runId: string }> }) {
  const { runId } = await context.params;
  const opened = await handleMissionStreamOpen(missionHttpContext(request.headers), runId);
  const initial = opened.mission;
  if (opened.status !== 200 || !initial) {
    return new Response(opened.status === 401 ? "Authentication required.\n" : "Mission not found.\n", { status: opened.status === 401 ? 401 : 404 });
  }

  const encoder = new TextEncoder();
  const sent = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    start(controller) {
      const started = Date.now();
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        try {
          controller.close();
        } catch {
          // stream already closed by the client
        }
      };
      const flush = (mission: NonNullable<typeof initial>) => {
        for (const event of mission.events) {
          if (sent.has(event.eventId)) continue;
          sent.add(event.eventId);
          controller.enqueue(encoder.encode(`id: ${event.eventId}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
        }
        controller.enqueue(encoder.encode(`event: MISSION_STATUS\ndata: ${JSON.stringify({ runId, status: mission.mission.status, currentStage: mission.mission.currentStage, eventCount: mission.events.length, terminal: isTerminalMission(mission) })}\n\n`));
        if (isTerminalMission(mission) || mission.mission.status !== "EXECUTING") close();
      };
      flush(initial);
      if (closed) return;
      request.signal.addEventListener("abort", close);
      timer = setInterval(() => {
        void (async () => {
          if (closed) return;
          if (Date.now() - started > maxStreamMs) return close();
          const mission = await readMission(runId);
          if (!mission || closed) return close();
          controller.enqueue(encoder.encode(`: heartbeat ${new Date().toISOString()}\n\n`));
          flush(mission);
        })().catch(close);
      }, pollMs);
    },
    cancel() {
      if (timer) clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/event-stream; charset=utf-8",
      Connection: "keep-alive",
    },
  });
}
