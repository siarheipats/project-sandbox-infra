import type {
  APIGatewayProxyHandler,
  APIGatewayProxyEvent,
  APIGatewayProxyResult,
} from "aws-lambda";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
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
    h["Access-Control-Allow-Methods"] = "PUT,PATCH,OPTIONS";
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

  if (event.httpMethod !== "PUT" && event.httpMethod !== "PATCH") {
    return resp(405, { error: "Method Not Allowed" }, event);
  }

  // Resolve id: path parameter > query param > body.id
  const idFromPath = event.pathParameters?.id;
  const idFromQuery = event.queryStringParameters?.id;
  let body: any = undefined;
  if (event.body) {
    try {
      body = JSON.parse(event.body);
    } catch {
      return resp(400, { error: "Body must be valid JSON" }, event);
    }
  }
  const id = idFromPath || idFromQuery || body?.id;
  if (!id) return resp(400, { error: "Missing id" }, event);

  // Allowed updatable fields
  const updatable = [
    "setId",
    "kind",
    "geometry",
    "reportedAt",
    "confirmed",
    "quantity",
    "notes",
    "style",
  ];

  const patch: Record<string, any> = {};
  for (const key of updatable) {
    if (body && Object.prototype.hasOwnProperty.call(body, key)) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
  }

  // Validate notes if present
  if (patch.notes !== undefined) {
    if (typeof patch.notes !== 'string') {
      return resp(400, { error: "'notes' must be a string" }, event);
    }
    if (patch.notes.length > 250) {
      patch.notes = patch.notes.slice(0, 250);
    }
  }

  if (Object.keys(patch).length === 0) {
    return resp(400, { error: "No updatable fields provided" }, event);
  }

  // Always set lastUpdated
  const now = new Date().toISOString();
  patch["lastUpdated"] = now;

  // Build UpdateExpression dynamically
  const exprNames: Record<string, string> = {};
  const exprValues: Record<string, any> = {};
  const setFragments: string[] = [];

  let idx = 0;
  for (const [k, v] of Object.entries(patch)) {
    idx += 1;
    const nameKey = `#f${idx}`;
    const valKey = `:v${idx}`;
    exprNames[nameKey] = k;
    exprValues[valKey] = v;
    setFragments.push(`${nameKey} = ${valKey}`);
  }

  const updateExpression = "SET " + setFragments.join(", ");

  try {
    const result = await doc.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { id },
        UpdateExpression: updateExpression,
        ExpressionAttributeNames: exprNames,
        ExpressionAttributeValues: exprValues,
        ConditionExpression: "attribute_exists(id)", // avoid upsert
        ReturnValues: "ALL_NEW",
      })
    );
    const updated = (result.Attributes ?? null) as any;
    // Publish event (best-effort)
    if (EVENT_BUS_NAME && updated) {
      try {
        const changedFields = Object.keys(patch);
        await eb.send(new PutEventsCommand({
          Entries: [
            {
              Source: "feature-api",
              DetailType: "FeatureUpdated",
              Detail: JSON.stringify({ type: "FeatureUpdated", setId: updated.setId, id, feature: updated, changedFields, v: 1 }),
              EventBusName: EVENT_BUS_NAME,
            },
          ],
        }));
      } catch (err) { console.error("updateFeature: failed to put event", err); }
    }

    return resp(200, { data: updated }, event);
  } catch (err: any) {
    console.error("updateFeature error:", err);
    if (err?.name === "ConditionalCheckFailedException") {
      return resp(404, { error: "Feature not found" }, event);
    }
    return resp(500, { error: "Internal Server Error" }, event);
  }
};
