// lambda/handlers/createFeature.ts
import type { APIGatewayProxyHandler } from "aws-lambda";
import { randomUUID } from "crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

const TABLE_NAME = process.env.TABLE_NAME!;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN!;

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

type FeatureRecord = {
  id: string;
  kind: string;
  geometry: any;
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
      return { statusCode: 200, headers: corsHeaders(), body: "" };
    }
    if (event.httpMethod !== "POST") {
      return response(405, { error: "Method Not Allowed" });
    }
    if (!event.body) {
      return response(400, { error: "Missing body" });
    }

    let payload: any;
    try {
      payload = JSON.parse(event.body);
    } catch {
      return response(400, { error: "Body must be valid JSON" });
    }

    if (!payload.kind || !payload.geometry) {
      return response(400, { error: "Fields 'kind' and 'geometry' are required." });
    }

    const now = new Date().toISOString();
    const item: FeatureRecord = {
      id: payload.id ?? randomUUID(),
      kind: payload.kind,
      geometry: payload.geometry,
      reportedAt: payload.reportedAt ?? now,
      confirmed: payload.confirmed ?? false,
      quantity: payload.quantity,
      notes: payload.notes,
      lastUpdated: now,
      schemaVersion: 1,
    };

    await doc.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
    return response(201, { data: item });
  } catch (err) {
    console.error("createFeature error:", err);
    return response(500, { error: "Internal Server Error" });
  }
};

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Credentials": "false",
    "Content-Type": "application/json",
  };
}

function response(statusCode: number, body: any) {
  return { statusCode, headers: corsHeaders(), body: JSON.stringify(body) };
}
