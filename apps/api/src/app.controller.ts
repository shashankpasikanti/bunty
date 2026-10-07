import { Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import { AppService, type SubmitCommandDto } from "./app.service.js";
import type { ApiRequest } from "./auth.guard.js";

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get("health")
  health() {
    return this.appService.health();
  }

  @Post("commands")
  submitCommand(@Body() dto: SubmitCommandDto, @Req() request: ApiRequest) {
    return this.appService.submitCommand(dto, request.buntyPrincipal);
  }

  @Post("missions/commands")
  submitMission(@Body() dto: SubmitCommandDto, @Req() request: ApiRequest) {
    return this.appService.submitMission(dto, request.buntyPrincipal);
  }

  @Get("review/latest")
  reviewLatest() {
    return this.appService.review();
  }

  @Get("ui/command-center")
  commandCenter() {
    return this.appService.commandCenter();
  }

  @Get("models/route/:operation")
  modelRoute(@Param("operation") operation: "goal_compile" | "planning" | "code_change" | "qa" | "verification") {
    return this.appService.modelRoute(operation);
  }
}
