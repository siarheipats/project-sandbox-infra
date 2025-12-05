/**
 * RealtimeWs Construct
 *
 * Provisions a WebSocket API for realtime updates with connection management
 * stored in DynamoDB. Subscribes a broadcaster Lambda to EventBridge feature
 * events and posts messages to connected clients (scoped by setId).
 *
 * Routes:
 * - $connect / $disconnect: manage connection lifecycle
 * - join: associate a connection with a setId
 * - $default: no-op handler
 */
import { Construct } from "constructs";
import { Duration, CfnOutput, Stack, ArnFormat } from "aws-cdk-lib";
import { AttributeType, BillingMode, Table, ProjectionType } from "aws-cdk-lib/aws-dynamodb";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { WebSocketApi, WebSocketRoute, WebSocketStage } from "aws-cdk-lib/aws-apigatewayv2";
import { WebSocketLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as iam from "aws-cdk-lib/aws-iam";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as path from "path";

export interface RealtimeWsProps {
  stage: "dev" | "prod";
  // Event bus to receive feature change events
  eventBus: events.IEventBus;
}

export class RealtimeWs extends Construct {
  public readonly connectionsTable: Table;
  public readonly api: WebSocketApi;
  public readonly stage: WebSocketStage;
  public readonly wsUrl: string;
  public readonly broadcastFn: NodejsFunction;

  constructor(scope: Construct, id: string, props: RealtimeWsProps) {
    super(scope, id);

    const { stage, eventBus } = props;

    // Connections table
    this.connectionsTable = new Table(this, "Connections", {
      tableName: `Connections-${stage}`,
      partitionKey: { name: "connectionId", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
    });

    this.connectionsTable.addGlobalSecondaryIndex({
      indexName: "BySet",
      partitionKey: { name: "setId", type: AttributeType.STRING },
      projectionType: ProjectionType.ALL,
    });

    // WebSocket API and routes
    this.api = new WebSocketApi(this, "WsApi", {
      apiName: `project-sandbox-${stage}-ws`,
      routeSelectionExpression: "$request.body.action",
    });

    const wsConnectFn = new NodejsFunction(this, "WsConnectFn", {
      entry: path.resolve(process.cwd(), "lambda/handlers/ws/connect.ts"),
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      timeout: Duration.seconds(5),
      memorySize: 256,
      bundling: { minify: true, sourceMap: true },
      environment: {
        TABLE_NAME: this.connectionsTable.tableName,
      },
    });

    const wsDisconnectFn = new NodejsFunction(this, "WsDisconnectFn", {
      entry: path.resolve(process.cwd(), "lambda/handlers/ws/disconnect.ts"),
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      timeout: Duration.seconds(5),
      memorySize: 256,
      bundling: { minify: true, sourceMap: true },
      environment: {
        TABLE_NAME: this.connectionsTable.tableName,
      },
    });

    const wsJoinFn = new NodejsFunction(this, "WsJoinFn", {
      entry: path.resolve(process.cwd(), "lambda/handlers/ws/join.ts"),
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      timeout: Duration.seconds(5),
      memorySize: 256,
      bundling: { minify: true, sourceMap: true },
      environment: {
        TABLE_NAME: this.connectionsTable.tableName,
      },
    });

    const wsDefaultFn = new NodejsFunction(this, "WsDefaultFn", {
      entry: path.resolve(process.cwd(), "lambda/handlers/ws/default.ts"),
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      timeout: Duration.seconds(5),
      memorySize: 256,
      bundling: { minify: true, sourceMap: true },
    });

    this.connectionsTable.grantReadWriteData(wsConnectFn);
    this.connectionsTable.grantReadWriteData(wsDisconnectFn);
    this.connectionsTable.grantReadWriteData(wsJoinFn);

    new WebSocketRoute(this, "RouteConnect", {
      webSocketApi: this.api,
      routeKey: "$connect",
      integration: new WebSocketLambdaIntegration("ConnectIntegration", wsConnectFn),
    });

    new WebSocketRoute(this, "RouteDisconnect", {
      webSocketApi: this.api,
      routeKey: "$disconnect",
      integration: new WebSocketLambdaIntegration("DisconnectIntegration", wsDisconnectFn),
    });

    new WebSocketRoute(this, "RouteDefault", {
      webSocketApi: this.api,
      routeKey: "$default",
      integration: new WebSocketLambdaIntegration("DefaultIntegration", wsDefaultFn),
    });

    new WebSocketRoute(this, "RouteJoin", {
      webSocketApi: this.api,
      routeKey: "join",
      integration: new WebSocketLambdaIntegration("JoinIntegration", wsJoinFn),
    });

    this.stage = new WebSocketStage(this, "WsStage", {
      webSocketApi: this.api,
      stageName: stage,
      autoDeploy: true,
    });

    // Broadcaster function subscribes to EventBridge and posts to WS connections
    this.broadcastFn = new NodejsFunction(this, "BroadcastFn", {
      entry: path.resolve(process.cwd(), "lambda/handlers/broadcastOnEvent.ts"),
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      timeout: Duration.seconds(10),
      memorySize: 512,
      bundling: { minify: true, sourceMap: true },
      environment: {
        TABLE_NAME: this.connectionsTable.tableName,
        CONNECTIONS_GSI: "BySet",
        WS_STAGE_URL: this.stage.url, // wss://.../stage
      },
    });

    this.connectionsTable.grantReadWriteData(this.broadcastFn);

    // Allow broadcast to post to WS management API
    const apiId = this.api.apiId;
    // arn:aws:execute-api:region:account:apiId/stage/POST/@connections/*
    const manageArn = Stack.of(this).formatArn({
      service: "execute-api",
      resource: apiId,
      resourceName: `${stage}/POST/@connections/*`,
      arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
    });

    this.broadcastFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ["execute-api:ManageConnections"],
      resources: [manageArn],
    }));

    // EventBridge rule wiring for feature events
    new events.Rule(this, "FeatureEventsRule", {
      eventBus,
      description: "Route feature change events to broadcast function",
      eventPattern: {
        source: ["feature-api"],
        detailType: ["FeatureCreated", "FeatureUpdated", "FeatureDeleted"],
      },
      targets: [new targets.LambdaFunction(this.broadcastFn)],
    });

    this.wsUrl = this.stage.url; // wss://.../stage

    new CfnOutput(this, "WebSocketUrl", { value: this.wsUrl });
  }
}
