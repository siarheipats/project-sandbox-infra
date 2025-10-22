import type {
  APIGatewayProxyHandler,
  APIGatewayProxyEvent,
  APIGatewayProxyResult
} from "aws-lambda";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.TABLE_NAME!;
const INDEX_NAME = process.env.SET_GSI_NAME || "BySet";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);

function pickOrigin(e?: APIGatewayProxyEvent) {
  const o = e?.headers?.origin || e?.headers?.Origin;
  return o && ALLOWED_ORIGINS.includes(o) ? o : undefined;
}
function headers(e?: APIGatewayProxyEvent): Record<string,string> {
  const h: Record<string,string> = { "Content-Type": "application/json" };
  const o = pickOrigin(e);
  if (o) {
    h["Access-Control-Allow-Origin"] = o;
    h["Access-Control-Allow-Methods"] = "GET,OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type";
  }
  return h;
}
const resp = (code: number, body: unknown, e?: APIGatewayProxyEvent): APIGatewayProxyResult =>
  ({ statusCode: code, headers: headers(e), body: JSON.stringify(body) });

export const handler: APIGatewayProxyHandler = async (event) => {
  if (event.httpMethod === "OPTIONS") return resp(200, "", event);

  const setId = event.queryStringParameters?.setId;
  if (!setId) return resp(400, { error: "Missing setId" }, event);

  try {
    const out = await ddb.send(new QueryCommand({
      TableName: TABLE_NAME,
      IndexName: INDEX_NAME,
      KeyConditionExpression: "setId = :s",
      ExpressionAttributeValues: { ":s": setId },
      Limit: 500,
      ScanIndexForward: true
    }));
    return resp(200, { data: out.Items ?? [] }, event);
  } catch (err: any) {
    console.error("listFeatures v3 error:", err);
    return resp(500, { error: "Internal Server Error" }, event);
  }
};
