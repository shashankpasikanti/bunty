import { BadRequestException, Injectable } from "@nestjs/common";
import { BuntyCore, createDevelopmentPrincipal, createSamplePhase1Snapshot } from "../../../packages/domain/src/index.js";
import type { Phase1RunSnapshot } from "../../../packages/contracts/src/index.js";
import { ModelRegistry } from "../../../intelligence/models/src/index.js";
import { buildCommandCenterModel, submitMissionCommand, type CommandMode } from "../../../packages/ui/src/index.js";
import { validateSubmitCommandPayload } from "../../../packages/security/src/index.js";

export interface SubmitCommandDto {
  readonly command: string;
  readonly projectId?: string;
  readonly requestedMode?: CommandMode;
  readonly userId?: string;
  readonly role?: string;
  readonly principal?: unknown;
}

@Injectable()
export class AppService {
  private readonly core = new BuntyCore();
  private readonly modelRegistry = new ModelRegistry();
  private latest: Phase1RunSnapshot = createSamplePhase1Snapshot();

  health(): Readonly<Record<string, string>> {
    return {
      status: "ok",
      phase: "1",
      scope: "BUNTY Core + Command Center read model",
      command_center_phase: "2E",
    };
  }

  submitCommand(dto: SubmitCommandDto): Phase1RunSnapshot {
    const validation = validateSubmitCommandPayload(dto);
    if (!validation.allowed) {
      throw new BadRequestException({
        code: "SEC_APP_INPUT_REJECTED",
        reason: validation.reason,
      });
    }
    const requestedProjectId = validation.value.projectId as `PRJ-${string}` | undefined;
    this.latest = this.core.submitCommand({
      command: validation.value.command,
      principal: createDevelopmentPrincipal(),
      ...(requestedProjectId ? { requestedProjectId } : {}),
    });
    return this.latest;
  }

  review(): Phase1RunSnapshot {
    return this.latest;
  }

  modelRoute(operation: "goal_compile" | "planning" | "code_change" | "qa" | "verification") {
    return this.modelRegistry.route({ operation, risk: operation === "verification" ? "MEDIUM" : "LOW" });
  }

  commandCenter() {
    return buildCommandCenterModel();
  }

  submitMission(dto: SubmitCommandDto) {
    return submitMissionCommand({
      command: dto.command,
      projectId: dto.projectId ?? "PRJ-PHASE1000",
      ...(dto.requestedMode ? { requestedMode: dto.requestedMode } : {}),
      ...(dto.userId ? { userId: dto.userId } : {}),
      ...(dto.role ? { role: dto.role } : {}),
      ...(dto.principal ? { principal: dto.principal } : {}),
    });
  }
}
