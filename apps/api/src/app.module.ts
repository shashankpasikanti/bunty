import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AppController } from "./app.controller.js";
import { AppService } from "./app.service.js";
import { ApiAuthGuard } from "./auth.guard.js";

@Module({
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ApiAuthGuard }],
})
export class AppModule {}
