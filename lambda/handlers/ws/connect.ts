import type { APIGatewayProxyHandler } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

const TABLE_NAME = process.env.TABLE_NAME!;
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler: APIGatewayProxyHandler = async (event: any) => {
  const connectionId = event?.requestContext?.connectionId;
  try {
    const qs = event.queryStringParameters || {};
    const now = new Date().toISOString();
    const item: Record<string, any> = {
      connectionId,
      connectedAt: now,
    };
    if (qs.setId) item.setId = qs.setId;

    await doc.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
    return { statusCode: 200, body: "" };
  } catch (err) {
    console.error("ws connect error", err);
    return { statusCode: 500, body: "Failed to connect" };
  }
};
