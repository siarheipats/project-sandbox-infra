import type {
  APIGatewayProxyHandler,
  APIGatewayProxyEvent,
  APIGatewayProxyResult,
} from "aws-lambda";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const eb = new EventBridgeClient({});
const TABLE_NAME = process.env.TABLE_NAME!;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
const EVENT_BUS_NAME = process.env.EVENT_BUS_NAME;

function pickOrigin(e?: APIGatewayProxyEvent) {
  const o = e?.headers?.origin || e?.headers?.Origin;
  return o && ALLOWED_ORIGINS.includes(o) ? o : undefined;
}
function headers(e?: APIGatewayProxyEvent): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  const o = pickOrigin(e);
  if (o) {
    h["Access-Control-Allow-Origin"] = o;
    h["Access-Control-Allow-Methods"] = "DELETE,OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type";
  }
  return h;
}
const resp = (
  code: number,
  body: unknown,
  e?: APIGatewayProxyEvent
): APIGatewayProxyResult => ({ statusCode: code, headers: headers(e), body: JSON.stringify(body) });

export const handler: APIGatewayProxyHandler = async (event) => {
  if (event.httpMethod === "OPTIONS") return resp(200, "", event);

  if (event.httpMethod !== "DELETE") {
    return resp(405, { error: "Method Not Allowed" }, event);
  }

  // id from path param or query
  const id = event.pathParameters?.id || event.queryStringParameters?.id;
  if (!id) return resp(400, { error: "Missing id" }, event);

  try {
    const out = await doc.send(new DeleteCommand({
      TableName: TABLE_NAME,
      Key: { id },
      ConditionExpression: "attribute_exists(id)",
      ReturnValues: "ALL_OLD",
    }));
    const deleted = out.Attributes ?? null;
    // Publish event (best-effort)
    if (EVENT_BUS_NAME) {
      try {
        await eb.send(new PutEventsCommand({
          Entries: [
            {
              Source: "feature-api",
              DetailType: "FeatureDeleted",
              Detail: JSON.stringify({ type: "FeatureDeleted", setId: (deleted as any)?.setId, id, v: 1 }),
              EventBusName: EVENT_BUS_NAME,
            },
          ],
        }));
      } catch (err) { console.error("deleteFeature: failed to put event", err); }
    }
    return resp(200, { data: deleted }, event);
  } catch (err: any) {
    console.error("deleteFeature error:", err);
    if (err?.name === "ConditionalCheckFailedException") {
      return resp(404, { error: "Feature not found" }, event);
    }
    return resp(500, { error: "Internal Server Error" }, event);
  }
};
