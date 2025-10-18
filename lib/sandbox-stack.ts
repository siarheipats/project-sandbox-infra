import { Stack, StackProps, RemovalPolicy, CfnOutput, Tags } from "aws-cdk-lib";
import { Construct } from "constructs";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";

export interface SandboxStackProps extends StackProps {
  stage: "dev" | "prod";
}

export class SandboxStack extends Stack {
  constructor(scope: Construct, id: string, props: SandboxStackProps) {
    super(scope, id, props);

    const { stage } = props;
    const suffix = stage; // "dev" | "prod"

    // Stage-aware defaults
    const removalPolicy = stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    const pointInTimeRecovery = stage === "prod";
    const tableName = `FeatureRecords-${suffix}`;

    const featureTable = new Table(this, "FeatureRecords", {
      tableName,                                  // FeatureRecords-dev / FeatureRecords-prod
      partitionKey: { name: "id", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      pointInTimeRecovery,                        // on in prod, off in dev
      removalPolicy,                              // retain in prod, destroy in dev
    });

    // (Optional) Add GSIs later based on needs
    // featureTable.addGlobalSecondaryIndex({ indexName: "KindIndex", partitionKey: { name: "kind", type: AttributeType.STRING } });

    // Helpful tagging
    Tags.of(this).add("app", "project-sandbox");
    Tags.of(this).add("stage", stage);

    new CfnOutput(this, "FeatureRecordsTableName", { value: featureTable.tableName });
    new CfnOutput(this, "FeatureRecordsTableArn", { value: featureTable.tableArn });
  }
}
