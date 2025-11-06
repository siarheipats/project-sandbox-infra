import type { APIGatewayProxyHandler } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const TABLE_NAME = process.env.TABLE_NAME!;
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler: APIGatewayProxyHandler = async (event: any) => {
  const connectionId = event?.requestContext?.connectionId;
  try {
    let body: any = undefined;
    if (event.body) {
      try { body = JSON.parse(event.body); } catch {}
    }
    const setId = body?.setId;
    if (!connectionId || !setId || typeof setId !== "string") {
      return { statusCode: 400, body: "Missing setId or connection" };
    }
    await doc.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { connectionId },
      UpdateExpression: "SET setId = :s",
      ExpressionAttributeValues: { ":s": setId },
    }));
    return { statusCode: 200, body: "" };
  } catch (err) {
    console.error("ws join error", err);
    return { statusCode: 500, body: "Failed to join" };
  }
};
