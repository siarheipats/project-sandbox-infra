// lambda/handlers/createFeature.ts
import type { APIGatewayProxyHandler,
  APIGatewayProxyEvent,
  APIGatewayProxyResult } from "aws-lambda";
import { randomUUID } from "crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";

const TABLE_NAME = process.env.TABLE_NAME!;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map(s => s.trim())
  .filter(Boolean);
const EVENT_BUS_NAME = process.env.EVENT_BUS_NAME;

function pickOrigin(event: any): string | undefined {
  const o = event?.headers?.origin || event?.headers?.Origin;
  return o && ALLOWED_ORIGINS.includes(o) ? o : undefined;
}

function corsHeaders(event?: APIGatewayProxyEvent): Record<string, string> {
  const origin = pickOrigin(event);
  const base: Record<string, string> = {
    "Content-Type": "application/json"
  };
  if (origin) {
    base["Access-Control-Allow-Origin"] = origin;
    base["Access-Control-Allow-Methods"] = "POST,OPTIONS";
    base["Access-Control-Allow-Headers"] = "Content-Type";
  }
  return base;
}

function response(
  statusCode: number,
  body: unknown,
  event?: APIGatewayProxyEvent
): APIGatewayProxyResult {
  return {
    statusCode,
    headers: corsHeaders(event),
    body: JSON.stringify(body)
  };
}

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const eb = new EventBridgeClient({});

type FeatureRecord = {
  id: string;
  setId: string; 
  kind: string;
  geometry: any;
  style?: any;
  reportedAt?: string;
  confirmed?: boolean;
  quantity?: number;
  notes?: string;
  lastUpdated?: string;
  schemaVersion?: number;
};

export const handler: APIGatewayProxyHandler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") {
      return response(200, "", event);
    }
    if (event.httpMethod !== "POST") {
      return response(405, { error: "Method Not Allowed" }, event);
    }
    if (!event.body) {
      return response(400, { error: "Missing body" }, event);
    }

    let payload: any;
    try {
      payload = JSON.parse(event.body);
    } catch {
      return response(400, { error: "Body must be valid JSON" }, event);
    }

    if (!payload.kind || !payload.geometry) {
      return response(400, { error: "Fields 'kind' and 'geometry' are required." }, event);
    }

    // Normalize & validate notes (optional, <=250 chars)
    if (payload.notes !== undefined) {
      if (typeof payload.notes !== 'string') {
        return response(400, { error: "'notes' must be a string" }, event);
      }
      if (payload.notes.length > 250) {
        payload.notes = payload.notes.slice(0, 250);
      }
    }

    const now = new Date().toISOString();
    const item: FeatureRecord = {
      id: payload.id ?? randomUUID(),
      setId: payload.setId ?? "default",
      kind: payload.kind,
      geometry: payload.geometry,
      style: payload.style,
      reportedAt: payload.reportedAt ?? now,
      confirmed: payload.confirmed ?? false,
      quantity: payload.quantity,
      notes: payload.notes,
      lastUpdated: now,
      schemaVersion: 2,
    };

    await doc.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
    // Publish event (best-effort)
    if (EVENT_BUS_NAME) {
      try {
        await eb.send(new PutEventsCommand({
          Entries: [
            {
              Source: "feature-api",
              DetailType: "FeatureCreated",
              Detail: JSON.stringify({ type: "FeatureCreated", setId: item.setId, id: item.id, feature: item, v: 1 }),
              EventBusName: EVENT_BUS_NAME,
            },
          ],
        }));
      } catch (err) { console.error("createFeature: failed to put event", err); }
    }
    return response(201, { data: item }, event);
  } catch (err) {
    console.error("createFeature error:", err);
    return response(500, { error: "Internal Server Error" }, event);
  }
};
