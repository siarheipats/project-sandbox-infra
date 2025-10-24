import type {
  APIGatewayProxyHandler,
  APIGatewayProxyEvent,
  APIGatewayProxyResult,
} from "aws-lambda";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.TABLE_NAME!;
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

function decodeToken(token?: string) {
  if (!token) return undefined;
  try {
    const json = Buffer.from(token, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}
function encodeToken(obj: any) {
  if (!obj) return undefined;
  return Buffer.from(JSON.stringify(obj)).toString('base64');
}

// Returns unique setId values. Supports optional query params:
// - limit (number of unique setIds to return, default 100, max 1000)
// - startToken (base64-encoded ExclusiveStartKey returned from a previous call)
export const handler: APIGatewayProxyHandler = async (event) => {
  if (event.httpMethod === "OPTIONS") return resp(200, "", event);

  const qp = event.queryStringParameters ?? {};
  let limit = qp.limit ? parseInt(qp.limit, 10) : 100;
  if (!Number.isFinite(limit) || limit <= 0) limit = 100;
  limit = Math.min(limit, 1000);

  const startToken = qp.startToken;
  let exclusiveStartKey = decodeToken(startToken);

  try {
    const unique = new Set<string>();
    let lastEvaluatedKey: any = exclusiveStartKey;

    // Keep scanning until we collect `limit` unique setIds or table is exhausted.
    while (unique.size < limit) {
      const out = await ddb.send(new ScanCommand({
        TableName: TABLE_NAME,
        ProjectionExpression: "setId",
        ExclusiveStartKey: lastEvaluatedKey,
        Limit: 1000 // page size for each scan; we'll iterate until we have enough
      }));

      const items = out.Items ?? [];
      for (const it of items) {
        const sid = (it as any).setId;
        if (typeof sid === 'string' && sid) unique.add(sid);
        if (unique.size >= limit) break;
      }

      lastEvaluatedKey = out.LastEvaluatedKey as any | undefined;
      if (!lastEvaluatedKey) break; // no more pages
    }

    const setIds = Array.from(unique);
    const nextToken = lastEvaluatedKey ? encodeToken(lastEvaluatedKey) : undefined;

    return resp(200, { data: setIds, nextToken }, event);
  } catch (err: any) {
    console.error("listSetIds error:", err);
    return resp(500, { error: "Internal Server Error" }, event);
  }
};
