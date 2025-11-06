import type { APIGatewayProxyHandler } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, DeleteCommand } from "@aws-sdk/lib-dynamodb";

const TABLE_NAME = process.env.TABLE_NAME!;
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler: APIGatewayProxyHandler = async (event: any) => {
  const connectionId = event?.requestContext?.connectionId;
  try {
    if (connectionId) {
      await doc.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { connectionId } }));
    }
    return { statusCode: 200, body: "" };
  } catch (err) {
    console.error("ws disconnect error", err);
    return { statusCode: 500, body: "Failed to disconnect" };
  }
};
