import type { EventBridgeHandler } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { ApiGatewayManagementApiClient, PostToConnectionCommand } from "@aws-sdk/client-apigatewaymanagementapi";

const TABLE_NAME = process.env.TABLE_NAME!;
const GSI = process.env.CONNECTIONS_GSI || "BySet";
const WS_STAGE_URL = process.env.WS_STAGE_URL!; // wss://.../stage

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

function toManagementEndpoint(wsStageUrl: string): string {
  // Convert wss://host/stage -> https://host/stage
  return wsStageUrl.replace(/^wss:/, "https:");
}

// Event detail contract emitted by feature lambdas
// { type: 'FeatureCreated'|'FeatureUpdated'|'FeatureDeleted', setId: string, id: string, feature?: any, v?: number }
export const handler: EventBridgeHandler<string, any, void> = async (event) => {
  try {
    const detail = event.detail || {};
    const setId: string | undefined = detail.setId;
    if (!setId) return;

    const mgmt = new ApiGatewayManagementApiClient({
      endpoint: toManagementEndpoint(WS_STAGE_URL),
    });

    // Look up all connections for this set
    const result = await ddb.send(new QueryCommand({
      TableName: TABLE_NAME,
      IndexName: GSI,
      KeyConditionExpression: "setId = :s",
      ExpressionAttributeValues: { ":s": setId },
      Limit: 500,
    }));
    const conns = result.Items || [];

    const message = JSON.stringify({
      type: detail.type,
      setId,
      id: detail.id,
      feature: detail.feature,
      at: new Date().toISOString(),
      v: detail.v || 1,
    });

    for (const c of conns) {
      const connectionId = (c as any).connectionId;
      if (!connectionId) continue;
      try {
        await mgmt.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(message) }));
      } catch (err: any) {
        // If the connection is gone, remove it
        if (err?.name === "GoneException" || err?.$metadata?.httpStatusCode === 410) {
          try { await ddb.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { connectionId } })); } catch {}
        } else {
          console.error("postToConnection error", err);
        }
      }
    }
  } catch (err) {
    console.error("broadcastOnEvent error", err);
  }
};
