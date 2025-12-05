# Project Sandbox Infra (AWS CDK)

Infrastructure for the Project Sandbox app built with AWS CDK (TypeScript).
It provisions REST and WebSocket APIs, DynamoDB tables, and Lambda functions
for feature CRUD and realtime broadcast.

## Architecture

- DynamoDB `FeatureRecords-{stage}`: stores map features (points, lines, areas, drones)
	- GSI `BySet` (partition: `setId`, sort: `lastUpdated`) for efficient set-scoped queries
- API Gateway (REST): `project-sandbox-{stage}-api`
	- `POST /features` → createFeature Lambda
	- `GET /features` → listFeatures Lambda
	- `GET /features/sets` → listSetIds Lambda
	- `PUT|PATCH /features/{id}` → updateFeature Lambda
	- `DELETE /features/{id}` → deleteFeature Lambda
	- CORS allows stage-specific origins (localhost for dev)
- EventBridge: `FeatureEvents-{stage}`
	- Source: `feature-api` emits `FeatureCreated|FeatureUpdated|FeatureDeleted`
- API Gateway (WebSocket): `project-sandbox-{stage}-ws`
	- `$connect`, `$disconnect`, `join`, `$default` routes
	- Connections table `Connections-{stage}` with GSI `BySet`
	- Broadcast Lambda subscribes to EventBridge and posts to `@connections`

Constructs:
- `FeatureApi` (`constructs/feature-api.ts`): REST API, feature handlers, CORS
- `RealtimeWs` (`constructs/realtime-ws.ts`): WebSocket API, connection management, EventBridge rule
- `SandboxStack` (`lib/sandbox-stack.ts`): wires DynamoDB, EventBridge, and both constructs; outputs URLs

## Deploy

Prereqs:
- Node.js 18+ and AWS credentials configured
- Bootstrap CDK if first time: `npx cdk bootstrap`

Commands:
- `npm run build` — compile TypeScript
- `npx cdk synth` — synth CloudFormation
- `npx cdk diff` — compare with deployed
- `npx cdk deploy` — deploy to the configured account/region

## Configuration

- Stage is passed via stack props (`dev` or `prod`)
- Allowed origins are stage-aware:
	- dev: `http://localhost:5173`, `http://127.0.0.1:5173`, Amplify dev URL
	- prod: Amplify prod URL

## Outputs

- `ApiBaseUrl` / `ApiBaseUrlOut`: Base REST API URL
- `WebSocketUrl` / `WebSocketUrlOut`: WebSocket endpoint (wss)
- `FeatureRecordsTableName` / `FeatureRecordsTableArn`

## Local Development Tips

- Use the dev stage to allow localhost CORS and iterate quickly
- Lambdas are bundled with esbuild via `NodejsFunction` (minified, with source maps)
- EventBridge can be used to simulate feature events for testing broadcast

