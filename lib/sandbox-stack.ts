/**
 * SandboxStack
 *
 * CDK stack wiring DynamoDB storage, EventBridge bus, REST API, and WebSocket API.
 * - Creates `FeatureRecords-{stage}` table with GSI `BySet`
 * - Configures stage-aware CORS origins for the REST API
 * - Emits useful outputs: API base URL, WebSocket URL, table identifiers
 *
 * Constructs composed:
 * - FeatureApi: REST feature endpoints and Lambda handlers
 * - RealtimeWs: WebSocket API subscribed to feature events for broadcast
 */
import { Stack, StackProps, RemovalPolicy, CfnOutput } from "aws-cdk-lib";
import { Construct } from "constructs";
import { AttributeType, BillingMode, Table, ProjectionType  } from "aws-cdk-lib/aws-dynamodb";
import { FeatureApi } from "../constructs/feature-api";
import * as events from "aws-cdk-lib/aws-events";
import { RealtimeWs } from "../constructs/realtime-ws";

export interface SandboxStackProps extends StackProps {
  stage: "dev" | "prod";
}

export class SandboxStack extends Stack {
  constructor(scope: Construct, id: string, props: SandboxStackProps) {
    super(scope, id, props);

    const { stage } = props;
    const suffix = stage;

    const removalPolicy =
      stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    const tableName = `FeatureRecords-${suffix}`;

    // --- DynamoDB ---
    const featureTable = new Table(this, "FeatureRecords", {
      tableName,
      partitionKey: { name: "id", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy,
    });

    featureTable.addGlobalSecondaryIndex({
      indexName: "BySet",
      partitionKey: { name: "setId", type: AttributeType.STRING },
      sortKey: { name: "lastUpdated", type: AttributeType.STRING },
      projectionType: ProjectionType.ALL,
    });

    // Stage-aware allowed origin (Amplify Hosting)
    const allowedOrigins =
      stage === "prod"
        ? ["https://main.dxhg8x6itzb3c.amplifyapp.com"]
        : [
            "https://dev.dcasl6kzvuz11.amplifyapp.com",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
          ];

    // --- API (as a construct) ---
    // Create EventBridge bus for feature events
    const featureBus = new events.EventBus(this, "FeatureEvents", {
      eventBusName: `FeatureEvents-${stage}`,
    });

    const featureApi = new FeatureApi(this, "FeatureApi", {
      stage,
      table: featureTable,
      allowedOrigins,
      eventBus: featureBus,
    });

    // Realtime WebSocket API subscribed to events for broadcasting
    const realtime = new RealtimeWs(this, "RealtimeWs", {
      stage,
      eventBus: featureBus,
    });

    // Outputs
    new CfnOutput(this, "FeatureRecordsTableName", {
      value: featureTable.tableName,
    });
    new CfnOutput(this, "FeatureRecordsTableArn", {
      value: featureTable.tableArn,
    });
    new CfnOutput(this, "ApiBaseUrlOut", { value: featureApi.apiUrl });
    new CfnOutput(this, "WebSocketUrlOut", { value: realtime.wsUrl });
  }
}
