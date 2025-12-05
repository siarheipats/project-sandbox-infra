/**
 * FeatureApi Construct
 *
 * Provisions a REST API for feature CRUD backed by Lambda functions.
 * - POST /features → createFeature
 * - GET /features → listFeatures
 * - GET /features/sets → listSetIds
 * - PUT|PATCH /features/{id} → updateFeature
 * - DELETE /features/{id} → deleteFeature
 *
 * CORS is configured with stage-aware allowed origins. Optionally publishes
 * EventBridge events (FeatureCreated/Updated/Deleted) when an event bus is supplied.
 */
import { Construct } from "constructs";
import * as path from "path";
import { Duration, CfnOutput } from "aws-cdk-lib";
import { Table } from "aws-cdk-lib/aws-dynamodb";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import {
  RestApi,
  LambdaIntegration,
} from "aws-cdk-lib/aws-apigateway";
import * as events from "aws-cdk-lib/aws-events";

export interface FeatureApiProps {
  stage: "dev" | "prod";
  table: Table;
  allowedOrigins: string[];
  // optional: pass an existing api if you want to compose multiple resources
  existingApi?: RestApi;
  // optional: event bus to publish feature change events
  eventBus?: events.IEventBus;
}

export class FeatureApi extends Construct {
  public readonly api: RestApi;
  public readonly apiUrl: string;

  constructor(scope: Construct, id: string, props: FeatureApiProps) {
    super(scope, id);

    const { stage, table, allowedOrigins, existingApi, eventBus } = props;

    // Create or reuse an API
    this.api =
      existingApi ??
      new RestApi(this, "SandboxApi", {
        restApiName: `project-sandbox-${stage}-api`,
        defaultCorsPreflightOptions: {
          allowOrigins: allowedOrigins,
          allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
          allowHeaders: ["Content-Type"],
        },
        deployOptions: { stageName: stage },
      });

    const entryCreate = path.resolve(process.cwd(), "lambda/handlers/createFeature.ts");
    const entryList = path.resolve(process.cwd(), "lambda/handlers/listFeatures.ts");

    // --- Lambda: createFeature ---
    const createFeatureFn = new NodejsFunction(this, "CreateFeatureFn", {
      entry: entryCreate,
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      memorySize: 256,
      timeout: Duration.seconds(5),
      bundling: {
        minify: true,
        sourceMap: true,
      },
      environment: {
        TABLE_NAME: table.tableName,
        ALLOWED_ORIGINS: allowedOrigins.join(","),
        ...(eventBus ? { EVENT_BUS_NAME: (eventBus as any).eventBusName } : {}),
      },
    });

    const listFeaturesFn = new NodejsFunction(this, "ListFeaturesFn", {
      entry: entryList,
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      memorySize: 256,
      timeout: Duration.seconds(5),
      bundling: {
        minify: true,
        sourceMap: true,
      },
      environment: {
        TABLE_NAME: table.tableName,
        ALLOWED_ORIGINS: allowedOrigins.join(","),
        SET_GSI_NAME: "BySet",
      },
    });

    const entryListSets = path.resolve(process.cwd(), "lambda/handlers/listSetIds.ts");
    const listSetIdsFn = new NodejsFunction(this, "ListSetIdsFn", {
      entry: entryListSets,
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      memorySize: 256,
      timeout: Duration.seconds(5),
      bundling: {
        minify: true,
        sourceMap: true,
      },
      environment: {
        TABLE_NAME: table.tableName,
        ALLOWED_ORIGINS: allowedOrigins.join(","),
      },
    });

    const entryUpdate = path.resolve(process.cwd(), "lambda/handlers/updateFeature.ts");
    const updateFeatureFn = new NodejsFunction(this, "UpdateFeatureFn", {
      entry: entryUpdate,
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      memorySize: 256,
      timeout: Duration.seconds(5),
      bundling: {
        minify: true,
        sourceMap: true,
      },
      environment: {
        TABLE_NAME: table.tableName,
        ALLOWED_ORIGINS: allowedOrigins.join(","),
        ...(eventBus ? { EVENT_BUS_NAME: (eventBus as any).eventBusName } : {}),
      },
    });


    // grant write/read to the table
    table.grantWriteData(createFeatureFn);
    table.grantReadData(listFeaturesFn);

    // /features POST -> create
    const features = this.api.root.addResource("features");
    features.addMethod("POST", new LambdaIntegration(createFeatureFn), {
      // POC: unauthenticated; add authorizer later
      authorizationType: undefined,
    });
    features.addMethod("GET", new LambdaIntegration(listFeaturesFn));

    // /features/sets GET -> return unique setId values
    table.grantReadData(listSetIdsFn);
    const sets = features.addResource("sets");
    sets.addMethod("GET", new LambdaIntegration(listSetIdsFn));

    // /features/{id} PUT/PATCH -> update feature
    table.grantWriteData(updateFeatureFn);
    const featureId = features.addResource("{id}");
    featureId.addMethod("PUT", new LambdaIntegration(updateFeatureFn), { authorizationType: undefined });
    featureId.addMethod("PATCH", new LambdaIntegration(updateFeatureFn), { authorizationType: undefined });

    // /features/{id} DELETE -> delete feature
    const entryDelete = path.resolve(process.cwd(), "lambda/handlers/deleteFeature.ts");
    const deleteFeatureFn = new NodejsFunction(this, "DeleteFeatureFn", {
      entry: entryDelete,
      handler: "handler",
      runtime: Runtime.NODEJS_20_X,
      memorySize: 256,
      timeout: Duration.seconds(5),
      bundling: {
        minify: true,
        sourceMap: true,
      },
      environment: {
        TABLE_NAME: table.tableName,
        ALLOWED_ORIGINS: allowedOrigins.join(","),
        ...(eventBus ? { EVENT_BUS_NAME: (eventBus as any).eventBusName } : {}),
      },
    });
    table.grantWriteData(deleteFeatureFn);
    featureId.addMethod("DELETE", new LambdaIntegration(deleteFeatureFn), { authorizationType: undefined });

    // If an event bus is provided, allow publishers and set env
    if (eventBus) {
      eventBus.grantPutEventsTo(createFeatureFn);
      eventBus.grantPutEventsTo(updateFeatureFn);
      eventBus.grantPutEventsTo(deleteFeatureFn);
    }

    this.apiUrl = this.api.url;

    // Optional: expose useful outputs from inside the construct (handy in dev)
    new CfnOutput(this, "ApiBaseUrl", { value: this.apiUrl });
  }
}
