# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- **Type check:** `pnpm typecheck` (`tsc --noEmit`) — there is no build script; deployment is bundled by Serverless/esbuild.
- **Lint:** `pnpm exec eslint .` (config in `eslint.config.mts`; no lint npm script defined).
- **Email templates dev server:** `pnpm email:dev` (React Email, templates under `src/infra/emails/templates`).
- **Deploy:** `serverless deploy` (stage defaults to `dev`; `serverless deploy --stage prod`).
- **Local Lambda dev:** `serverless dev` (tunnels live AWS events to local code).
- **One-off scripts:** run with `tsx`, e.g. `pnpm exec tsx scripts/ai.ts`. Scripts load env via `dotenv/config`; the Lambda runtime gets env from `sls/config/env.yml`.

There is **no test framework** configured. Do not assume `pnpm test` works.

Package manager is **pnpm** (`pnpm@10.33.0`). TypeScript uses strict mode plus `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` — indexed access returns `T | undefined`, and optional properties cannot be assigned `undefined` explicitly.

## Architecture

This is a **serverless AWS application** (Lambda + API Gateway HTTP API + DynamoDB + S3 + SQS + Cognito) following a clean/layered architecture with a hand-rolled DI container.

### Layers (path aliases in `tsconfig.json`)

- `@main/*` — composition root: Lambda entry handlers (`src/main/functions/**`) and **adapters** that wrap framework events into controller/handler calls.
- `@application/*` — business logic: `controllers`, `useCases`, `entities`, `query` (read models), `events`, `queues`, `contracts`, `errors`.
- `@infra/*` — implementations: DynamoDB repositories/items/uow, gateways (S3, SQS, Cognito auth), AI gateways (OpenAI), AWS clients.
- `@kernel/*` — DI `Registry`, `@Injectable`/`@Schema` decorators.
- `@shared/*` — `AppConfig`, env parsing, utils, shared types.

### Dependency Injection

Custom container in `src/kernel/di/Registry.ts`. Classes are registered by decorating them with `@Injectable()`, which calls `Registry.register` at import time. Constructor dependencies are resolved via `reflect-metadata` (`design:paramtypes`), so:

- **Every Lambda entry file must `import "reflect-metadata";` as its first line** (see any file in `src/main/functions`). The DI graph is populated transitively as the handler imports its controller → use cases → gateways/repositories.
- Anything injected (controllers, use cases, gateways, repositories, `AppConfig`) needs `@Injectable()` and constructor-only dependencies.

### Request flow (HTTP)

`main/functions/<x>.ts` → `lambdaHttpAdapter(SomeController)` resolves the controller from the Registry, extracts `body`/`params`/`queryParams` and `accountId` (from the Cognito JWT `internalId` claim — **`internalId`, not `sub`, is the app account id**), then calls `controller.execute(...)`.

`Controller` (`src/application/contracts/Controller.ts`) is abstract and typed `Controller<"public" | "private", TBody>`. `execute()` validates the body against the schema attached via `@Schema(zodSchema)` (read through `getSchema` reflection metadata) before calling the subclass `handle()`. Private controllers get a non-null `accountId`; public controllers get `null`.

Errors are mapped centrally in `lambdaHttpAdapter`: `ZodError` → 400 validation, `HttpError` subclasses → their status, `ApplicationError` subclasses → their code/status, everything else → 500. Add new error types under `@application/errors/http` or `@application/errors/application` with a code in `ErrorCode`.

### Async meal-processing pipeline

Meals are processed asynchronously across several Lambdas — follow this chain when touching meal logic:

1. `POST /meals` (`CreateMealController` → `CreateMealUseCase`) creates a `Meal` in status `UPLOADING` and returns a base64 `uploadSignature` (presigned S3 POST). Client uploads the file directly to S3.
2. S3 `ObjectCreated` event → `onMealFileUploaded` (`lambdaS3Adapter` → `MealUploadedFileEventHandler` → `MealUploadedUseCase`): reads `accountid`/`mealid` from S3 object metadata, sets status `QUEUED`, publishes `{accountId, mealId}` to the **MealsQueue** SQS.
3. SQS event → `processMeal` (`lambdaSQSAdapter` → `MealsQueueConsumer` → `ProcessMealUseCase`): sets `PROCESSING`, calls `MealsAIGateway` (OpenAI — image prompt for pictures, transcription + text prompt for audio), then `SUCCESS`. On failure it retries up to `MAX_ATTEMPTS` (re-queue) before `FAILED`. A dead-letter queue + SNS alarm backs the queue.

Meal `Status` and `InputType` enums live on the `Meal` entity (`src/application/entities/Meal.ts`).

### DynamoDB single-table design

One table (`MAIN_TABLE_NAME`, `AppConfig.db.dynamodb.mainTable`) with a GSI (`GSI1PK`/`GSI1SK`). Each entity has an **Item class** in `src/infra/database/dynamo/items` (e.g. `MealItem`) that:

- Owns the key templates via static `getPK`/`getSK`/`getGSI1PK`/`getGSI1SK` (e.g. `ACCOUNT#<id>#MEAL#<id>`, GSI1 partitions meals by day for `ListMealsByDayQuery`).
- Converts both ways with `static fromEntity` / `static toEntity`.

Repositories (`@infra/.../repositories`) depend on `AppConfig` for the table name and use the AWS SDK lib-dynamodb document client (`src/infra/clients/dynamoClient.ts`). Multi-item atomic writes use the **Unit of Work** pattern (`src/infra/database/dynamo/uow`, e.g. `SignUpUnitOfWork` batches account+profile+goal puts via `TransactWrite`). Read models that join entities live under `@application/query`.

### Convention: namespace-merged types

Classes commonly merge a `namespace` of the same name exporting their `Input`/`Output`/`Attributes`/`Params`/`Response` types (e.g. `CreateMealUseCase.Input`, `MealItem.Keys`). Follow this when adding use cases, controllers, gateways, or items.

### Serverless config

`serverless.yml` composes split files: function groups in `sls/functions/*.yml`, AWS resources in `sls/resources/*.yml`, env mapping in `sls/config/env.yml`, IAM in `sls/config/role.yml`. Lambda env vars are validated at cold start by `src/shared/config/env.ts` (Zod) and surfaced through the injectable `AppConfig` — **add new env vars in all three: `env.yml`, `env.ts`, and `AppConfig`.** Auth is a Cognito JWT authorizer (`CognitoAuthorizer`); Cognito triggers (pre-signup, pre-token-generation, custom-message) are Lambdas under `src/main/functions/auth/cognito`.
