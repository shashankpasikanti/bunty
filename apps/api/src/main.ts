import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { applyHttpSecurityHeaders, parseAllowedOrigins } from "../../../packages/security/src/index.js";
import { AppModule } from "./app.module.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use((request: { headers?: Record<string, string | string[] | undefined> }, response: { setHeader(name: string, value: string): void; status?(code: number): { json(body: unknown): void } }, next: () => void) => {
    applyHttpSecurityHeaders(response);
    const contentLength = Number(request.headers?.["content-length"] ?? 0);
    if (Number.isFinite(contentLength) && contentLength > 65536 && typeof response.status === "function") {
      response.status(413).json({ code: "SEC_APP_PAYLOAD_TOO_LARGE" });
      return;
    }
    next();
  });
  const allowedOrigins = parseAllowedOrigins(process.env["BUNTY_ALLOWED_ORIGINS"]);
  if (allowedOrigins.length > 0) {
    app.enableCors({
      origin: [...allowedOrigins],
      methods: ["GET", "POST"],
      allowedHeaders: ["Authorization", "Content-Type"],
      credentials: false,
      maxAge: 600,
    });
  }
  app.setGlobalPrefix("api");
  await app.listen(process.env["PORT"] ?? 3001);
}

void bootstrap();
