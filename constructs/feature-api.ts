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

export interface FeatureApiProps {
  stage: "dev" | "prod";
  table: Table;
  allowedOrigins: string[];
  // optional: pass an existing api if you want to compose multiple resources
  existingApi?: RestApi;
}

export class FeatureApi extends Construct {
  public readonly api: RestApi;
  public readonly apiUrl: string;

  constructor(scope: Construct, id: string, props: FeatureApiProps) {
    super(scope, id);

    const { stage, table, allowedOrigins, existingApi } = props;

    // Create or reuse an API
    this.api =
      existingApi ??
      new RestApi(this, "SandboxApi", {
        restApiName: `project-sandbox-${stage}-api`,
        defaultCorsPreflightOptions: {
          allowOrigins: allowedOrigins,
          allowMethods: ["GET", "POST", "OPTIONS"],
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
        ALLOWED_ORIGIN: allowedOrigins.join(","),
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

    this.apiUrl = this.api.url;

    // Optional: expose useful outputs from inside the construct (handy in dev)
    new CfnOutput(this, "ApiBaseUrl", { value: this.apiUrl });
  }
}
