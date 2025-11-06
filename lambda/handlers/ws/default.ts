import type { APIGatewayProxyHandler } from "aws-lambda";

export const handler: APIGatewayProxyHandler = async (event: any) => {
  try {
    let body: any = undefined;
    if (event.body) {
      try { body = JSON.parse(event.body); } catch {}
    }
    if (body?.action === "ping") {
      return { statusCode: 200, body: JSON.stringify({ type: "pong", at: new Date().toISOString() }) };
    }
    return { statusCode: 200, body: "" };
  } catch (err) {
    console.error("ws default error", err);
    return { statusCode: 200, body: "" };
  }
};
